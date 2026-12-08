const { expect } = require('@playwright/test');

const SIGN_IN_URL = 'https://console.dev.jellycloud.io/sign-in';
const API_URL = process.env.API_URL || 'https://api.dev.jellycloud.io';

/** Clicks "Skip for now" if the two-factor setup screen shows up. */
async function skipTwoFactorIfShown(page, { waitMs = 5_000 } = {}) {
  const twoFactor = page.getByRole('heading', { name: 'Set up two-factor authentication' });
  const shown = await twoFactor.waitFor({ timeout: waitMs }).then(() => true, () => false);
  if (shown) {
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await expect(twoFactor).toBeHidden({ timeout: 30_000 });
  }
}

/**
 * Signs in on the sign-in page and returns the application login token:
 * the "token" in the response of POST https://api.dev.jellycloud.io/auth/token/
 * (the other token, from Cognito, is not used for the API).
 */
async function signIn(page, { email, password }) {
  // Wait for the app's own token call, registered before clicking Sign in
  const tokenResponse = page.waitForResponse(
    (res) =>
      res.url().startsWith(`${API_URL}/auth/token`) &&
      res.request().method() === 'POST' &&
      res.ok(),
    { timeout: 30_000 }
  );

  await page.goto(SIGN_IN_URL);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in with Email' }).click();

  const res = await tokenResponse.catch(() => null);
  if (!res) {
    throw new Error(
      `Sign-in as ${email} failed: the app returned no application token within 30s. ` +
        'Wrong password, or the user no longer exists (was its tenant already deleted?)'
    );
  }
  const { token } = await res.json();
  expect(token, 'application token from POST /auth/token').toBeTruthy();

  // Signed in: we leave the sign-in page without an error
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
  await expect(page.getByRole('alert').filter({ hasText: /invalid|incorrect|error|failed/i })).toHaveCount(0);

  await skipTwoFactorIfShown(page);
  return token;
}

/** Reads the claims inside a token (email, tenant, role, exp...). Does not verify it. */
function tokenClaims(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

module.exports = { API_URL, signIn, tokenClaims };
