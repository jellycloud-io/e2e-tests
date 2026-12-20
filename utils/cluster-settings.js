const path = require('path');
const { config } = require('./config');

/**
 * Cluster settings. Defaults give the cheapest cluster the JellyCloud Operator fits on:
 * 1 Spot node with 2 vCPUs and 8 GB, no NAT gateway.
 *
 * Env vars (all optional):
 *   CLUSTER_NAME          cluster name                       (default: e2e-aws-kubernetes-setup)
 *   K8S_VERSION           Kubernetes version, e.g. 1.34      (default: eksctl's default)
 *   NODE_INSTANCE_TYPES   comma-separated EC2 types          (default: t3.large,t3a.large)
 *   NODE_CAPACITY         spot | on-demand                   (default: spot = cheapest)
 *   NODE_COUNT            number of nodes                    (default: 1)
 *   MIN_FREE_PODS         pods that must still fit           (default: 2)
 */
const ROOT = path.join(__dirname, '..');
const clusterName = process.env.CLUSTER_NAME || 'e2e-aws-kubernetes-setup';

// Requirements of the JellyCloud Operator (github.com/jellycloud-io/onboarding, cluster/README.md):
// Kubernetes 1.33+, and a node with 2 vCPUs and 4 GB allocatable. The installer's own check
// accepts 1900m CPU and 3300 MiB allocatable, so do we. A t3.medium (4 GB) has only 1930m and
// ~3293 MiB allocatable on EKS (seen on Kubernetes 1.37): too little, so the default is t3.large (8 GB).
const MIN_K8S = { major: 1, minor: 33 };
const OPERATOR_NODE = { cpuMilli: 1900, memMiB: 3300 };

const settings = {
  clusterName,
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
  kubeconfig: path.join(ROOT, '.kube', `${clusterName}.yaml`),
  generatedConfig: path.join(ROOT, '.generated', `${clusterName}-eksctl.yaml`),
  installerCopy: path.join(ROOT, '.generated', 'install.sh'),
};

/** Environment for eksctl / kubectl / helm / aws / the installer: same AWS sign-in and the new cluster. */
function toolEnv() {
  const env = {
    AWS_REGION: settings.region,
    AWS_DEFAULT_REGION: settings.region,
    KUBECONFIG: settings.kubeconfig,
  };
  if (settings.profile) env.AWS_PROFILE = settings.profile;
  return env;
}

module.exports = { settings, toolEnv };
