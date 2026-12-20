const { test, expect } = require('@playwright/test');
const { config } = require('../utils/config');
const { signIn, tokenClaims } = require('../utils/auth');
const { getUserRow, tenantIdsOf } = require('../utils/users');
const { getUserByEmail } = require('../utils/cognito');

// BUSINESS ACTION "delete user": HTTP DELETE <API_URL>/user/<email>, and where a user still is
// (Cognito, users table).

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


module.exports = { getApplicationToken, deleteUserViaApi, userState, describeState };
