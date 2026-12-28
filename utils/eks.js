const { EKSClient, DescribeClusterCommand, ListClustersCommand } = require('@aws-sdk/client-eks');
const { CloudFormationClient, ListStacksCommand } = require('@aws-sdk/client-cloudformation');
const { lazyClient } = require('./aws');

/**
 * Reads the cluster and the CloudFormation stacks eksctl creates for it
 * ("eksctl-<cluster>-cluster", "eksctl-<cluster>-nodegroup-...").
 * IAM permissions needed: eks:DescribeCluster, eks:ListClusters, cloudformation:ListStacks
 */
const eks = lazyClient((cfg) => new EKSClient(cfg));
const cf = lazyClient((cfg) => new CloudFormationClient(cfg));

/** Cluster status (CREATING, ACTIVE, DELETING...) or null if it doesn't exist. */
async function getClusterStatus(name) {
  try {
    const res = await eks().send(new DescribeClusterCommand({ name }));
    return res.cluster?.status ?? null;
  } catch (err) {
    if (err.name === 'ResourceNotFoundException') return null;
    throw err;
  }
}

/** eksctl stacks of this cluster that are not deleted yet: [{ name, status }]. */
async function remainingClusterStacks(name) {
  const prefix = `eksctl-${name}-`;
  const left = [];
  let NextToken;
  do {
    const res = await cf().send(new ListStacksCommand({ NextToken }));
    for (const s of res.StackSummaries || []) {
      if (s.StackName.startsWith(prefix) && s.StackStatus !== 'DELETE_COMPLETE') {
        left.push({ name: s.StackName, status: s.StackStatus });
      }
    }
    NextToken = res.NextToken;
  } while (NextToken);
  return left;
}

/** The cluster's tags ({} if it doesn't exist). */
async function getClusterTags(name) {
  try {
    const res = await eks().send(new DescribeClusterCommand({ name }));
    return res.cluster?.tags || {};
  } catch (err) {
    if (err.name === 'ResourceNotFoundException') return {};
    throw err;
  }
}

/** Names of the clusters in the region that start with `prefix`. */
async function listClusters(prefix) {
  const names = [];
  let nextToken;
  do {
    const res = await eks().send(new ListClustersCommand({ nextToken }));
    names.push(...(res.clusters || []).filter((n) => n.startsWith(prefix)));
    nextToken = res.nextToken;
  } while (nextToken);
  return names;
}

module.exports = { getClusterStatus, getClusterTags, remainingClusterStacks, listClusters };
