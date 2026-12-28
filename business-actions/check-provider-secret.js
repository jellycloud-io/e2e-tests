const { test, expect } = require('@playwright/test');
const { config } = require('../utils/config');
const { secretExists, getSecretString } = require('../utils/secrets');
const { compareWithStored } = require('../utils/provider-credentials');

/**
 * BUSINESS ACTION "check provider secret": JellyCloud stored the tenant's provider credentials in
 * AWS Secrets Manager: the secret providers/<tenant id>/<provider> (PROVIDER_SECRET_NAME)
 * appears (waits up to PROVIDER_SECRET_WAIT_MIN, default 10 min; every check is logged) and holds
 * the same values that were entered in the Credentials.
 * Values are never printed: a difference names only the field and the secret's key.
 */
async function checkProviderSecret(tenantId, provider, entered) {
  const name = config.providerSecretName(tenantId, provider.name);
  await test.step(`secret ${name} exists`, async () => {
    const started = Date.now();
    let last = 'not checked yet';
    const check = async () => {
      const seconds = Math.round((Date.now() - started) / 1000);
      try {
        const exists = await secretExists(name);
        last = exists ? 'exists' : 'does not exist yet';
      } catch (err) {
        // An AWS error (expired sign-in, no permission, ...) is shown, not just retried silently
        last = `AWS error: ${err.message.split('\n')[0]}`;
      }
      console.log(`Secret ${name} after ${seconds}s: ${last}`);
      return last === 'exists';
    };
    const minutes = config.providerSecretWaitMin;
    try {
      await expect.poll(check, { timeout: minutes * 60_000, intervals: [15_000] }).toBe(true);
    } catch {
      throw new Error(
        `Secret ${name} was not found in ${config.awsRegion} within ${minutes} min after Apply ` +
          `(last check: ${last}). PROVIDER_SECRET_WAIT_MIN sets the wait.`
      );
    }
  });
  await test.step(`secret ${name} holds the entered Credentials`, async () => {
    const problems = compareWithStored(provider, entered, await getSecretString(name), name);
    if (problems.length) throw new Error(`Secret ${name} doesn't match the Credentials:\n${problems.join('\n')}`);
    console.log(`Secret ${name} matches the entered Credentials`);
  });
}

module.exports = { checkProviderSecret };
