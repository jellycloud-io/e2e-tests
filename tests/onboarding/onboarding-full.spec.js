// @ts-check
// ONBOARDING - FULL (npm run onboarding:<provider>:full, e.g. onboarding:oracle:full):
// creates a user + tenant and the onboarding EKS cluster connected to JellyCloud (installer in a
// temporary pod), then onboards the provider of the command (its Playwright project, see
// utils/providers.js): Providers -> <provider> (Available) -> Connect your cloud -> Credentials
// from the provider's test secret (test/OCI for Oracle) -> Apply -> success. Checks that
// JellyCloud stored the same credentials in providers/<tenant id>/<provider>. Then deletes
// everything: the provider secret, the cluster (after disconnecting it), the tenant and its user.
// If any step fails, everything this test created up to then is deleted. All steps: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster } = require('../../utils/cluster-settings');
const { providerOfTest } = require('../../utils/providers');
const { createConnectedCluster } = require('../../business-actions/create-connected-cluster');
const { getProviderTestCredentials } = require('../../business-actions/connect-provider');
const { onboardProvider } = require('../../business-actions/onboard-provider');
const { deleteProviderSecret } = require('../../business-actions/delete-provider-secret');
const { deleteClusterAndTenant, deleteAfterFailure } = require('../../business-actions/delete-cluster-and-tenant');

// The data this test created (user, tenant, cluster, provider), filled in as soon as each thing exists
const testData = {};

test('onboarding - full', async ({ page, browser, request }) => {
  // Tenant + cluster + installer (up to ~75 min) + onboarding + delete (up to ~75 min)
  test.setTimeout(195 * 60_000);
  const provider = providerOfTest(); // from the command: --project=oracle -> Oracle
  const area = selectCluster('onboarding', provider.project); // onboarding-oracle: .saved/onboarding-oracle.json
  Object.assign(testData, { provider, area });

  // Read the credentials first: a broken secret fails before anything is created
  const creds = await getProviderTestCredentials(provider);

  const tenant = await createConnectedCluster({ page, browser }, testData, area);

  await onboardProvider({ browser }, tenant, provider, creds);

  testData.deleting = true; // from here on, the test itself deletes (the afterEach doesn't)
  await test.step(`delete: ${provider.name} provider secret, cluster, tenant and its user`, () =>
    deleteClusterAndTenant(
      { browser, request },
      area,
      { hasCluster: true, target: { tenantId: String(tenant.id), email: tenant.email } },
      { beforeTenant: (tenantId) => deleteProviderSecret(tenantId, provider) }
    )
  );

  const result = `Tenant ${tenant.id} onboarded ${provider.name} on cluster ${settings.clusterName}; everything was deleted afterwards`;
  console.log(result);
  test.info().annotations.push({ type: 'Result', description: result });
});

// A step before the delete failed: delete everything created up to then
test.afterEach(async ({ browser, request }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account || testData.deleting) return;
  testInfo.setTimeout(testInfo.timeout + 75 * 60_000);
  const { provider, area } = testData;
  await deleteAfterFailure({ browser, request }, testData, area, {
    beforeTenant: (tenantId) => deleteProviderSecret(tenantId, provider),
  });
});
