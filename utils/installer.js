const fs = require('fs');
const path = require('path');
const { config } = require('./config');
const { settings } = require('./cluster-settings');
const { runInstallerInPod } = require('./installer-pod');

/**
 * The JellyCloud cluster installer: cluster/install.sh of github.com/jellycloud-io/onboarding.
 * It needs Linux, so it always runs in a temporary Linux pod inside the test cluster (see
 * installer-pod.js), on every machine: the Windows dev station and GitHub Actions alike.
 */

/** Tools this machine needs for the cluster tests (helm is only needed in the installer pod). */
function requiredTools() {
  return ['eksctl', 'kubectl', 'aws'];
}

/**
 * Downloads install.sh from INSTALLER_URL (pinned to a release tag, so the script can't change
 * between a review and the run) and keeps a copy in .generated/install.sh. Line endings are
 * normalized: bash can't run a script with Windows (CRLF) endings.
 */
async function getInstallerScript() {
  const url = config.installerUrl;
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

async function runScript(args, { helmCommand, timeoutMs }) {
  const script = await getInstallerScript();
  console.log(`Installer runs in a temporary pod in the cluster: install.sh ${args.join(' ')}`);
  return runInstallerInPod({ script: script.text, args, helmCommand, timeoutMs });
}

/**
 * Installs the JellyCloud Operator on the test cluster (install.sh -y ...).
 * helmCommand: the tenant's Install command from the Console (contains its API key). It goes in
 * JELLY_HELM_COMMAND, never on a command line, as the onboarding README recommends, and it is
 * never printed (the installer masks the key too).
 */
async function runInstaller({ helmCommand, timeoutMs = 30 * 60_000 }) {
  if (!helmCommand) throw new Error('runInstaller: no Helm install command');
  return runScript(installerFlags(), { helmCommand, timeoutMs });
}

/** Disconnects the cluster from JellyCloud: install.sh --uninstall -y (helm uninstall of the Operator). */
async function runUninstall({ timeoutMs = 15 * 60_000 } = {}) {
  return runScript(['--uninstall', '-y'], { timeoutMs });
}

/**
 * The Helm release name in the Install command ("helm upgrade --install <release> <chart> ..."),
 * jellycloud if it can't be read. Only the name is returned, never the rest (it has the API key).
 */
function releaseName(helmCommand) {
  const tokens = String(helmCommand || '').trim().replace(/^\$\s*/, '').split(/\s+/);
  const start = tokens.findIndex((t) => t === 'upgrade' || t === 'install');
  for (const t of start >= 0 ? tokens.slice(start + 1) : []) {
    if (t === '--install' || t === '-i') continue;
    if (t.startsWith('-')) break;
    return t;
  }
  return 'jellycloud';
}

module.exports = { runInstaller, runUninstall, installerFlags, releaseName, requiredTools };
