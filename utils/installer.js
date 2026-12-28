const fs = require('fs');
const path = require('path');
const { config } = require('./config');
const { settings } = require('./cluster-settings');
const { runInstallerInPod } = require('./installer-pod');

/**
 * The JellyCloud cluster installer (install.sh). Installing uses the script the Console's Install
 * command names (bash <(curl -fsSL https://get.jellycloud.io/cluster/install.sh) ...); the
 * disconnect (--uninstall) uses the script from INSTALLER_URL.
 * It needs Linux, so it always runs in a temporary Linux pod inside the test cluster (see
 * installer-pod.js), on every machine: the Windows dev station and GitHub Actions alike.
 */

/** Tools this machine needs for the cluster tests (helm is only needed in the installer pod). */
function requiredTools() {
  return ['eksctl', 'kubectl', 'aws'];
}

/**
 * Downloads install.sh from `url` (default INSTALLER_URL) and keeps a copy in
 * .generated/<cluster>-install.sh. Line endings are normalized: bash can't run a script with
 * Windows (CRLF) endings.
 */
async function getInstallerScript(url = config.installerUrl) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(
      `Could not download the installer from ${url}: HTTP ${res.status}` +
        (res.status === 404 ? ' (check INSTALLER_URL: repo, tag and path)' : '')
    );
  }
  const text = (await res.text()).replace(/\r\n/g, '\n');
  fs.mkdirSync(path.dirname(settings.installerCopy), { recursive: true });
  fs.writeFileSync(settings.installerCopy, text);
  return { file: settings.installerCopy, text };
}

/**
 * Flags the test always passes, so the installer never stops to ask (there is no terminal):
 *  -y                  non-interactive: no "Continue?"; optional steps (ECR setup) only with their flags
 *  --platform eks      no auto-detection
 *  --cluster-name / --cluster-location   the cluster's identity, written to the ClusterConfig
 * then INSTALLER_ARGS (optional), e.g. "--scheduling-mode forbidden".
 */
function installerFlags() {
  return [
    '-y',
    '--platform',
    'eks',
    '--cluster-name',
    settings.clusterName,
    '--cluster-location',
    settings.region,
    ...config.installerArgs,
  ];
}

async function runScript(args, { scriptUrl, installArgs, timeoutMs }) {
  const script = await getInstallerScript(scriptUrl);
  const ownArgs = installArgs ? "<the Install command's arguments, not shown> " : '';
  console.log(`Installer ${scriptUrl || config.installerUrl} runs in a temporary pod in the cluster: install.sh ${ownArgs}${args.join(' ')}`);
  return runInstallerInPod({ script: script.text, args, installArgs, timeoutMs });
}

/**
 * Installs the JellyCloud Operator on the test cluster with the tenant's Install command from
 * the Console (connect-cluster.js parseInstallCommand): the script the command names, with the
 * command's arguments (--api-key ..., --version, --env) first, then installerFlags().
 * The API key is never on a command line or printed: it reaches the pod in a Secret.
 */
async function runInstaller({ scriptUrl, installArgs, timeoutMs = 30 * 60_000 }) {
  if (!scriptUrl || !installArgs) throw new Error('runInstaller: no Install command');
  return runScript(installerFlags(), { scriptUrl, installArgs, timeoutMs });
}

/**
 * Disconnects the cluster from JellyCloud: install.sh --uninstall -y (helm uninstall of the
 * Operator). The disconnect takes about 17 min: helm may wait up to `waitMin` (install.sh
 * --timeout), the pod 5 min more.
 */
async function runUninstall({ waitMin = disconnectWaitMin() } = {}) {
  return runScript(['--uninstall', '-y', '--timeout', String(waitMin * 60)], { timeoutMs: (waitMin + 5) * 60_000 });
}

/** How long to check the disconnect, in minutes (DISCONNECT_WAIT_MIN, default 18: it takes about 17). */
function disconnectWaitMin() {
  return Number(process.env.DISCONNECT_WAIT_MIN || 18);
}

/** The Helm release the installer installs the Operator as (OPERATOR_RELEASE, default jellycloud). */
function releaseName() {
  return process.env.OPERATOR_RELEASE || 'jellycloud';
}

module.exports = { runInstaller, runUninstall, disconnectWaitMin, installerFlags, releaseName, requiredTools };
