// @ts-check
// AWS KUBERNETES SETUP - CREATE (npm run awsKubernetesSetup:create):
// creates a user + tenant, then the cheapest EKS cluster the JellyCloud Operator fits on, tagged
// with the tenant, then connects the cluster to JellyCloud (the tenant's Install command + the
// cluster installer) and checks the Operator. Keeps everything for awsKubernetesSetup:terminate.
// If the test fails, everything it created is deleted again: the cluster (if its creation had
// started), then the tenant and its user. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings } = require('../../utils/cluster-settings');
const { checkTools } = require('../../utils/shell');
const { requiredTools } = require('../../utils/installer');
const { config } = require('../../utils/config');
const { saveCreated, clearSaved } = require('../../utils/saved-data');
const { createTenant } = require('../../business-actions/create-tenant');
const { clusterExists } = require('../../utils/cluster');
const { createCluster } = require('../../business-actions/create-cluster');
const { deleteCluster } = require('../../business-actions/delete-cluster');
const { connectCluster } = require('../../business-actions/connect-cluster');
const { cleanupTestData } = require('../../business-actions/cleanup-test-data');

// The data this test created (user, tenant, invited user), filled in as soon as each thing exists
const testData = {};

test('aws kubernetes setup - create', async ({ page, browser }) => {
  // Tenant (~3 min) + cluster (~15-25 min) + installer
  test.setTimeout(75 * 60_000);
  const name = settings.clusterName;

  // Checks first, so nothing is created when the run can't succeed
  await test.step(`${requiredTools().join(', ')} are installed`, () => checkTools(requiredTools()));
  config.installerUrl; // INSTALLER_URL is set (fails now if not; the script is downloaded later)
  if (await clusterExists()) {
    throw new Error(`Cluster ${name} (or its leftovers) already exists: run awsKubernetesSetup:terminate first`);
  }

  // 1. Tenant (saved, so terminate finds it even if the cluster is gone)
  const tenant = await test.step('create tenant', () => createTenant({ page, browser }, testData));
  saveCreated('aws-kubernetes-setup', { tenantId: tenant.id, email: tenant.email });

  // 2. Cluster, tagged with the tenant
  testData.clusterStarted = true;
  await createCluster(tenant);

  // 3. Connect it to JellyCloud
  await connectCluster({ browser }, tenant);

  const message = `Tenant ${tenant.tenantName} (id ${tenant.id}) and cluster ${name} were created and connected successfully`;
  console.log(message);
  test.info().annotations.push({ type: 'Result', description: message });
});

// Failed: delete everything it created (cluster first, then the tenant and its user)
test.afterEach(async ({ browser, request }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account) return;
  testInfo.setTimeout(testInfo.timeout + 75 * 60_000); // time for both deletions

  const errors = [];
  if (testData.clusterStarted) {
    console.log(`Test failed: deleting cluster ${settings.clusterName}`);
    try {
      await deleteCluster();
    } catch (err) {
      errors.push(`Deleting cluster ${settings.clusterName}: ${err.message.split('\n')[0]}`);
    }
  }
  errors.push(...(await cleanupTestData({ browser, request }, testData)));
  if (errors.length) throw new Error(`Cleanup after the failure was incomplete:\n${errors.join('\n')}`);
  if (testData.tenant) clearSaved('aws-kubernetes-setup', testData.tenant.id); // nothing left to terminate
});
