// @ts-check
// ONBOARDING - CREATE ONLY (npm run onboarding:<provider>:create, e.g. onboarding:oracle:create):
// same as onboarding:<provider>:full up to the provider secret check, then keeps everything
// (tenant, cluster, provider) for onboarding:<provider>:delete. If it fails, nothing is
// deleted: the tenant is saved in .saved/onboarding-<provider>.json and the cluster carries it in
// its tags, so onboarding:<provider>:delete deletes it all. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster } = require('../../utils/cluster-settings');
const { providerOfTest } = require('../../utils/providers');
const { createConnectedCluster } = require('../../business-actions/create-connected-cluster');
const { getProviderTestCredentials } = require('../../business-actions/connect-provider');
const { onboardProvider } = require('../../business-actions/onboard-provider');
const { reportKeptAfterFailure } = require('../../business-actions/delete-cluster-and-tenant');

const testData = {};

test('onboarding - create', async ({ page, browser }) => {
  test.setTimeout(90 * 60_000);
  const provider = providerOfTest(); // from the command: --project=oracle -> Oracle
  const area = selectCluster('onboarding', provider.project); // onboarding-oracle: .saved/onboarding-oracle.json
  Object.assign(testData, { provider, area });

  const creds = await getProviderTestCredentials(provider);
  const tenant = await createConnectedCluster({ page, browser }, testData, area);

  await onboardProvider({ browser }, tenant, provider, creds);

  const result = `Tenant ${tenant.tenantName} (id ${tenant.id}) onboarded ${provider.name} on cluster ${settings.clusterName}`;
  console.log(result);
  test.info().annotations.push({ type: 'Result', description: result });
});

// Failed: keep everything, say what was created and how to delete it
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account) return;
  reportKeptAfterFailure(testData, testData.area, `onboarding:${testData.provider.project}:delete`);
});
