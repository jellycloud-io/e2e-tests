// @ts-check
// CLUSTER SETUP EKS - DELETE (npm run clusterSetup:eks:delete):
// disconnects the cluster from JellyCloud (install.sh --uninstall), deletes the cluster, then the
// tenant it was created for and its user. The tenant comes from the cluster's tags; if the
// cluster is already gone, from what clusterSetup:eks:create saved in
// .saved/clustersetup-eks.json, or from TENANT_EMAIL / TENANT_ID.
// Tries every step, then fails if anything is left. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster, clusterNamePrefix } = require('../../utils/cluster-settings');
const { describe } = require('../../utils/saved-data');
const { findWhatToDelete, deleteClusterAndTenant } = require('../../business-actions/delete-cluster-and-tenant');

const AREA = selectCluster('clustersetup', 'eks'); // clustersetup-eks: .saved/clustersetup-eks.json

test('cluster setup eks - delete', async ({ browser, request }) => {
  // Disconnect + cluster deletion (~10-20 min) + tenant deletion
  test.setTimeout(110 * 60_000); // the disconnect alone takes about 17 min

  const found = await findWhatToDelete(AREA);
  test.skip(!found.hasCluster && !found.target, `Nothing to delete: no cluster ${clusterNamePrefix()}<tenant id> and no tenant`);

  await deleteClusterAndTenant({ browser, request }, AREA, found);

  const message = `Cluster ${found.hasCluster ? settings.clusterName : 'none'} and ${found.target ? describe(found.target) : 'no tenant'} were deleted successfully`;
  console.log(message);
  test.info().annotations.push({ type: 'Result', description: message });
});
