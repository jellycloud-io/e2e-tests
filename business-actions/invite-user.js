const { test, expect } = require('@playwright/test');
const { config } = require('../utils/config');
const { signIn, skipTwoFactorIfShown } = require('../utils/auth');
const { openPage } = require('../utils/browser');
const { waitForVerificationCode, waitForInvitation } = require('../utils/mail');
const { getUserByEmail } = require('../utils/cognito');
const { getTenantById, findTenantsWithEmail, asText } = require('../utils/dynamodb');
const { getUserRow, tenantIdsOf, emailsOfTenantUsers } = require('../utils/users');

/**
 * BUSINESS ACTION "invite user": the tenant's user invites a new user, the new user completes
 * the registration from the invitation email, then the checks in Cognito and DynamoDB.
 * Returns the invited user { email, password, firstName, lastName }.
 * `testData.invitee` is set before the invitation is sent, so the caller can clean up after a
 * failure part-way (see business-actions/cleanup-test-data.js).
 */
async function inviteUser({ browser }, tenant, testData = {}) {
  const invitee = (testData.invitee = newInviteeData(tenant));
  const sentAfter = await sendInvite({ browser }, tenant, invitee);
  await acceptInvite({ browser }, invitee, sentAfter);

  await test.step(`invited user is verified, confirmed and enabled in Cognito`, async () => {
    await expect
      .poll(() => getUserByEmail(invitee.email), { message: `Cognito user ${invitee.email}`, timeout: 30_000 })
      .toMatchObject({ emailVerified: 'Yes', confirmationStatus: 'CONFIRMED', status: 'Enabled' });
  });

  // Tenants table: the tenant belongs to the original user only, not to the invited one
  await test.step(`${config.tenantsTable}: tenant ${tenant.id} belongs to ${tenant.email} only`, async () => {
    const row = await getTenantById(tenant.id);
    expect(row, `${config.tenantsTable} row ${tenant.id}`).not.toBeNull();
    const owner = asText(row.email);
    expect(owner, 'tenant owner (email column)').toContain(tenant.email);
    expect(owner, 'tenant owner (email column)').not.toContain(invitee.email);
    // ...and the invited user got no tenant of its own
    expect(await findTenantsWithEmail(invitee.email), `${config.tenantsTable} rows for ${invitee.email}`).toEqual([]);
  });

  // Users table: original + invited user, both connected to the tenant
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

  const message = `User ${invitee.email} was invited to tenant ${tenant.id} (${tenant.tenantName}) successfully`;
  console.log(message);
  test.info().annotations.push({ type: 'Result', description: message });
  return invitee;
}

/**
 * Data for the invited user: the inviter's email with "-invited" added,
 * e.g. e2e+20261214153000-ic-invited@jellycloud.io (so its mails arrive in MAIL_USER's inbox).
 */
function newInviteeData(inviter) {
  const [name, domain] = inviter.email.split('@');
  return {
    email: `${name}-invited@${domain}`,
    password: config.signupPassword,
    firstName: 'E2E',
    lastName: 'Invited',
  };
}

/**
 * Signs in as the inviter, opens the user menu -> "Invite User", fills Email, First Name,
 * Last Name, clicks "Send Invite" and checks the "Invitation Sent" dialog names the invited
 * email. Returns the time just before sending (only mails after it count).
 */
async function sendInvite({ browser }, inviter, invitee) {
  return test.step(`invite ${invitee.email} as ${inviter.email}`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await signIn(page, { email: inviter.email, password: inviter.password });

      await page.getByRole('button', { name: 'User menu' }).click();
      await page.getByRole('menuitem', { name: 'Invite User' }).click();

      const dialog = page.getByRole('dialog').filter({ hasText: 'Send an email invitation' });
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByLabel(/^Email/).fill(invitee.email);
      await dialog.getByLabel(/^First Name/).fill(invitee.firstName);
      await dialog.getByLabel(/^Last Name/).fill(invitee.lastName);

      const send = dialog.getByRole('button', { name: 'Send Invite' });
      await expect(send).toBeEnabled();
      const sentAfter = new Date(Date.now() - 60_000); // 1 min margin for clock differences
      await send.click();

      // Sent: "Invitation Sent - An invitation has been sent to <email>. This dialog will close
      // automatically." with a Done button
      const sent = page.getByRole('dialog').filter({ hasText: 'Invitation Sent' });
      await expect(sent, 'Invitation Sent dialog').toBeVisible({ timeout: 30_000 });
      await expect(sent).toContainText(`An invitation has been sent to ${invitee.email}`);
      // Done, unless the dialog already closed by itself
      await sent.getByRole('button', { name: 'Done' }).click({ timeout: 5_000 }).catch(() => {});
      await expect(sent).toBeHidden({ timeout: 30_000 });
      console.log(`Invitation sent to ${invitee.email}`);
      return sentAfter;
    } finally {
      await context.close();
    }
  });
}

/**
 * Completes the invitation, as the invitation email describes:
 *  1. open the "Registration Link" (the sign-in page)
 *  2. sign in with the username and the "Temporary Password" from the email
 *  3. create the new password
 *  4. skip the two-factor offer, sign in again with the new password
 * then handles "Verify your email" / the two-factor offer if they appear, and checks the
 * dashboard's user menu shows the invited user's name.
 */
async function acceptInvite({ browser }, invitee, sentAfter) {
  const { link, tempPassword } = await test.step(`invitation email to ${invitee.email}`, () =>
    waitForInvitation({ since: sentAfter, to: invitee.email })
  );
  const u = new URL(link);
  // Show the page and the names of the link's parameters, never their values (may be secrets)
  console.log(
    `Invitation received (temporary password not shown). Registration link: ${u.origin}${u.pathname}` +
      (u.search ? ` (parameters: ${[...u.searchParams.keys()].join(', ')})` : '')
  );

  return test.step(`complete the registration as ${invitee.email}`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      // 1-2. Registration link -> sign in with the temporary password
      await openPage(page, link);
      const email = page.getByLabel('Email', { exact: true });
      await expect(email).toBeVisible({ timeout: 30_000 });
      if (await email.isEditable()) await email.fill(invitee.email);
      await page.getByLabel('Password', { exact: true }).fill(tempPassword);
      await page.getByRole('button', { name: 'Sign in with Email' }).click({ timeout: 30_000 });

      // 3. "Change Your Password": New Password + Confirm New Password -> "Change Password"
      const changeTitle = page.getByRole('heading', { name: 'Change Your Password' });
      await expect(changeTitle, 'Change Your Password screen after signing in with the temporary password').toBeVisible({
        timeout: 30_000,
      });
      // The inputs' own names (aria-label) are "New password" and "Confirm password"; the visible
      // labels "New Password *" / "Confirm New Password *" are not linked to them
      await page.getByLabel('New password', { exact: true }).fill(invitee.password, { timeout: 15_000 });
      await page.getByLabel('Confirm password', { exact: true }).fill(invitee.password, { timeout: 15_000 });
      const changeButton = page.getByRole('button', { name: 'Change Password', exact: true });
      await expect(changeButton, 'Change Password enabled (passwords accepted)').toBeEnabled({ timeout: 15_000 });
      await changeButton.click({ timeout: 15_000 });
      await expect(changeTitle, 'password changed').toBeHidden({ timeout: 30_000 });
      await expect(
        page.getByText(/unable to|invalid|expired|does not match|failed/i).and(page.locator('*:visible')),
        'error message after Change Password'
      ).toHaveCount(0);

      // Real order after "Change Password": the two-factor offer ("Skip for now"), then the sign-in
      // page - "After changing your password, you'll need to sign in again with your new credentials."
      await skipTwoFactorIfShown(page);
      const signInButton = page.getByRole('button', { name: 'Sign in with Email' });
      await expect(signInButton, 'sign-in page after changing the password').toBeVisible({ timeout: 30_000 });
      const submittedAt = new Date(Date.now() - 60_000);
      const email2 = page.getByLabel('Email', { exact: true });
      if (await email2.isEditable()) await email2.fill(invitee.email);
      await page.getByLabel('Password', { exact: true }).fill(invitee.password);
      await signInButton.click();
      await expect(signInButton, 'signed in with the new password').toBeHidden({ timeout: 30_000 });
      await expect(
        page.getByText(/unable to authenticate|invalid|incorrect/i).and(page.locator('*:visible')),
        'sign-in error with the new password'
      ).toHaveCount(0);

      // Next screen: the dashboard, or (if the app asks) "Verify your email" / the two-factor
      // offer - wait for whichever comes first instead of a fixed time
      const userMenu = page.getByRole('button', { name: 'User menu' });
      const verifyTitle = page.getByRole('heading', { name: 'Verify your email' });
      const twoFactor = page.getByRole('heading', { name: 'Set up two-factor authentication' });
      await expect(userMenu.or(verifyTitle).or(twoFactor).first(), 'screen after signing in').toBeVisible({
        timeout: 30_000,
      });
      if (await verifyTitle.isVisible()) {
        const code = await waitForVerificationCode({ since: submittedAt, to: invitee.email });
        console.log(`Verification code for ${invitee.email} received (not shown)`);
        for (let i = 0; i < code.length; i++) {
          await page.getByRole('textbox', { name: `Confirmation code digit ${i + 1}`, exact: true }).fill(code[i]);
        }
        await page.getByRole('button', { name: 'Confirm' }).click({ timeout: 30_000 });
        await expect(verifyTitle).toBeHidden({ timeout: 30_000 });
        await expect(userMenu.or(twoFactor).first()).toBeVisible({ timeout: 30_000 });
      }
      if (await twoFactor.isVisible()) await skipTwoFactorIfShown(page);

      // Signed in as the invited user: the user menu shows its name
      await expect(page).not.toHaveURL(/\/sign-(in|up)/, { timeout: 30_000 });
      await expect(userMenu, 'signed-in user').toContainText(`${invitee.firstName} ${invitee.lastName}`, {
        timeout: 30_000,
      });
      console.log(`${invitee.email} completed the registration -> ${page.url()}`);
    } finally {
      await context.close();
    }
  });
}


module.exports = { inviteUser, newInviteeData };
