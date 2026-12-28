// @ts-check
// CLUSTER SETUP EKS - CREATE ONLY (npm run clusterSetup:eks:create):
// creates a user + tenant, then the cheapest EKS cluster the JellyCloud Operator fits on, tagged
// with the tenant, then connects the cluster to JellyCloud (the tenant's Install command + the
// cluster installer) and checks the Operator. Keeps everything for clusterSetup:eks:delete.
// If it fails, nothing is deleted: the tenant is saved in .saved/clustersetup-eks.json and
// the cluster carries it in its tags, so clusterSetup:eks:delete deletes it all.
// All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings, selectCluster } = require('../../utils/cluster-settings');
const { createConnectedCluster } = require('../../business-actions/create-connected-cluster');
const { reportKeptAfterFailure } = require('../../business-actions/delete-cluster-and-tenant');

const AREA = selectCluster('clustersetup', 'eks'); // clustersetup-eks: .saved/clustersetup-eks.json

// The data this test created (user, tenant, cluster), filled in as soon as each thing exists
const testData = {};

test('cluster setup eks - create', async ({ page, browser }) => {
  // Tenant (~3 min) + cluster (~15-25 min) + installer
  test.setTimeout(75 * 60_000);

  const tenant = await createConnectedCluster({ page, browser }, testData, AREA);

  const message = `Tenant ${tenant.tenantName} (id ${tenant.id}) and cluster ${settings.clusterName} were created and connected successfully`;
  console.log(message);
  test.info().annotations.push({ type: 'Result', description: message });
});

// Failed: keep everything, say what was created and how to delete it
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account) return;
  reportKeptAfterFailure(testData, AREA, 'clusterSetup:eks:delete');
});
