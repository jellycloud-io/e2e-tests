const { test, expect } = require('@playwright/test');
const { config } = require('../utils/config');
const { findTenantByCompanyName, getTenantById } = require('../utils/dynamodb');
const { deleteTenant } = require('./delete-tenant');
const { getApplicationToken, deleteUserViaApi, userState, describeState } = require('./delete-user');

/**
 * BUSINESS ACTION "clean up test data": deletes everything a test created (the invited user, the
 * tenant and the tenant's user), also after a failure part-way, then returns the list of
 * problems (empty if everything is gone).
 * Tries every step even when one fails:
 *  1. invited user (if any): DELETE user/<email> with the original user's token; if the user is
 *     still in Cognito or the users table afterwards, it must be gone after step 2
 *  2. tenant: the delete tenant action. If the tenant creation stopped before the tenant row
 *     was seen, the row is looked up by company name and deleted if it exists
 *  3. original user: normally removed with the tenant; DELETE user/<email> only if it is still
 *     in Cognito or the users table
 *
 * testData: { account: { email, password, companyName? }, tenant?: { id }, invitee?: { email } }
 */
async function cleanupTestData({ browser, request }, testData) {
  const { account, invitee } = testData;
  let { tenant } = testData;
  const errors = [];
  if (!account) return errors; // nothing was created
  const firstLine = (err) => err.message.split('\n')[0];

  // A fresh token right before each DELETE: a token taken before the tenant deletion is refused after it
  const tokenOf = (user) => () => getApplicationToken({ browser }, user);

  // Tenant creation stopped before its row was found: it may exist by now
  if (!tenant && account.companyName) {
    const row = await findTenantByCompanyName(account.companyName).catch(() => null);
    if (row) tenant = { ...account, id: row.id };
    console.log(
      row
        ? `Tenant creation did not finish, but tenant ${row.id} exists: deleting it`
        : `Tenant creation did not finish and no tenant was created for ${account.companyName}`
    );
  }

  // 1. Invited user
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

  // 2. Tenant (skipped if it was already deleted, e.g. by an earlier cleanup)
  if (tenant && !(await getTenantById(tenant.id).catch(() => true))) {
    console.log(`Tenant ${tenant.id} is not in ${config.tenantsTable}: already deleted`);
    tenant = null;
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

  // 3. Original user: normally removed with the tenant; DELETE user/<email> only if still there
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

  // The invited user, if its DELETE left it in Cognito / the users table: gone after the tenant deletion
  if (inviteeLeft) {
    const state = await userState(invitee.email);
    if (state.cognito || state.row) {
      errors.push(`User ${invitee.email} still exists after DELETE user and the tenant deletion (${describeState(state)})`);
    } else {
      console.log(`User ${invitee.email} was removed with the tenant (not in Cognito, not in ${config.usersTable})`);
    }
  }

  return errors;
}

/** cleanupTestData, failing with every problem listed if anything is left. */
async function cleanupTestDataOrFail(fixtures, testData, what = 'Delete') {
  const errors = await cleanupTestData(fixtures, testData);
  if (errors.length) throw new Error(`${what} was incomplete:\n${errors.join('\n')}`);
}

module.exports = { cleanupTestData, cleanupTestDataOrFail };
