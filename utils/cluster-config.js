const fs = require('fs');
const path = require('path');
const { settings } = require('./cluster-settings');

/**
 * eksctl cluster definition for the cheapest cluster the JellyCloud Operator fits on:
 *  - 1 managed node with 2 vCPUs and 8 GB (t3.large / t3a.large, ~35 pods): a 4 GB node (t3.medium)
 *    leaves only ~3290 MiB allocatable on EKS, below the Operator's 3300 MiB
 *  - Spot capacity (much cheaper than on-demand; fine for short-lived test clusters)
 *  - no NAT gateway (it is billed per hour): the node runs in a public subnet
 *  - EKS Auto Mode off: the installer refuses Auto Mode clusters (no external node providers)
 */
function clusterConfigYaml(extraTags = {}) {
  const types = settings.instanceTypes.map((t) => `"${t}"`).join(', ');
  const tagLines = Object.entries(extraTags)
    .map(([k, v]) => `    ${k}: "${String(v).replace(/"/g, '')}"\n`)
    .join('');
  return `apiVersion: eksctl.io/v1alpha5
kind: ClusterConfig

metadata:
  name: ${settings.clusterName}
  region: ${settings.region}
${settings.k8sVersion ? `  version: "${settings.k8sVersion}"\n` : ''}  tags:
    purpose: e2e-aws-kubernetes-setup
    created-by: playwright-e2e
${tagLines}
autoModeConfig:
  enabled: false

vpc:
  nat:
    gateway: Disable

managedNodeGroups:
  - name: ng-1
    instanceTypes: [${types}]
    spot: ${settings.spot}
    desiredCapacity: ${settings.nodeCount}
    minSize: ${settings.nodeCount}
    maxSize: ${settings.nodeCount}
    volumeSize: 20
    privateNetworking: false
    tags:
      purpose: e2e-aws-kubernetes-setup
`;
}

/** Writes the definition to .generated/ and returns its path (for eksctl -f). */
function writeClusterConfig(extraTags = {}) {
  fs.mkdirSync(path.dirname(settings.generatedConfig), { recursive: true });
  fs.writeFileSync(settings.generatedConfig, clusterConfigYaml(extraTags));
  return settings.generatedConfig;
}

module.exports = { clusterConfigYaml, writeClusterConfig };
