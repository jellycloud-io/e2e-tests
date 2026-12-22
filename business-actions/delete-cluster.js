const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { settings, toolEnv } = require('../utils/cluster-settings');
const { run } = require('../utils/shell');
const { getClusterStatus, remainingClusterStacks } = require('../utils/eks');

// BUSINESS ACTION "delete cluster": eksctl delete cluster, then checks nothing is left.

/**
 * Deletes the cluster and everything eksctl created for it (node group, VPC, load balancers),
 * then checks the cluster and its CloudFormation stacks are gone.
 */
async function deleteCluster() {
  const name = settings.clusterName;

  await test.step(`delete cluster ${name} with eksctl (~10-20 min)`, () =>
    run(`eksctl delete cluster --name ${name} --region ${settings.region} --wait --disable-nodegroup-eviction`, {
      env: toolEnv(),
      timeoutMs: 40 * 60_000,
    })
  );

  await test.step('cluster no longer exists', async () => {
    await expect
      .poll(() => getClusterStatus(name), { message: `Cluster ${name}`, timeout: 10 * 60_000, intervals: [15_000] })
      .toBeNull();
  });

  await test.step(`no eksctl-${name}-* stacks left`, async () => {
    await expect
      .poll(async () => (await remainingClusterStacks(name)).map((s) => `${s.name} ${s.status}`), {
        message: `CloudFormation stacks of ${name} still there`,
        timeout: 10 * 60_000,
        intervals: [15_000],
      })
      .toEqual([]);
  });

  fs.rmSync(settings.kubeconfig, { force: true }); // the cluster's kubectl settings are useless now
  console.log(`Cluster ${name} was deleted`);
}

module.exports = { deleteCluster };
