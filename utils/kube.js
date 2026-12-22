const { run } = require('./shell');
const { toolEnv } = require('./cluster-settings');

/** kubectl <args> -o json against the test cluster (.kube/), parsed. */
async function kubectlJson(args) {
  const { out } = await run(`kubectl ${args} -o json`, { env: toolEnv(), quiet: true, timeoutMs: 2 * 60_000 });
  return JSON.parse(out);
}

const isReady = (node) => (node.status?.conditions || []).some((c) => c.type === 'Ready' && c.status === 'True');
const isActive = (pod) => !['Succeeded', 'Failed'].includes(pod.status?.phase);

/** { total, ready, names } of the cluster's nodes. */
async function getNodes() {
  const { items } = await kubectlJson('get nodes');
  return {
    total: items.length,
    ready: items.filter(isReady).length,
    names: items.map((n) => n.metadata.name),
  };
}

/**
 * How many more pods fit on the Ready nodes: each node's pod limit
 * (status.allocatable.pods) minus the pods already running there.
 */
async function freePodSlots() {
  const [{ items: nodes }, { items: pods }] = await Promise.all([
    kubectlJson('get nodes'),
    kubectlJson('get pods --all-namespaces'),
  ]);
  let free = 0;
  const perNode = [];
  for (const node of nodes.filter(isReady)) {
    const limit = Number(node.status.allocatable?.pods || 0);
    const used = pods.filter((p) => p.spec?.nodeName === node.metadata.name && isActive(p)).length;
    free += limit - used;
    perNode.push(`${node.metadata.name}: ${used}/${limit} pods`);
  }
  return { free, perNode };
}

/** Pods that are not (yet) Running with all containers ready, e.g. "default/web-1: Pending". */
async function podsNotReady() {
  const { items } = await kubectlJson('get pods --all-namespaces');
  return items
    .filter((p) => p.status?.phase !== 'Succeeded')
    .filter((p) => {
      const statuses = p.status?.containerStatuses || [];
      return p.status?.phase !== 'Running' || statuses.some((c) => !c.ready);
    })
    .map((p) => `${p.metadata.namespace}/${p.metadata.name}: ${p.status?.phase}`);
}

/** The cluster's Kubernetes version as { major, minor, text }, e.g. { major: 1, minor: 33, text: 'v1.33.4-eks' }. */
async function getServerVersion() {
  const { out } = await run('kubectl version -o json', { env: toolEnv(), quiet: true, timeoutMs: 2 * 60_000 });
  const v = JSON.parse(out).serverVersion;
  return { major: parseInt(v.major, 10), minor: parseInt(v.minor, 10), text: v.gitVersion };
}

/** Kubernetes CPU quantity ("1930m", "2") in millicores. */
function cpuMilli(q) {
  const v = String(q || '0');
  return v.endsWith('m') ? parseInt(v, 10) : Math.round(parseFloat(v) * 1000);
}

/** Kubernetes memory quantity ("3388640Ki", "4Gi", "4G") in MiB, as the installer computes it. */
function memMiB(q) {
  const m = String(q || '0').match(/^(\d+(?:\.\d+)?)([KMGT]i?|k)?$/);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const factor = { Ki: 1 / 1024, Mi: 1, Gi: 1024, Ti: 1024 * 1024, k: 1000 / 1048576, K: 1000 / 1048576, M: 1e6 / 1048576, G: 1e9 / 1048576, T: 1e12 / 1048576 }[m[2]] ?? 1 / 1048576;
  return Math.floor(n * factor);
}

/** Allocatable CPU (millicores) and memory (MiB) of each node, e.g. [{ name, cpu: 1930, mem: 3307 }]. */
async function nodeResources() {
  const { items } = await kubectlJson('get nodes');
  return items.map((n) => ({
    name: n.metadata.name,
    cpu: cpuMilli(n.status.allocatable?.cpu),
    mem: memMiB(n.status.allocatable?.memory),
  }));
}

/**
 * The Helm release (status, chart, namespace), or null if it is not installed.
 * Read with kubectl, not helm: Helm 3 keeps every revision of a release as a Secret labelled
 * owner=helm, name=<release>, status=<status>, version=<revision>; the newest revision is the
 * release's state. (No helm needed on this machine: on the Windows laptop helm.exe is blocked by
 * Device Guard; the installer pod has its own helm.)
 */
async function getHelmRelease(name) {
  const { items } = await kubectlJson(`get secrets -A -l owner=helm,name=${name}`);
  if (!items.length) return null;
  const latest = items.reduce((a, b) => (Number(b.metadata.labels.version) > Number(a.metadata.labels.version) ? b : a));
  const { status, version } = latest.metadata.labels;
  if (status === 'uninstalled') return null;
  return { status, revision: Number(version), namespace: latest.metadata.namespace };
}

/** Pods of a namespace that are not Running with all containers ready, and how many there are. */
async function namespacePods(namespace) {
  const { items } = await kubectlJson(`get pods -n ${namespace}`);
  const active = items.filter((p) => p.status?.phase !== 'Succeeded');
  const notReady = active
    .filter((p) => p.status?.phase !== 'Running' || (p.status?.containerStatuses || []).some((c) => !c.ready))
    .map((p) => `${p.metadata.name}: ${p.status?.phase}`);
  return { total: active.length, notReady };
}

/** The JellyCloud ClusterConfig resource (cluster-config), or null if it does not exist. */
async function getClusterConfig() {
  try {
    return await kubectlJson('get clusterconfig.controller.jellycloud.io cluster-config');
  } catch (err) {
    if (/NotFound|not found|the server doesn't have a resource type/i.test(err.message)) return null;
    throw err;
  }
}

module.exports = {
  kubectlJson,
  getNodes,
  freePodSlots,
  podsNotReady,
  getServerVersion,
  nodeResources,
  getHelmRelease,
  namespacePods,
  getClusterConfig,
  cpuMilli,
  memMiB,
};
