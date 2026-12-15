const { test, expect } = require('@playwright/test');
const { config } = require('../utils/config');
const { signIn, tokenClaims, skipTwoFactorIfShown } = require('../utils/auth');
const { waitForVerificationCode, waitForInvitation } = require('../utils/mail');
const { getUserRow, tenantIdsOf } = require('../utils/users');
const { getUserByEmail } = require('../utils/cognito');

/**
 * Data for the invited user: the inviter's email with "-invited" added,
 * e.g. e2e+20261214153000-invited@jellycloud.io (so its mails arrive in MAIL_USER's inbox).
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
      await page.goto(link);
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
        const code = await waitForVerificationCode({ since: submittedAt });
        console.log(`Verification code for ${invitee.email}: ${code}`);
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

/** Signs in as `user` in a fresh browser session and returns its application token. */
async function getApplicationToken({ browser }, user) {
  return test.step(`sign in as ${user.email} (token for the API)`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      const token = await signIn(page, { email: user.email, password: user.password });
      // Lifetime and tenant only - never the token itself
      let claims = {};
      try {
        claims = tokenClaims(token) || {};
      } catch {
        /* not a JWT: nothing to show */
      }
      const minutes = claims.exp && claims.iat ? Math.round((claims.exp - claims.iat) / 60) : '?';
      console.log(`Token for ${user.email}: valid ${minutes} min, tenant ${claims.tenant ?? 'none'}`);
      return token;
    } finally {
      await context.close();
    }
  });
}

/**
 * DELETE <API_URL>/user/<email>. `getToken` signs in and returns a fresh application token:
 * a token is taken right before the call (an older one may have expired or belong to a deleted
 * tenant) and once more on 401. Returns true (gone from Cognito and dev-Users), false (did not
 * exist) or 'left' (DELETE accepted but the user is still in Cognito and/or dev-Users).
 */
async function deleteUserViaApi(request, getToken, email) {
  return test.step(`delete user ${email} (DELETE user/{email})`, async () => {
    const url = `${config.apiUrl}/user/${encodeURIComponent(email)}`;
    const send = async () => {
      const token = await getToken();
      const response = await request.delete(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: config.consoleUrl,
          Referer: `${config.consoleUrl}/`,
          Accept: 'application/json, text/plain, */*',
        },
      });
      const body = await response.text();
      console.log(`DELETE ${url} -> ${response.status()} ${body.slice(0, 300)}`);
      return { status: response.status(), ok: response.ok(), body };
    };

    let res = await send();
    if (res.status === 401) {
      console.log('401: signing in again for a new token and retrying once');
      res = await send();
    }
    if (res.status === 404) {
      // 404 is only "nothing to delete" if the user really isn't there
      if (await getUserRow(email)) {
        throw new Error(`DELETE ${url} returned 404 but ${email} is in ${config.usersTable}: is the API path right?`);
      }
      return false;
    }
    expect(res.ok, `DELETE returned ${res.status}: ${res.body.slice(0, 300)}`).toBeTruthy();

    // What the DELETE changed (the user is not always removed at once: seen kept in Cognito and
    // dev-Users until the tenant was deleted). The caller checks the final state later.
    const state = await userState(email);
    if (state.cognito || state.row) {
      console.log(`After DELETE user/${email}: ${describeState(state)}`);
      return 'left';
    }
    console.log(`User ${email} was deleted`);
    return true;
  });
}

/** Where the user still is: Cognito (status) and dev-Users (tenants). */
async function userState(email) {
  const cognito = await getUserByEmail(email);
  const row = await getUserRow(email);
  return { cognito, row };
}

function describeState({ cognito, row }) {
  return (
    `Cognito: ${cognito ? `${cognito.status}, ${cognito.confirmationStatus}` : 'removed'}; ` +
    `${config.usersTable}: ${row ? `row with tenants ${JSON.stringify(tenantIdsOf(row))}` : 'removed'}`
  );
}

module.exports = { newInviteeData, sendInvite, acceptInvite, getApplicationToken, deleteUserViaApi, userState, describeState };
