const { test, expect } = require('@playwright/test');
const { signIn } = require('../utils/auth');
const { openMenuPage, attachScreenshot } = require('../utils/console-ui');
const { kubectlJson } = require('../utils/kube');

const CAPACITY_ANNOTATION = 'node.jellycloud.io/scalable-capacity';

/** The value after "<label>:" on a card: the rest of that line, or the next line. */
function cardValue(lines, label) {
  const i = lines.findIndex((l) => l.startsWith(`${label}:`));
  if (i < 0) return null;
  const rest = lines[i].slice(label.length + 1).trim();
  return rest || (lines[i + 1] || '').trim();
}

/** CPU architecture of the machine family: ARM64 for Ampere / ARM families, else AMD64. */
const architectureOf = (family) => (/\barm\b|ampere/i.test(family || '') ? 'ARM64' : 'AMD64');

/**
 * BUSINESS ACTION "check node pool in the Console": signs in as the tenant's user, opens Node Pools
 * and finds the card of the node pool `pool.name`. It must show what was chosen:
 *   the provider tag (Oracle), Region (starts with the first region of the delivery order),
 *   Instance Family "Machine Type - <machine>", Capacity (Spot first), Scaling Range
 *   "<min> to <max> Nodes", CPU Architecture (AMD64, or ARM64 for an ARM family).
 * `created`: what createNodePool returned ({ machineName, family, regions }).
 * Every difference is listed in one failure.
 */
async function checkNodePoolInConsole({ browser }, tenant, pool, created) {
  return test.step(`node pool ${pool.name} is shown in the Console as created`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await test.step('sign in', () => signIn(page, { email: tenant.email, password: tenant.password }));
      await test.step('open Node Pools', () => openMenuPage(page, 'Node Pools'));

      // The card: the innermost block with the pool's name and its "Scaling Range" row
      const card = page
        .locator('div')
        .filter({ has: page.getByText(pool.name, { exact: true }) })
        .filter({ hasText: 'Scaling Range' })
        .last();
      await expect(card, `node pool card ${pool.name}`).toBeVisible({ timeout: 60_000 });

      const lines = (await card.innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
      const shown = {
        region: cardValue(lines, 'Region'),
        family: cardValue(lines, 'Instance Family'),
        capacity: cardValue(lines, 'Capacity'),
        scaling: cardValue(lines, 'Scaling Range'),
        architecture: cardValue(lines, 'CPU Architecture'),
      };
      console.log(`Node pool card ${pool.name}: ${JSON.stringify(shown)}`);

      const problems = [];
      const check = (what, ok, expected) => {
        if (!ok) problems.push(`${what}: shows "${shown[what] ?? '(missing)'}", expected ${expected}`);
      };
      if (!lines.includes(pool.cloud)) problems.push(`provider tag: "${pool.cloud}" not shown`);
      const firstRegion = created.regions?.[0];
      check('region', firstRegion ? (shown.region || '').includes(firstRegion) : !!shown.region,
        firstRegion ? `to include "${firstRegion}"` : 'a region');
      check('family', (shown.family || '').includes(created.machineName), `to include "${created.machineName}"`);
      check('capacity', (shown.capacity || '').toLowerCase() === pool.capacity.toLowerCase(), `"${pool.capacity}"`);
      check('scaling', shown.scaling === `${pool.min} to ${pool.max} Nodes`, `"${pool.min} to ${pool.max} Nodes"`);
      const arch = architectureOf(created.family);
      check('architecture', shown.architecture === arch, `"${arch}"`);

      if (problems.length) throw new Error(`Node pool ${pool.name} in the Console:\n${problems.join('\n')}`);
      console.log(`Node pool ${pool.name} is shown in the Console with the chosen settings`);
    } catch (err) {
      await attachScreenshot(test.info(), page, 'Node Pools list when the check failed');
      throw err;
    } finally {
      await context.close();
    }
  });
}

/** A Kubernetes quantity as a number: cpu "90" / "4500m", memory "344000Mi" / "24Gi" (in MiB). */
function quantity(value, kind) {
  const m = String(value ?? '').match(/^([\d.]+)\s*([a-zA-Z]*)$/);
  if (!m) return NaN;
  const n = Number(m[1]);
  const unit = m[2];
  if (kind === 'cpu') return unit === 'm' ? n / 1000 : n;
  const mib = { '': 1 / 1048576, Ki: 1 / 1024, Mi: 1, Gi: 1024, Ti: 1048576, K: 1000 / 1048576, M: 1e6 / 1048576, G: 1e9 / 1048576 };
  return unit in mib ? n * mib[unit] : NaN;
}

/**
 * BUSINESS ACTION "check node pool in Kubernetes": the JellyCloud virtual node of the pool's CPU
 * architecture appears in the test cluster (jelly-node-generic-linux-amd64, or -arm64;
 * NODE_POOL_K8S_NODE overrides) within NODE_POOL_K8S_WAIT_MIN (default 5), and its annotation
 * node.jellycloud.io/scalable-capacity (like "kubectl describe node jelly-node-generic-linux-amd64"
 * -> Annotations) is what the pool can scale to: cpu = max instances x the machine's vCPU, memory
 * = max instances x its RAM (within NODE_POOL_K8S_MEMORY_TOLERANCE_PCT, default 5%), pods above 0.
 * Returns the capacity, e.g. { cpu: "90", memory: "344000Mi", pods: "110", ... }.
 */
async function checkNodePoolInKubernetes(pool, created) {
  const node = process.env.NODE_POOL_K8S_NODE || `jelly-node-generic-linux-${architectureOf(created.family).toLowerCase()}`;
  const waitMin = Number(process.env.NODE_POOL_K8S_WAIT_MIN || 5);
  return test.step(`Kubernetes node ${node} has the node pool's capacity`, async () => {
    let found = null;
    await expect
      .poll(async () => (found = await kubectlJson(`get node ${node}`).catch(() => null)) !== null, {
        message: `node ${node} in the cluster`,
        timeout: waitMin * 60_000,
        intervals: [15_000],
      })
      .toBe(true);

    const raw = found.metadata?.annotations?.[CAPACITY_ANNOTATION];
    expect(raw, `annotation ${CAPACITY_ANNOTATION} on node ${node}`).toBeTruthy();
    let capacity;
    try {
      capacity = JSON.parse(raw);
    } catch {
      throw new Error(`Annotation ${CAPACITY_ANNOTATION} on node ${node} is not JSON: ${raw}`);
    }
    console.log(`Node ${node} ${CAPACITY_ANNOTATION}: ${JSON.stringify(capacity)}`);

    // The capacity is what the pool can scale to: max instances x the machine's vCPU and RAM
    const nodes = Number(pool.max);
    const want = { cpu: nodes * created.vcpu, memoryMi: nodes * created.ramGb * 1024 };
    const tolerancePct = Number(process.env.NODE_POOL_K8S_MEMORY_TOLERANCE_PCT || 5);
    const got = { cpu: quantity(capacity.cpu, 'cpu'), memoryMi: quantity(capacity.memory, 'memory') };
    console.log(
      `Expected for ${nodes} x ${created.machineName} (${created.vcpu} vCPU, ${created.ramGb} GB): ` +
        `cpu ${want.cpu}, memory ${want.memoryMi}Mi (within ${tolerancePct}%)`
    );
    const problems = [];
    if (!(want.cpu > 0) || !(want.memoryMi > 0)) {
      problems.push(`the machine's size is unknown (vCPU ${created.vcpu}, RAM ${created.ramGb} GB): nothing to compare with`);
    } else {
      if (got.cpu !== want.cpu) problems.push(`cpu "${capacity.cpu}", expected ${want.cpu}`);
      if (!(Math.abs(got.memoryMi - want.memoryMi) <= (want.memoryMi * tolerancePct) / 100)) {
        problems.push(`memory "${capacity.memory}", expected ${want.memoryMi}Mi (within ${tolerancePct}%)`);
      }
    }
    if (!(Number(capacity.pods) > 0)) problems.push(`pods "${capacity.pods}" is not above 0`);
    if (problems.length) throw new Error(`Node ${node} ${CAPACITY_ANNOTATION}:\n${problems.join('\n')}`);
    return capacity;
  });
}

module.exports = { checkNodePoolInConsole, checkNodePoolInKubernetes };
