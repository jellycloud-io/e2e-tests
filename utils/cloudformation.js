const {
  CloudFormationClient,
  DescribeStacksCommand,
  ListStacksCommand,
} = require('@aws-sdk/client-cloudformation');
const { lazyClient } = require('./aws');

/**
 * Reads stacks (like the "Stacks" list in CloudFormation).
 * Tenant stacks are named "<stage>-tenant-<id>-<tenant name>", e.g. dev-tenant-6314103795-e2e-20261209143005,
 * so the stack is found by the "<stage>-tenant-<id>-" prefix (config.tenantStackPrefix).
 * IAM permissions needed: cloudformation:DescribeStacks, cloudformation:ListStacks
 */
const cf = lazyClient((cfg) => new CloudFormationClient(cfg));

const SUCCESS = ['CREATE_COMPLETE'];
// A failed create shows CREATE_FAILED, then usually rolls back to ROLLBACK_*
const FAILED = ['CREATE_FAILED', 'ROLLBACK_IN_PROGRESS', 'ROLLBACK_COMPLETE', 'ROLLBACK_FAILED'];

/** Newest stack whose name starts with `prefix`, or null if none exists (yet). */
async function findStack(prefix) {
  const matches = [];
  let NextToken;
  do {
    const res = await cf().send(new DescribeStacksCommand({ NextToken }));
    for (const s of res.Stacks || []) {
      if (s.StackName.startsWith(prefix)) matches.push(s);
    }
    NextToken = res.NextToken;
  } while (NextToken);
  matches.sort((a, b) => new Date(b.CreationTime) - new Date(a.CreationTime));
  return matches[0] || null;
}

/**
 * Waits until the tenant's stack has finished creating, then returns
 * { result: 'success' | 'failed', status, stackName }.
 */
async function waitForStackResult(prefix, { timeoutMs = 20 * 60_000, pollMs = 15_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let stack = null;
  while (Date.now() < deadline) {
    stack = await findStack(prefix);
    const status = stack?.StackStatus;
    if (SUCCESS.includes(status)) return { result: 'success', status, stackName: stack.StackName };
    if (FAILED.includes(status)) return { result: 'failed', status, stackName: stack.StackName };
    console.log(`Stack ${stack?.StackName ?? prefix + '*'}: ${status ?? 'not created yet'}, waiting...`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error(
    `Stack ${prefix}* did not finish within ${timeoutMs / 60_000} min ` +
      `(last status: ${stack?.StackStatus ?? 'not found'})`
  );
}

/**
 * Newest stack starting with `prefix` from ListStacks, which (unlike DescribeStacks)
 * also returns deleted stacks, like the "Deleted" filter in the console.
 */
async function findStackIncludingDeleted(prefix) {
  const matches = [];
  let NextToken;
  do {
    const res = await cf().send(new ListStacksCommand({ NextToken }));
    for (const s of res.StackSummaries || []) {
      if (s.StackName.startsWith(prefix)) matches.push(s);
    }
    NextToken = res.NextToken;
  } while (NextToken);
  matches.sort((a, b) => new Date(b.CreationTime) - new Date(a.CreationTime));
  return matches[0] || null;
}

/** Current status of one stack by its unique StackId (works for deleted stacks too). */
async function getStackStatusById(stackId) {
  const res = await cf().send(new DescribeStacksCommand({ StackName: stackId }));
  return res.Stacks?.[0]?.StackStatus ?? null;
}

/**
 * Waits until the tenant's stack is deleted.
 * `stackId` (from before the delete) is preferred; otherwise the newest stack with `prefix` is used.
 * Returns the final status (DELETE_COMPLETE); throws on DELETE_FAILED or timeout.
 */
async function waitForStackDeleted({ stackId, prefix }, { timeoutMs = 20 * 60_000, pollMs = 15_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let status = null;
  while (Date.now() < deadline) {
    if (!stackId) stackId = (await findStackIncludingDeleted(prefix))?.StackId;
    status = stackId ? await getStackStatusById(stackId) : null;
    if (status === 'DELETE_COMPLETE') return status;
    if (status === 'DELETE_FAILED') throw new Error(`Stack ${prefix}* deletion failed: DELETE_FAILED`);
    console.log(`Stack ${prefix}*: ${status ?? 'not found'}, waiting for DELETE_COMPLETE...`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error(
    `Stack ${prefix}* was not deleted within ${timeoutMs / 60_000} min (last status: ${status ?? 'not found'})`
  );
}

module.exports = { findStack, waitForStackResult, waitForStackDeleted };
