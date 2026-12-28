const { test, expect } = require('@playwright/test');
const { config } = require('../utils/config');
const { signIn } = require('../utils/auth');
const { getSecretString } = require('../utils/secrets');
const { parseCredentials } = require('../utils/provider-credentials');
const { credentialsSecretOf } = require('../utils/providers');
const { clickAndCheckSaved, openMenuPage, attachScreenshot } = require('../utils/console-ui');

/**
 * The provider's test credentials, from its secret (utils/providers.js: credentialsSecret, e.g.
 * test/OCI for Oracle; <PROJECT>_CREDENTIALS_SECRET overrides it).
 */
async function getProviderTestCredentials(provider) {
  const secret = credentialsSecretOf(provider);
  return test.step(`read the ${provider.name} credentials from secret ${secret}`, async () =>
    parseCredentials(provider, await getSecretString(secret), secret)
  );
}

/**
 * BUSINESS ACTION "connect provider": signs in as the tenant's user, opens Providers, checks the
 * provider (utils/providers.js) is Available, clicks its "Connect your cloud", fills the
 * Credentials fields of its panel, clicks Apply and checks it worked: the save request succeeds,
 * no error message is shown, and a success message appears.
 * `creds` from getProviderTestCredentials(). Values are never printed.
 * Returns { message }: the success message shown (null if none was seen; the caller decides).
 */
async function connectProvider({ browser }, tenant, provider, creds) {
  return test.step(`connect ${provider.name} in the Console as ${tenant.email}`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await test.step('sign in', () => signIn(page, { email: tenant.email, password: tenant.password }));

      await test.step('open Providers', () => openMenuPage(page, 'Providers'));

      await test.step(`${provider.name} is Available: click "Connect your cloud"`, async () => {
        // The card: the innermost block with the provider's name and a "Connect your cloud" button
        const card = page
          .locator('div')
          .filter({ has: page.getByText(provider.name, { exact: true }) })
          .filter({ has: page.getByRole('button', { name: 'Connect your cloud' }) })
          .last();
        await expect(card, `${provider.name} card on the Providers page`).toBeVisible({ timeout: 30_000 });
        await expect(card.getByText('Available', { exact: true }), `${provider.name} is Available`).toBeVisible();
        await card.getByRole('button', { name: 'Connect your cloud' }).click();
      });

      // The Credentials form of the panel on the right: the block with the first field and Apply
      const form = page
        .locator('div')
        .filter({ hasText: provider.fields[0].label })
        .filter({ has: page.getByRole('button', { name: 'Apply', exact: true }) })
        .last();
      await expect(form, `${provider.name} Credentials form`).toBeVisible({ timeout: 30_000 });

      await test.step('fill the Credentials (values not shown)', async () => {
        for (const field of provider.fields) {
          const value = creds[field.id];
          if (!value) continue; // optional field the secret doesn't have
          if (field.file) {
            // The file is made in memory: it is never written to disk
            await form.locator('input[type="file"]').first().setInputFiles({
              name: field.file.name,
              mimeType: field.file.mimeType,
              buffer: Buffer.from(value, 'utf8'),
            });
          } else {
            const input = field.placeholder
              ? form.getByLabel(field.label).or(form.getByPlaceholder(field.placeholder)).first()
              : form.getByLabel(field.label).first();
            await input.fill(value);
          }
        }
      });

      return await test.step('click Apply: it worked', async () => {
        const apply = form.getByRole('button', { name: 'Apply', exact: true });
        await expect(apply, 'Apply is enabled once every required field is filled').toBeEnabled();
        // The provider's message (e.g. "Credentials saved"); APPLY_SUCCESS_TEXT overrides it
        const { message } = await clickAndCheckSaved(page, apply, {
          expected: config.applySuccessText || provider.successMessage,
          what: 'Apply',
        });
        return { message };
      });
    } catch (err) {
      await attachScreenshot(test.info(), page, `${provider.name} page when it failed`);
      throw err;
    } finally {
      await context.close();
    }
  });
}

module.exports = { connectProvider, getProviderTestCredentials };
