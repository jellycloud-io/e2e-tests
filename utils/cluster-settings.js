const path = require('path');
const { config } = require('./config');

/**
 * Cluster settings. Defaults give the cheapest cluster the JellyCloud Operator fits on:
 * 1 Spot node with 2 vCPUs and 8 GB, no NAT gateway.
 *
 * Every run gets its own cluster, named e2e-<flow>-<variant>-<tenant id>, so runs never share one
 * and can run at the same time. A test names its flow and variant first, then the cluster gets
 * the tenant id once the tenant exists:
 *   const key = selectCluster('nodepool', 'oracleForEks');  // key: nodepool-oracleforeks
 *   useClusterOfTenant(tenant.id);                           // e2e-nodepool-oracleforeks-5546940089
 * The key also names the saved file of the flow (.saved/<key>.json).
 *
 * Env vars (all optional):
 *   CLUSTER_PREFIX        first part of the cluster name     (default: e2e)
 *   K8S_VERSION           Kubernetes version, e.g. 1.34      (default: eksctl's default)
 *   NODE_INSTANCE_TYPES   comma-separated EC2 types          (default: t3.large,t3a.large)
 *   NODE_CAPACITY         spot | on-demand                   (default: spot = cheapest)
 *   NODE_COUNT            number of nodes                    (default: 1)
 *   MIN_FREE_PODS         pods that must still fit           (default: 2)
 */
const ROOT = path.join(__dirname, '..');
const FLOWS = ['clustersetup', 'onboarding', 'nodepool'];
const prefix = () => process.env.CLUSTER_PREFIX || 'e2e';
let key; // <flow>-<variant>, e.g. nodepool-oracleforeks
let tenantId;

/** Names the flow and variant of the running test; returns its key, e.g. "nodepool-oracleforeks". */
function selectCluster(flow, variant) {
  if (!FLOWS.includes(flow)) throw new Error(`Unknown flow ${flow}: ${FLOWS.join(', ')}`);
  if (!variant) throw new Error(`selectCluster("${flow}") needs the variant, e.g. selectCluster("${flow}", "eks")`);
  key = `${flow}-${String(variant).toLowerCase()}`;
  tenantId = undefined;
  return key;
}

/** The cluster of this tenant from now on: e2e-<key>-<tenant id>. */
function useClusterOfTenant(id) {
  if (!key) throw new Error('No flow selected: call selectCluster(flow, variant) first');
  tenantId = String(id);
}

/** Start of the names of every cluster of the selected flow and variant: "e2e-<key>-". */
function clusterNamePrefix() {
  if (!key) throw new Error('No flow selected: call selectCluster(flow, variant) first');
  return `${prefix()}-${key}-`;
}

/** The tenant id in a cluster name of the selected flow and variant (null if it isn't one). */
function tenantIdOfCluster(name) {
  const start = clusterNamePrefix();
  return name.startsWith(start) && /^\d+$/.test(name.slice(start.length)) ? name.slice(start.length) : null;
}

// Requirements of the JellyCloud Operator (github.com/jellycloud-io/onboarding, cluster/README.md):
// Kubernetes 1.33+, and a node with 2 vCPUs and 4 GB allocatable. The installer's own check
// accepts 1900m CPU and 3300 MiB allocatable, so do we. A t3.medium (4 GB) has only 1930m and
// ~3293 MiB allocatable on EKS (seen on Kubernetes 1.37): too little, so the default is t3.large (8 GB).
const MIN_K8S = { major: 1, minor: 33 };
const OPERATOR_NODE = { cpuMilli: 1900, memMiB: 3300 };

const settings = {
  get clusterName() {
    if (!tenantId) throw new Error('The cluster name needs the tenant id: call useClusterOfTenant(tenant.id) first');
    return `${clusterNamePrefix()}${tenantId}`;
  },
  get region() {
    return config.awsRegion;
  },
  get profile() {
    return config.awsProfile;
  },
  k8sVersion: process.env.K8S_VERSION || undefined,
  minK8s: MIN_K8S,
  operatorNode: OPERATOR_NODE,
  instanceTypes: (process.env.NODE_INSTANCE_TYPES || 't3.large,t3a.large')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  spot: (process.env.NODE_CAPACITY || 'spot').toLowerCase() !== 'on-demand',
  nodeCount: Number(process.env.NODE_COUNT || 1),
  minFreePods: Number(process.env.MIN_FREE_PODS || 2),
  // Files the tests generate (not committed, see .gitignore)
  get kubeconfig() {
    return path.join(ROOT, '.kube', `${this.clusterName}.yaml`);
  },
  get generatedConfig() {
    return path.join(ROOT, '.generated', `${this.clusterName}-eksctl.yaml`);
  },
  get installerCopy() {
    return path.join(ROOT, '.generated', `${this.clusterName}-install.sh`);
  },
};

/** Environment for eksctl / kubectl / aws / the installer: same AWS sign-in and the new cluster. */
function toolEnv() {
  const env = {
    AWS_REGION: settings.region,
    AWS_DEFAULT_REGION: settings.region,
    KUBECONFIG: settings.kubeconfig,
  };
  if (settings.profile) env.AWS_PROFILE = settings.profile;
  return env;
}

module.exports = { settings, toolEnv, selectCluster, useClusterOfTenant, clusterNamePrefix, tenantIdOfCluster };
