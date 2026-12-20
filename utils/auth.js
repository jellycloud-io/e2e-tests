const { expect } = require('@playwright/test');

const { config } = require('./config');
const { openPage } = require('./browser');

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
 * the "token" in the response of POST <API_URL>/auth/token/
 * (the other token, from Cognito, is not used for the API).
 */
async function signIn(page, { email, password }) {
  // The application token is the "token" in the response of POST /auth/token. The app then
  // sends it as "Authorization: Bearer <token>" on its other API calls. Both are watched,
  // registered before clicking Sign in: the response body can already be gone when the app
  // moves on to the next page quickly, the header of the next API call is always readable.
  let token = null;
  const tokenResponse = page.waitForResponse(
    async (res) => {
      if (
        !res.url().startsWith(`${config.apiUrl}/auth/token`) ||
        res.request().method() !== 'POST' ||
        !res.ok()
      ) {
        return false;
      }
      const body = await Promise.race([
        res.json().catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 10_000)),
      ]);
      token = body?.token ?? null;
      return true;
    },
    { timeout: 30_000 }
  );
  const bearerFromNextApiCall = page
    .waitForRequest(
      (req) =>
        req.url().startsWith(config.apiUrl) &&
        !req.url().startsWith(`${config.apiUrl}/auth/token`) &&
        /^Bearer\s+\S+/i.test(req.headers()['authorization'] || ''),
      { timeout: 30_000 }
    )
    .then((req) => req.headers()['authorization'].replace(/^Bearer\s+/i, ''), () => null);

  await openPage(page, config.signInUrl);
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

  if (!token) token = await bearerFromNextApiCall;
  expect(token, 'application token (POST /auth/token response, or the next API call)').toBeTruthy();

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

module.exports = { signIn, tokenClaims, skipTwoFactorIfShown };
