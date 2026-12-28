const { test } = require('@playwright/test');
const { settings, useClusterOfTenant } = require('../utils/cluster-settings');
const { checkTools } = require('../utils/shell');
const { requiredTools } = require('../utils/installer');
const { config } = require('../utils/config');
const { saveCreated } = require('../utils/saved-data');
const { createTenant } = require('./create-tenant');
const { createCluster } = require('./create-cluster');
const { connectCluster } = require('./connect-cluster');

/**
 * BUSINESS ACTION "create connected cluster": a new user + tenant, then an EKS cluster of its own,
 * e2e-<flow>-<variant>-<tenant id>, tagged with the tenant, connected to JellyCloud (the tenant's
 * Install command + the cluster installer in a temporary pod) with the Operator checked.
 *  0. checks first, so nothing is created when the run can't succeed: tools and INSTALLER_URL
 *  1. create tenant; saved in .saved/<key>.json, so the delete test finds it even if the
 *     cluster is gone
 *  2. create cluster   3. connect cluster
 * `testData` is filled in as things are created (account, tenant, clusterStarted), for the cleanup
 * after a failure. Returns the tenant.
 */
async function createConnectedCluster({ page, browser }, testData, area) {
  await test.step(`${requiredTools().join(', ')} are installed`, () => checkTools(requiredTools()));
  config.installerUrl; // INSTALLER_URL is set (fails now if not; the script is downloaded later)

  const tenant = await test.step('create tenant', () => createTenant({ page, browser }, testData));
  saveCreated(area, { tenantId: tenant.id, email: tenant.email });
  useClusterOfTenant(tenant.id);
  console.log(`Cluster of this run: ${settings.clusterName}`);

  testData.clusterStarted = true;
  await createCluster(tenant);
  await connectCluster({ browser }, tenant);
  return tenant;
}

module.exports = { createConnectedCluster };
