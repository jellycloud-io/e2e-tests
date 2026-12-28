// @ts-check
// NODE POOL - FULL (npm run nodePool:<variant>:full, e.g. nodePool:oracleForEks:full):
// everything of onboarding:<provider>:full up to the onboarding (user + tenant, an EKS
// cluster of its own connected to JellyCloud, the provider onboarded and checked), then creates a node pool
// for that provider (business-actions/create-node-pool.js), then deletes everything: the provider
// secret, the cluster (after disconnecting it), the tenant and its user. If any step fails,
// everything this test created up to then is deleted. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster } = require('../../utils/cluster-settings');
const { providerOfTest } = require('../../utils/providers');
const { nodePoolSettings } = require('../../utils/node-pool-settings');
const { createConnectedCluster } = require('../../business-actions/create-connected-cluster');
const { getProviderTestCredentials } = require('../../business-actions/connect-provider');
const { onboardProvider } = require('../../business-actions/onboard-provider');
const { createNodePool } = require('../../business-actions/create-node-pool');
const { checkNodePoolInConsole, checkNodePoolInKubernetes } = require('../../business-actions/check-node-pool');
const { deleteProviderSecret } = require('../../business-actions/delete-provider-secret');
const { deleteClusterAndTenant, deleteAfterFailure } = require('../../business-actions/delete-cluster-and-tenant');

// The data this test created (user, tenant, cluster, provider), filled in as soon as each thing exists
const testData = {};

test('node pool - full', async ({ page, browser, request }) => {
  // Tenant + cluster + installer (up to ~75 min) + onboarding + node pool + delete (up to ~75 min)
  test.setTimeout(205 * 60_000);
  const variant = test.info().project.name; // from the command: --project=oracleForEks
  const provider = providerOfTest(); // its provider: Oracle
  const area = selectCluster('nodepool', variant); // nodepool-oracleforeks: .saved/nodepool-oracleforeks.json
  Object.assign(testData, { provider, area });

  // Read the credentials first: a broken secret fails before anything is created
  const creds = await getProviderTestCredentials(provider);

  const tenant = await createConnectedCluster({ page, browser }, testData, area);
  await onboardProvider({ browser }, tenant, provider, creds);
  const pool = nodePoolSettings(tenant, provider);
  const created = await createNodePool({ browser }, tenant, pool);
  await checkNodePoolInConsole({ browser }, tenant, pool, created);
  await checkNodePoolInKubernetes(pool, created);
  const machine = created.machineName;

  testData.deleting = true; // from here on, the test itself deletes (the afterEach doesn't)
  await test.step(`delete: ${provider.name} provider secret, cluster, tenant and its user`, () =>
    deleteClusterAndTenant(
      { browser, request },
      area,
      { hasCluster: true, target: { tenantId: String(tenant.id), email: tenant.email } },
      { beforeTenant: (tenantId) => deleteProviderSecret(tenantId, provider) }
    )
  );

  const result = `Tenant ${tenant.id} on cluster ${settings.clusterName}: ${provider.name} onboarded, node pool ${pool.name} (${machine}) created; everything was deleted afterwards`;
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
