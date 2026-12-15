const { test, expect } = require('@playwright/test');
const { config } = require('../utils/config');
const { createTenant } = require('./create-tenant');
const { deleteTenant } = require('./delete-tenant');
const {
  newInviteeData,
  sendInvite,
  acceptInvite,
  getApplicationToken,
  deleteUserViaApi,
  userState,
  describeState,
} = require('./invite-user');
const { getUserByEmail } = require('../utils/cognito');
const { getTenantById, findTenantsWithEmail, findTenantByCompanyName } = require('../utils/dynamodb');
const { getUserRow, tenantIdsOf, emailsOfTenantUsers } = require('../utils/users');
const { saveLastInvite, clearSavedInvite } = require('../utils/last-invite');

/**
 * CREATE: the original user + tenant (sign-up with verification), the invitation, the invited
 * user completes the registration, then the checks in Cognito and DynamoDB. On success saves
 * the tenant id and both emails for "delete" (.last-invite.json).
 *
 * `run` is filled in as soon as each thing exists, so a failure part-way can still be cleaned
 * up with deleteInviteRun(run):
 *  - run.account: the original user { email, password, companyName }, once the sign-up was submitted
 *  - run.tenant:  its tenant { id, email, password, ... }, once the tenant row exists
 *  - run.invitee: the invited user, once the invitation is about to be sent
 */
async function createAndInvite({ page, browser }, run) {
  // 1. Original user + tenant + verification (as in tenant-lifecycle)
  run.tenant = await test.step('create user + tenant', () =>
    createTenant(
      { page, browser },
      { onAccount: (a) => (run.account = a), onTenantId: (id) => (run.tenant = { ...run.account, id }) }
    )
  );
  const { tenant } = run;
  expect(tenant.created, `tenant ${tenant.tenantName} created (stack CREATE_COMPLETE)`).toBe(true);

  // 2-4. Invite a new user; it completes the registration from the invitation email
  const invitee = (run.invitee = newInviteeData(tenant));
  const sentAfter = await sendInvite({ browser }, tenant, invitee);
  await acceptInvite({ browser }, invitee, sentAfter);

  await test.step(`invited user is verified, confirmed and enabled in Cognito`, async () => {
    await expect
      .poll(() => getUserByEmail(invitee.email), { message: `Cognito user ${invitee.email}`, timeout: 30_000 })
      .toMatchObject({ emailVerified: 'Yes', confirmationStatus: 'CONFIRMED', status: 'Enabled' });
  });

  // 5a. dev-Tenants: the tenant belongs to the original user only, not to the invited one
  await test.step(`${config.tenantsTable}: tenant ${tenant.id} belongs to ${tenant.email} only`, async () => {
    const row = await getTenantById(tenant.id);
    expect(row, `${config.tenantsTable} row ${tenant.id}`).not.toBeNull();
    const owner = asText(row.email);
    expect(owner, 'tenant owner (email column)').toContain(tenant.email);
    expect(owner, 'tenant owner (email column)').not.toContain(invitee.email);
    // ...and the invited user got no tenant of its own
    expect(await findTenantsWithEmail(invitee.email), `${config.tenantsTable} rows for ${invitee.email}`).toEqual([]);
  });

  // 5b. dev-Users: original + invited user, both connected to the original tenant
  await test.step(`${config.usersTable}: 2 users connected to tenant ${tenant.id}`, async () => {
    const original = await getUserRow(tenant.email);
    const invited = await getUserRow(invitee.email);
    expect(original, `${config.usersTable} row ${tenant.email}`).not.toBeNull();
    expect(invited, `${config.usersTable} row ${invitee.email}`).not.toBeNull();
    expect(tenantIdsOf(original), `${tenant.email} tenants`).toContain(String(tenant.id));
    expect(tenantIdsOf(invited), `${invitee.email} tenants`).toContain(String(tenant.id));
    expect(await emailsOfTenantUsers(tenant.id), `users of tenant ${tenant.id}`).toEqual(
      [tenant.email, invitee.email].sort()
    );
  });

  saveLastInvite({ tenantId: tenant.id, email: tenant.email, invitedEmail: invitee.email });
  console.log(`Saved for delete: tenant ${tenant.id}, users ${tenant.email} and ${invitee.email}`);

  const message = `User ${invitee.email} was invited to tenant ${tenant.id} (${tenant.tenantName}) successfully`;
  console.log(message);
  test.info().annotations.push({ type: 'Result', description: message });
}

/**
 * DELETE: removes whatever `run` says was created, then returns the list of problems (empty if
 * everything is gone). Tries every step even when one fails:
 *  1. DELETE user/<invited user> (token of the original user); if the user is still in Cognito
 *     or dev-Users afterwards, it must be gone after step 2
 *  2. delete tenant flow (if the tenant creation failed part-way: only if its row exists)
 *  3. the original user: checked in Cognito and dev-Users; DELETE user/<original user> only if
 *     it is still there (the tenant deletion normally removes it)
 * `run`: { account: { email, password, companyName? }, tenant?: { id }, invitee?: { email } }
 */
async function deleteInviteRun({ browser, request }, run) {
  const { account, invitee } = run;
  let { tenant } = run;
  const errors = [];
  const firstLine = (err) => err.message.split('\n')[0];

  // A fresh token right before each DELETE: a token taken before the tenant deletion is refused after it
  const tokenOf = (user) => () => getApplicationToken({ browser }, user);

  // Tenant creation failed before its row was found: it may exist by now
  if (!tenant && account.companyName) {
    const row = await findTenantByCompanyName(account.companyName).catch(() => null);
    if (row) tenant = { ...account, id: row.id };
    console.log(
      row
        ? `Tenant creation did not finish, but tenant ${row.id} exists: deleting it`
        : `Tenant creation did not finish and no tenant was created for ${account.companyName}`
    );
  }

  let inviteeLeft = false;
  if (invitee) {
    try {
      const deleted = await deleteUserViaApi(request, tokenOf(account), invitee.email);
      if (!deleted) console.log(`User ${invitee.email} did not exist (the invitation was not completed)`);
      inviteeLeft = deleted === 'left';
    } catch (err) {
      errors.push(`Deleting user ${invitee.email}: ${firstLine(err)}`);
    }
  }

  if (tenant) {
    try {
      await test.step(`delete tenant ${tenant.id}`, () =>
        deleteTenant({ browser }, { id: tenant.id, email: account.email, password: account.password })
      );
    } catch (err) {
      errors.push(`Deleting tenant ${tenant.id}: ${firstLine(err)}`);
    }
  }

  // The original user: normally removed with the tenant; DELETE user/<email> only if still there
  try {
    const state = await userState(account.email);
    if (!state.cognito && !state.row) {
      console.log(
        `User ${account.email} ${tenant ? 'was removed with the tenant' : 'was not created'} ` +
          `(not in Cognito, not in ${config.usersTable})`
      );
    } else {
      console.log(`User ${account.email} still exists (${describeState(state)}): DELETE user/{email}`);
      if ((await deleteUserViaApi(request, tokenOf(account), account.email)) === 'left') {
        await expect
          .poll(
            async () => {
              const st = await userState(account.email);
              return st.cognito || st.row ? describeState(st) : 'removed';
            },
            { message: `${account.email} still exists 2 min after DELETE user`, timeout: 2 * 60_000, intervals: [10_000] }
          )
          .toBe('removed');
      }
    }
  } catch (err) {
    errors.push(`Deleting user ${account.email}: ${firstLine(err)} - delete it by hand in Cognito and ${config.usersTable}`);
  }

  // The invited user, if its DELETE left it in Cognito/dev-Users: it must be gone after the tenant deletion
  if (inviteeLeft) {
    const state = await userState(invitee.email);
    if (state.cognito || state.row) {
      errors.push(`User ${invitee.email} still exists after DELETE user and the tenant deletion (${describeState(state)})`);
    } else {
      console.log(`User ${invitee.email} was removed with the tenant (not in Cognito, not in ${config.usersTable})`);
    }
  }

  // Everything gone: forget the saved run, so "delete" doesn't try it again
  if (!errors.length && tenant) clearSavedInvite(tenant.id);
  return errors;
}

/** The email column as text, whether it's a string, a list or a set. */
function asText(value) {
  if (value instanceof Set) return [...value].join(', ');
  if (Array.isArray(value)) return value.join(', ');
  return String(value ?? '');
}

module.exports = { createAndInvite, deleteInviteRun };
