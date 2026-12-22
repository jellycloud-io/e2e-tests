// @ts-check
// AWS KUBERNETES SETUP - TERMINATE (npm run awsKubernetesSetup:terminate):
// disconnects the cluster from JellyCloud (install.sh --uninstall), deletes the cluster, then the
// tenant it was created for and its user. The tenant comes from the cluster's tags; if the
// cluster is already gone, from what awsKubernetesSetup:create saved in
// .saved/aws-kubernetes-setup.json, or from TENANT_EMAIL / TENANT_ID.
// Tries every step, then fails if anything is left. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { settings } = require('../../utils/cluster-settings');
const { checkTools } = require('../../utils/shell');
const { requiredTools } = require('../../utils/installer');
const { config } = require('../../utils/config');
const { getClusterStatus } = require('../../utils/eks');
const { whatToDelete, clearSaved, describe } = require('../../utils/saved-data');
const { tenantFromClusterTags, clusterExists } = require('../../utils/cluster');
const { deleteCluster } = require('../../business-actions/delete-cluster');
const { disconnectCluster } = require('../../business-actions/disconnect-cluster');
const { cleanupTestData } = require('../../business-actions/cleanup-test-data');

test('aws kubernetes setup - terminate', async ({ browser, request }) => {
  // Disconnect + cluster deletion (~10-20 min) + tenant deletion
  test.setTimeout(75 * 60_000);
  const name = settings.clusterName;

  // Which tenant: from the cluster's tags first, then what create saved, then the environment
  const fromTags = await tenantFromClusterTags();
  const target = fromTags
    ? { tenantId: String(fromTags.id), email: fromTags.email, source: 'the cluster tags' }
    : await whatToDelete('aws-kubernetes-setup');
  const hasCluster = await clusterExists();
  console.log(`Cluster ${name}: ${hasCluster ? 'exists' : 'not found'}; ${target ? `${describe(target)}, from ${target.source}` : 'tenant: not found'}`);
  test.skip(!hasCluster && !target, `Nothing to terminate: no cluster ${name} and no tenant`);

  const errors = [];
  if (hasCluster) {
    await test.step(`${requiredTools().join(', ')} are installed`, () => checkTools(requiredTools()));

    // 1. Disconnect from JellyCloud while the cluster still runs; the cluster is deleted even if this fails
    if ((await getClusterStatus(name)) === 'ACTIVE') {
      try {
        await disconnectCluster();
      } catch (err) {
        errors.push(`Disconnect (install.sh --uninstall): ${err.message.split('\n')[0]}`);
      }
    } else {
      console.log(`Cluster ${name} is not ACTIVE: nothing to disconnect`);
    }

    // 2. Delete the cluster
    try {
      await deleteCluster();
    } catch (err) {
      errors.push(`Deleting cluster ${name}: ${err.message.split('\n')[0]}`);
    }
  }

  // 3. Delete the tenant and its user
  if (target) {
    errors.push(
      ...(await cleanupTestData(
        { browser, request },
        { account: { email: target.email, password: config.signupPassword }, tenant: { id: target.tenantId } }
      ))
    );
  }

  if (errors.length) throw new Error(`Terminate was incomplete:\n${errors.join('\n')}`);
  if (target) clearSaved('aws-kubernetes-setup', target.tenantId);

  const message = `Cluster ${name} and tenant ${target ? target.tenantId : '(none)'} were terminated successfully`;
  console.log(message);
  test.info().annotations.push({ type: 'Result', description: message });
});
