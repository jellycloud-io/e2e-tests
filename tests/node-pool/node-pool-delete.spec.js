// @ts-check
// NODE POOL - DELETE (npm run nodePool:<variant>:delete, e.g. nodePool:oracleForEks:delete):
// deletes what nodePool:<variant>:create left: disconnects and deletes the cluster,
// deletes the secret providers/<tenant id>/<provider>, then the tenant (with its node pool) and its
// user. The tenant comes from the cluster's tags, then .saved/nodepool-<variant>.json, then
// TENANT_EMAIL / TENANT_ID. Tries every step, then fails if anything is left. Steps: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster, clusterNamePrefix } = require('../../utils/cluster-settings');
const { providerOfTest } = require('../../utils/providers');
const { describe } = require('../../utils/saved-data');
const { deleteProviderSecret } = require('../../business-actions/delete-provider-secret');
const { findWhatToDelete, deleteClusterAndTenant } = require('../../business-actions/delete-cluster-and-tenant');

test('node pool - delete', async ({ browser, request }) => {
  test.setTimeout(110 * 60_000); // the disconnect alone takes about 17 min
  const variant = test.info().project.name;
  const provider = providerOfTest();
  const area = selectCluster('nodepool', variant); // nodepool-oracleforeks: .saved/nodepool-oracleforeks.json

  const found = await findWhatToDelete(area);
  test.skip(!found.hasCluster && !found.target, `Nothing to delete: no cluster ${clusterNamePrefix()}<tenant id> and no tenant`);

  await deleteClusterAndTenant({ browser, request }, area, found, {
    beforeTenant: (tenantId) => deleteProviderSecret(tenantId, provider),
  });

  const message = `Cluster ${found.hasCluster ? settings.clusterName : 'none'}, the ${provider.name} provider secret and ${found.target ? describe(found.target) : 'no tenant'} were deleted successfully`;
  console.log(message);
  test.info().annotations.push({ type: 'Result', description: message });
});
