/**
 * What the node pool test enters in "New Node Pool Configuration". Defaults as agreed; each can be
 * changed by an env var (all optional):
 *   NODE_POOL_CONTINENT      Continent                           (default: North America)
 *   NODE_POOL_TYPE           Type: CPU or GPU                    (default: CPU)
 *   NODE_POOL_VCPU           machine of the first family with    (default: 4 -> "4 vCPU")
 *   NODE_POOL_MIN            Quota - min instances               (default: 0)
 *   NODE_POOL_MAX            Quota - max instances               (default: 1)
 *   NODE_POOL_WARM           Warm nodes                          (default: 0)
 *   NODE_POOL_CAPACITY       Capacity Type                       (default: Spot First)
 *   NODE_POOL_SUCCESS_TEXT   message after Create Node Pool      (default: Node Pool configuration submitted successfully)
 *   NODE_POOL_MESSAGE_WAIT_SEC  seconds to wait for it            (default: 120; it can take 30 s or more)
 *   NODE_POOL_K8S_NODE       the JellyCloud node to check        (default: jelly-node-generic-linux-<amd64|arm64>)
 *   NODE_POOL_K8S_WAIT_MIN   minutes to wait for that node       (default: 5)
 * Always: name e2e-<tenant id>-<provider> (e.g. e2e-5546940089-oracle), cloud = the onboarded
 * provider, the first compartment, all deployment regions ("Select all"), the first family.
 */
function nodePoolSettings(tenant, provider) {
  const env = process.env;
  return {
    name: `e2e-${tenant.id}-${provider.project}`,
    cloud: provider.name,
    continent: env.NODE_POOL_CONTINENT || 'North America',
    type: env.NODE_POOL_TYPE || 'CPU',
    vcpu: Number(env.NODE_POOL_VCPU || 4),
    min: String(env.NODE_POOL_MIN ?? 0),
    max: String(env.NODE_POOL_MAX ?? 1),
    warm: String(env.NODE_POOL_WARM ?? 0),
    capacity: env.NODE_POOL_CAPACITY || 'Spot First',
    successText: env.NODE_POOL_SUCCESS_TEXT || 'Node Pool configuration submitted successfully',
    messageWaitSec: Number(env.NODE_POOL_MESSAGE_WAIT_SEC || 120),
  };
}

module.exports = { nodePoolSettings };
