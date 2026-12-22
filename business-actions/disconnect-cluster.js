const { test, expect } = require('@playwright/test');
const { getHelmRelease } = require('../utils/kube');
const { runUninstall } = require('../utils/installer');
const { writeKubeconfig } = require('../utils/cluster');

/**
 * BUSINESS ACTION "disconnect cluster": install.sh --uninstall -y, if the JellyCloud Operator is
 * installed, then checks the Helm release is gone.
 */
async function disconnectCluster() {
  const release = 'jellycloud'; // the installer's default; --uninstall removes this release
  await test.step('cluster kubectl settings (.kube/)', writeKubeconfig);
  const before = await getHelmRelease(release);
  if (!before) {
    console.log(`Helm release ${release} not found: the cluster is not connected to JellyCloud`);
    return;
  }
  await test.step('disconnect from JellyCloud (install.sh --uninstall -y)', () => runUninstall());
  await test.step(`Helm release ${release} is gone`, async () => {
    expect(await getHelmRelease(release), `Helm release ${release}`).toBeNull();
  });
}

module.exports = { disconnectCluster };
