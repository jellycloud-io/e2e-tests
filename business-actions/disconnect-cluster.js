const { test } = require('@playwright/test');
const { getHelmRelease, getNodes } = require('../utils/kube');
const { runUninstall, releaseName, disconnectWaitMin } = require('../utils/installer');
const { writeKubeconfig } = require('../utils/cluster');

/**
 * BUSINESS ACTION "disconnect cluster": install.sh --uninstall -y, if the JellyCloud Operator is
 * installed, then checks every minute, up to DISCONNECT_WAIT_MIN (default 18; a disconnect takes
 * about 17 min), whether the Helm release and the JellyCloud nodes (jelly-node-*) are gone. The
 * disconnect can also finish after the cluster is deleted, so a disconnect still running after
 * that time is logged, not a failure; a failing install.sh --uninstall is a failure.
 */
async function disconnectCluster() {
  const release = releaseName(); // the installer's default (jellycloud); --uninstall removes it
  await test.step('cluster kubectl settings (.kube/)', writeKubeconfig);
  const before = await getHelmRelease(release);
  if (!before) {
    console.log(`Helm release ${release} not found: the cluster is not connected to JellyCloud`);
    return;
  }
  console.log(`Helm release ${release}: ${before.status}, revision ${before.revision}, namespace ${before.namespace}`);
  const waitMin = disconnectWaitMin();
  const started = Date.now();
  await test.step('disconnect from JellyCloud (install.sh --uninstall -y)', () => runUninstall());

  // The disconnect can finish before or after the cluster is deleted: check every minute, up to
  // DISCONNECT_WAIT_MIN from the start of the uninstall, then go on with the delete either way.
  await test.step(`check the disconnect every minute (up to ${waitMin} min)`, async () => {
    for (;;) {
      const [left, { names }] = await Promise.all([getHelmRelease(release), getNodes()]);
      const jellyNodes = names.filter((n) => n.startsWith('jelly-node-'));
      const leftover = [left && `Helm release ${release} (${left.status})`, jellyNodes.length && `nodes ${jellyNodes.join(', ')}`]
        .filter(Boolean)
        .join('; ');
      const min = Math.floor((Date.now() - started) / 60_000);
      if (!leftover) {
        console.log(`Disconnect, after ${min} min: done (no Helm release ${release}, no JellyCloud nodes)`);
        return;
      }
      if (Date.now() - started >= waitMin * 60_000) {
        console.log(`Disconnect, after ${min} min: not finished yet (${leftover}); it may finish after the cluster is deleted`);
        return;
      }
      console.log(`Disconnect, after ${min} min: still there: ${leftover}`);
      await new Promise((r) => setTimeout(r, 60_000));
    }
  });
}

module.exports = { disconnectCluster };
