// @ts-check
// CLUSTER SETUP EKS - FULL (npm run clusterSetup:eks:full):
// creates a user + tenant and the EKS cluster connected to JellyCloud (as clusterSetup:eks:create),
// then deletes everything (as clusterSetup:eks:delete): disconnects and deletes the
// cluster, then the tenant and its user. If any step fails, everything this test created up to
// then is deleted. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster } = require('../../utils/cluster-settings');
const { createConnectedCluster } = require('../../business-actions/create-connected-cluster');
const { deleteClusterAndTenant, deleteAfterFailure } = require('../../business-actions/delete-cluster-and-tenant');

const AREA = selectCluster('clustersetup', 'eks'); // clustersetup-eks: .saved/clustersetup-eks.json

// The data this test created (user, tenant, cluster), filled in as soon as each thing exists
const testData = {};

test('cluster setup eks - full', async ({ page, browser, request }) => {
  // Tenant + cluster + installer (up to ~75 min) + delete (up to ~75 min)
  test.setTimeout(185 * 60_000);

  const tenant = await createConnectedCluster({ page, browser }, testData, AREA);

  testData.deleting = true; // from here on, the test itself deletes (the afterEach doesn't)
  await test.step('delete: cluster, tenant and its user', () =>
    deleteClusterAndTenant(
      { browser, request },
      AREA,
      { hasCluster: true, target: { tenantId: String(tenant.id), email: tenant.email } }
    )
  );

  const result = `Tenant ${tenant.id} and cluster ${settings.clusterName} were created, connected and deleted successfully`;
  console.log(result);
  test.info().annotations.push({ type: 'Result', description: result });
});

// A step before the delete failed: delete everything created up to then
test.afterEach(async ({ browser, request }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account || testData.deleting) return;
  testInfo.setTimeout(testInfo.timeout + 75 * 60_000);
  await deleteAfterFailure({ browser, request }, testData, AREA);
});
