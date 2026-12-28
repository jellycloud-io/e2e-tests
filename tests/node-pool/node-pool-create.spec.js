// @ts-check
// NODE POOL - CREATE ONLY (npm run nodePool:<variant>:create, e.g. nodePool:oracleForEks:create):
// same as nodePool:<variant>:full up to the node pool, then keeps everything (tenant, cluster,
// provider, node pool) for nodePool:<variant>:delete. If it fails, nothing is deleted: the tenant
// is saved in .saved/nodepool-<variant>.json and the cluster carries it in its tags, so
// nodePool:<variant>:delete deletes it all. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster } = require('../../utils/cluster-settings');
const { providerOfTest } = require('../../utils/providers');
const { nodePoolSettings } = require('../../utils/node-pool-settings');
const { createConnectedCluster } = require('../../business-actions/create-connected-cluster');
const { getProviderTestCredentials } = require('../../business-actions/connect-provider');
const { onboardProvider } = require('../../business-actions/onboard-provider');
const { createNodePool } = require('../../business-actions/create-node-pool');
const { checkNodePoolInConsole, checkNodePoolInKubernetes } = require('../../business-actions/check-node-pool');
const { reportKeptAfterFailure } = require('../../business-actions/delete-cluster-and-tenant');

const testData = {};

test('node pool - create', async ({ page, browser }) => {
  test.setTimeout(100 * 60_000);
  const variant = test.info().project.name;
  const provider = providerOfTest();
  const area = selectCluster('nodepool', variant); // nodepool-oracleforeks: .saved/nodepool-oracleforeks.json
  Object.assign(testData, { provider, area, variant });

  const creds = await getProviderTestCredentials(provider);
  const tenant = await createConnectedCluster({ page, browser }, testData, area);
  await onboardProvider({ browser }, tenant, provider, creds);
  const pool = nodePoolSettings(tenant, provider);
  const created = await createNodePool({ browser }, tenant, pool);
  await checkNodePoolInConsole({ browser }, tenant, pool, created);
  await checkNodePoolInKubernetes(pool, created);
  const machine = created.machineName;

  const result = `Tenant ${tenant.tenantName} (id ${tenant.id}) on cluster ${settings.clusterName}: ${provider.name} onboarded, node pool ${pool.name} (${machine}) created`;
  console.log(result);
  test.info().annotations.push({ type: 'Result', description: result });
});

// Failed: keep everything, say what was created and how to delete it
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account) return;
  reportKeptAfterFailure(testData, testData.area, `nodePool:${testData.variant}:delete`);
});
