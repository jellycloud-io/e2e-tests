const { test } = require('@playwright/test');
const { connectProvider } = require('./connect-provider');
const { checkProviderSecret } = require('./check-provider-secret');

/**
 * BUSINESS ACTION "onboard provider": connects the provider in the Console (Providers ->
 * Connect your cloud -> Credentials -> Apply), checks JellyCloud stored the same credentials in
 * providers/<tenant id>/<provider>, and that the Console showed the provider's success message.
 * Used by the onboarding and node pool tests. `creds` from getProviderTestCredentials().
 */
async function onboardProvider({ browser }, tenant, provider, creds) {
  return test.step(`onboard ${provider.name}`, async () => {
    const { message } = await connectProvider({ browser }, tenant, provider, creds);
    await checkProviderSecret(tenant.id, provider, creds);
    if (!message) {
      throw new Error(
        `The ${provider.name} credentials were stored, but no success message was seen after Apply: ` +
          `expected a message containing "${provider.successMessage || 'success'}" (APPLY_SUCCESS_TEXT overrides it)`
      );
    }
  });
}

module.exports = { onboardProvider };
