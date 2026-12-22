const { test, expect } = require('@playwright/test');
const { signIn } = require('../utils/auth');
const { runInstaller, installerFlags, releaseName } = require('../utils/installer');
const { checkOperatorInstalled, waitForAllPodsReady } = require('../utils/cluster');

/**
 * BUSINESS ACTION "connect cluster": connects the cluster in .kube/ to the tenant's JellyCloud:
 * copies the tenant's Install command from the Console, runs the cluster installer
 * (cluster/install.sh of github.com/jellycloud-io/onboarding) with it, then checks what the
 * installer reports (Helm release, Operator pods, ClusterConfig) and that every pod is ready.
 */
async function connectCluster({ browser }, tenant) {
  const helmCommand = await getInstallCommand({ browser }, tenant);
  await test.step(`install the JellyCloud Operator (install.sh ${installerFlags().join(' ')})`, () =>
    runInstaller({ helmCommand, timeoutMs: 30 * 60_000 })
  );
  await checkOperatorInstalled(releaseName(helmCommand));
  await test.step('all pods are Running and ready', waitForAllPodsReady);
}


/**
 * Signs in as the tenant and copies the Install command from the Console:
 * Add -> Add Cluster -> "Connect Kubernetes cluster" panel -> "Install command"
 * (default access mode "Seamless"). The command contains the tenant's API key,
 * so it is never printed.
 */
async function getInstallCommand({ browser }, tenant) {
  return test.step(`copy the Install command from the Console as ${tenant.email}`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await signIn(page, { email: tenant.email, password: tenant.password });

      // Add -> Add Cluster (the "Add Cluster" item may also be shown directly)
      const addCluster = page
        .getByRole('menuitem', { name: /add cluster/i })
        .or(page.getByRole('button', { name: /add cluster/i }));
      const add = page.getByRole('button', { name: /^add$/i });
      await expect(add.or(addCluster).first()).toBeVisible({ timeout: 30_000 });
      if (!(await addCluster.first().isVisible())) await add.first().click();
      await addCluster.first().click();

      await expect(page.getByRole('heading', { name: 'Connect Kubernetes cluster' })).toBeVisible({ timeout: 30_000 });

      // The command is shown wrapped over several lines: join it into one
      const commandBox = page.getByText(/^\s*helm upgrade --install/).first();
      await expect(commandBox).toBeVisible({ timeout: 30_000 });
      const command = (await commandBox.innerText()).replace(/\s+/g, ' ').trim();

      expect(command.startsWith('helm upgrade --install'), 'Install command starts with "helm upgrade --install"').toBe(true);
      expect(/--set apiKey=\S+/.test(command), 'Install command contains the API key (--set apiKey=...)').toBe(true);
      console.log('Install command copied from the Console (API key not shown)');
      return command;
    } finally {
      await context.close();
    }
  });
}

module.exports = { connectCluster };
