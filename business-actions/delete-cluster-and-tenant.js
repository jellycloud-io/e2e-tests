const { test } = require('@playwright/test');
const { settings, useClusterOfTenant, clusterNamePrefix, tenantIdOfCluster } = require('../utils/cluster-settings');
const { checkTools } = require('../utils/shell');
const { requiredTools } = require('../utils/installer');
const { config } = require('../utils/config');
const { getClusterStatus, listClusters } = require('../utils/eks');
const { whatToDelete, clearSaved, describe, saveCreated } = require('../utils/saved-data');
const { tenantFromClusterTags, clusterExists } = require('../utils/cluster');
const { deleteCluster } = require('./delete-cluster');
const { disconnectCluster } = require('./disconnect-cluster');
const { cleanupTestData } = require('./cleanup-test-data');

const firstLine = (err) => err.message.split('\n')[0];

/**
 * What a delete test deletes: a tenant and its cluster e2e-<key>-<tenant id> (if it exists).
 * The tenant: what the flow's create saved (.saved/<key>.json), else TENANT_EMAIL / TENANT_ID,
 * else the only cluster of this flow and variant in the region (its tags name the tenant); with
 * several such clusters TENANT_ID says which. Returns { hasCluster, target } (target null if no
 * tenant was found).
 */
async function findWhatToDelete(area) {
  let target = await whatToDelete(area);
  if (!target) {
    const names = await listClusters(clusterNamePrefix());
    const ids = names.map(tenantIdOfCluster).filter(Boolean);
    if (ids.length > 1) {
      throw new Error(`Several clusters of this test exist (${names.join(', ')}): set TENANT_ID (and TENANT_EMAIL) to choose`);
    }
    if (ids.length === 1) {
      useClusterOfTenant(ids[0]);
      const fromTags = await tenantFromClusterTags();
      target = fromTags
        ? { tenantId: String(fromTags.id), email: fromTags.email, source: 'the cluster tags' }
        : null;
      if (!target) console.log(`Cluster ${settings.clusterName} has no tenant tags: only the cluster is deleted`);
    }
    if (!ids.length) return { hasCluster: false, target: null };
  }
  if (target) useClusterOfTenant(target.tenantId);
  const hasCluster = await clusterExists();
  console.log(
    `Cluster ${settings.clusterName}: ${hasCluster ? 'exists' : 'not found'}; ` +
      `${target ? `${describe(target)}, from ${target.source}` : 'tenant: not found'}`
  );
  return { hasCluster, target };
}

/**
 * BUSINESS ACTION "delete cluster and tenant": tries every step, then fails if anything is left:
 *  1. disconnect the cluster from JellyCloud (install.sh --uninstall in a temporary pod), if ACTIVE
 *  2. delete the cluster
 *  3. `beforeTenant(tenantId)` (optional): more cleanup of the tenant's data, returns problems
 *  4. delete the tenant and its user
 * Then forgets what the area's create saved.
 */
async function deleteClusterAndTenant({ browser, request }, area, { hasCluster, target }, { beforeTenant } = {}) {
  const name = settings.clusterName;
  const errors = [];
  if (hasCluster) {
    await test.step(`${requiredTools().join(', ')} are installed`, () => checkTools(requiredTools()));
    if ((await getClusterStatus(name)) === 'ACTIVE') {
      try {
        await disconnectCluster();
      } catch (err) {
        errors.push(`Disconnect (install.sh --uninstall): ${firstLine(err)}`);
      }
    } else {
      console.log(`Cluster ${name} is not ACTIVE: nothing to disconnect`);
    }
    try {
      await deleteCluster();
    } catch (err) {
      errors.push(`Deleting cluster ${name}: ${firstLine(err)}`);
    }
  }

  if (target) {
    if (beforeTenant) errors.push(...(await beforeTenant(target.tenantId)));
    errors.push(
      ...(await cleanupTestData(
        { browser, request },
        { account: { email: target.email, password: config.signupPassword }, tenant: { id: target.tenantId } }
      ))
    );
  }

  if (errors.length) throw new Error(`Delete was incomplete:\n${errors.join('\n')}`);
  if (target) clearSaved(area, target.tenantId);
}

/**
 * After a failed create: deletes what this run created (no disconnect: the cluster goes anyway):
 * the cluster if its creation had started, `beforeTenant(tenantId)` (optional), then the tenant
 * and its user. Fails if anything is left.
 */
async function deleteAfterFailure({ browser, request }, testData, area, { beforeTenant } = {}) {
  const errors = [];
  if (testData.clusterStarted) {
    console.log(`Test failed: deleting cluster ${settings.clusterName}`);
    try {
      await deleteCluster();
    } catch (err) {
      errors.push(`Deleting cluster ${settings.clusterName}: ${firstLine(err)}`);
    }
  }
  if (beforeTenant && testData.tenant) errors.push(...(await beforeTenant(testData.tenant.id)));
  errors.push(...(await cleanupTestData({ browser, request }, testData)));
  if (errors.length) throw new Error(`Cleanup after the failure was incomplete:\n${errors.join('\n')}`);
  if (testData.tenant) clearSaved(area, testData.tenant.id); // nothing left to delete
}

/**
 * After a failed create-only test: deletes nothing, only says what was left and how to delete it.
 * The tenant was saved in .saved/<area>.json when it was created, and the cluster carries the
 * tenant in its tags, so the delete test finds both.
 */
function reportKeptAfterFailure(testData, area, deleteCommand) {
  // Saved again here in case the tenant creation itself failed after the tenant existed
  if (testData.tenant) saveCreated(area, { tenantId: testData.tenant.id, email: testData.account.email });
  const kept = [
    `user ${testData.account.email}`,
    testData.tenant ? `tenant ${testData.tenant.id}` : 'no tenant found',
    testData.clusterStarted ? `cluster ${settings.clusterName} (may be incomplete)` : 'no cluster',
  ];
  console.log(`Create failed - nothing deleted. Created: ${kept.join(', ')}. To delete: npm run ${deleteCommand}`);
}

module.exports = { findWhatToDelete, deleteClusterAndTenant, deleteAfterFailure, reportKeptAfterFailure };
