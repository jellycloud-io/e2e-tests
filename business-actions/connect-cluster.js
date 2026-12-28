const { test, expect } = require('@playwright/test');
const { signIn } = require('../utils/auth');
const { runInstaller, installerFlags, releaseName } = require('../utils/installer');
const { checkOperatorInstalled, waitForAllPodsReady } = require('../utils/cluster');

/**
 * BUSINESS ACTION "connect cluster": connects the cluster in .kube/ to the tenant's JellyCloud:
 * copies the tenant's Install command from the Console, runs it in a temporary Linux pod inside
 * the cluster (see utils/installer-pod.js), then checks what the installer reports (Helm release,
 * Operator pods, ClusterConfig) and that every pod is ready.
 */
async function connectCluster({ browser }, tenant) {
  const install = await getInstallCommand({ browser }, tenant);
  await test.step(`install the JellyCloud Operator (install.sh ${installerFlags().join(' ')})`, () =>
    runInstaller({ ...install, timeoutMs: 30 * 60_000 })
  );
  await checkOperatorInstalled(releaseName());
  await test.step('all pods are Running and ready', waitForAllPodsReady);
}

/**
 * Signs in as the tenant and copies the Install command from the Console:
 * Add -> Add Cluster -> "Connect Kubernetes cluster" panel -> "Install command"
 * (default access mode "Seamless"), e.g.
 *   bash <(curl -fsSL https://get.jellycloud.io/cluster/install.sh) --api-key '...' --version ... --env dev
 * The command contains the tenant's API key, so it is never printed. If the command isn't found,
 * the page is closed before the error is raised.
 */
async function getInstallCommand({ browser }, tenant) {
  return test.step(`copy the Install command from the Console as ${tenant.email}`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    let text;
    try {
      await signIn(page, { email: tenant.email, password: tenant.password });

      // Add -> Add Cluster (the "Add Cluster" item may also be shown directly)
      const addCluster = page
        .getByRole('menuitem', { name: /add cluster/i })
        .or(page.getByRole('button', { name: /add cluster/i }));
      const add = page.getByRole('button', { name: /^\+?\s*add$/i });
      await expect(add.or(addCluster).first()).toBeVisible({ timeout: 30_000 });
      if (!(await addCluster.first().isVisible())) await add.first().click();
      await addCluster.first().click();

      const panel = page.getByRole('dialog', { name: 'Connect Kubernetes cluster', exact: true });
      await expect(panel).toBeVisible({ timeout: 30_000 });
      // The command box under "Install command" (shown wrapped over several lines)
      const box = panel.getByRole('code').or(panel.getByText(/^\s*bash\s+<\(curl/)).first();
      await box.waitFor({ timeout: 30_000 });
      text = await box.innerText();
    } catch (err) {
      await context.close();
      throw new Error(`The Install command was not found in "Connect Kubernetes cluster": ${err.message.split('\n')[0]}`);
    }
    await context.close();
    const install = parseInstallCommand(text);
    console.log(`Install command copied from the Console (${install.format}; API key not shown)`);
    return install;
  });
}

/**
 * The Console's Install command, bash <(curl -fsSL <url>) <args>  -> { format, scriptUrl, installArgs }
 * installArgs: the arguments as written (e.g. --api-key '...' --version X --env dev).
 * An error shows only the command's first words: the rest has the API key.
 */
function parseInstallCommand(text) {
  const command = String(text || '').replace(/\s+/g, ' ').trim().replace(/^\$\s*/, '');
  const installer = command.match(/^bash\s+<\(\s*curl\s+[^)]*?(https?:\/\/[^\s)]+)\s*\)\s*(.*)$/);
  if (installer) {
    const [, scriptUrl, installArgs] = installer;
    if (!/--api-key\s+\S+/.test(installArgs)) throw new Error('The Install command has no --api-key');
    return { format: `installer ${scriptUrl}`, scriptUrl, installArgs };
  }
  throw new Error(`Unknown Install command format, starting with "${command.split(' ').slice(0, 3).join(' ')}"`);
}

module.exports = { connectCluster, parseInstallCommand };
