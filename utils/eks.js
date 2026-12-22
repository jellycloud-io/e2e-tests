const { EKSClient, DescribeClusterCommand } = require('@aws-sdk/client-eks');
const { CloudFormationClient, ListStacksCommand } = require('@aws-sdk/client-cloudformation');
const { lazyClient } = require('./aws');

/**
 * Reads the cluster and the CloudFormation stacks eksctl creates for it
 * ("eksctl-<cluster>-cluster", "eksctl-<cluster>-nodegroup-...").
 * IAM permissions needed: eks:DescribeCluster, cloudformation:ListStacks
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

module.exports = { getClusterStatus, getClusterTags, remainingClusterStacks };
