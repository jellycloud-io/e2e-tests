const { test, expect } = require('@playwright/test');
const { settings, toolEnv } = require('./cluster-settings');
const { run } = require('./shell');
const { getClusterStatus, getClusterTags, remainingClusterStacks } = require('./eks');
const { podsNotReady, getHelmRelease, namespacePods, getClusterConfig } = require('./kube');

// Helpers shared by the cluster business actions (create / connect / disconnect / delete cluster).

// The cluster is tagged with the tenant it was created for, so the delete tests can find
// the tenant later from AWS, on any machine (no state stored on disk).
const TENANT_ID_TAG = 'jellycloud-e2e-tenant-id';
const TENANT_EMAIL_TAG = 'jellycloud-e2e-tenant-email';

/** The tenant the cluster was created for, from its tags (null if none / no cluster). */
async function tenantFromClusterTags() {
  const tags = await getClusterTags(settings.clusterName);
  return tags[TENANT_ID_TAG] && tags[TENANT_EMAIL_TAG]
    ? { id: tags[TENANT_ID_TAG], email: tags[TENANT_EMAIL_TAG] }
    : null;
}

/** True if the cluster, or leftovers of a failed create, still exist. */
async function clusterExists() {
  const status = await getClusterStatus(settings.clusterName);
  const stacks = await remainingClusterStacks(settings.clusterName);
  return status !== null || stacks.length > 0;
}

/** Writes the cluster's kubectl settings to .kube/ (also on a machine that did not create it). */
async function writeKubeconfig() {
  await run(
    `eksctl utils write-kubeconfig --cluster ${settings.clusterName} --region ${settings.region} --kubeconfig "${settings.kubeconfig}"`,
    { env: toolEnv(), timeoutMs: 5 * 60_000 }
  );
}

/**
 * Checks what the installer reports when it is done (github.com/jellycloud-io/onboarding,
 * cluster/README.md): the Helm release is deployed, all pods in the "jelly" namespace are
 * ready, and the ClusterConfig "cluster-config" exists with the cluster's name.
 */
async function checkOperatorInstalled(release) {
  await test.step(`Helm release ${release} is deployed`, async () => {
    const r = await getHelmRelease(release);
    console.log(`Helm release ${release}: ${r ? `${r.status}, revision ${r.revision}, namespace ${r.namespace}` : 'not found'}`);
    expect(r?.status, `Helm release ${release}`).toBe('deployed');
  });
  await test.step('JellyCloud Operator pods (namespace jelly) are ready', async () => {
    await expect
      .poll(
        async () => {
          const { total, notReady } = await namespacePods('jelly');
          return total === 0 ? ['no pods yet'] : notReady;
        },
        { message: 'pods in namespace jelly not ready', timeout: 10 * 60_000, intervals: [15_000] }
      )
      .toEqual([]);
  });
  await test.step(`ClusterConfig cluster-config exists, cluster name ${settings.clusterName}`, async () => {
    const cc = await getClusterConfig();
    expect(cc, 'ClusterConfig cluster-config').not.toBeNull();
    expect(cc.spec?.global?.clusterName, 'ClusterConfig spec.global.clusterName').toBe(settings.clusterName);
  });
}

/** Waits until every pod (including the JellyCloud Operator's) is Running and ready. */
async function waitForAllPodsReady() {
  await expect
    .poll(podsNotReady, { message: 'Pods not Running/ready yet', timeout: 10 * 60_000, intervals: [15_000] })
    .toEqual([]);
}

module.exports = {
  TENANT_ID_TAG,
  TENANT_EMAIL_TAG,
  tenantFromClusterTags,
  clusterExists,
  writeKubeconfig,
  checkOperatorInstalled,
  waitForAllPodsReady,
};
