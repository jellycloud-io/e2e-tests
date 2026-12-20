const { test, expect } = require('@playwright/test');
const { settings, toolEnv } = require('../utils/cluster-settings');
const { run } = require('../utils/shell');
const { writeClusterConfig } = require('../utils/cluster-config');
const { getClusterStatus } = require('../utils/eks');
const { getNodes, freePodSlots, getServerVersion, nodeResources } = require('../utils/kube');
const { TENANT_ID_TAG, TENANT_EMAIL_TAG, writeKubeconfig } = require('../utils/cluster');

// BUSINESS ACTION "create cluster": the EKS cluster for a tenant (eksctl) and its checks.

/**
 * Creates the cheapest EKS cluster the JellyCloud Operator fits on (see utils/settings.js),
 * tagged with the tenant, and checks it: ACTIVE, Kubernetes 1.33+, nodes Ready, a node with
 * 2 vCPUs and 4 GB for the Operator, room for 2+ pods.
 */
async function createCluster(tenant) {
  const name = settings.clusterName;

  await test.step(`create cluster ${name} with eksctl (~15-25 min)`, async () => {
    const file = writeClusterConfig({ [TENANT_ID_TAG]: tenant.id, [TENANT_EMAIL_TAG]: tenant.email });
    await run(`eksctl create cluster -f "${file}" --kubeconfig "${settings.kubeconfig}"`, {
      env: toolEnv(),
      timeoutMs: 50 * 60_000,
    });
  });

  await test.step('cluster is ACTIVE', async () => {
    expect(await getClusterStatus(name)).toBe('ACTIVE');
    // Make sure kubectl can reach it (writes the cluster into .kube/)
    await writeKubeconfig();
  });

  const min = settings.minK8s;
  await test.step(`Kubernetes ${min.major}.${min.minor}+ (needed by the JellyCloud Operator)`, async () => {
    const v = await getServerVersion();
    console.log(`Kubernetes version: ${v.text}`);
    const ok = v.major > min.major || (v.major === min.major && v.minor >= min.minor);
    expect(ok, `Kubernetes ${v.text} is older than ${min.major}.${min.minor}: set K8S_VERSION`).toBe(true);
  });

  await test.step(`${settings.nodeCount} node(s) Ready`, async () => {
    await expect
      .poll(async () => (await getNodes()).ready, {
        message: `Ready nodes in ${name}`,
        timeout: 10 * 60_000,
        intervals: [15_000],
      })
      .toBe(settings.nodeCount);
    console.log(`Nodes: ${(await getNodes()).names.join(', ')}`);
  });

  const need = settings.operatorNode;
  await test.step('a node has 2 vCPUs and 4 GB for the JellyCloud Operator', async () => {
    const nodes = await nodeResources();
    console.log(`Allocatable: ${nodes.map((n) => `${n.name}: ${n.cpu}m CPU, ${n.mem} MiB`).join('; ')}`);
    const fits = nodes.some((n) => n.cpu >= need.cpuMilli && n.mem >= need.memMiB);
    expect(
      fits,
      `no node has ${need.cpuMilli}m CPU and ${need.memMiB} MiB allocatable: use a bigger NODE_INSTANCE_TYPES (t3.large or larger)`
    ).toBe(true);
  });

  await test.step(`room for at least ${settings.minFreePods} pods`, async () => {
    const { free, perNode } = await freePodSlots();
    console.log(`Pod capacity: ${perNode.join('; ')} -> ${free} more pods fit`);
    expect(free, 'free pod slots').toBeGreaterThanOrEqual(settings.minFreePods);
  });
}

module.exports = { createCluster };
