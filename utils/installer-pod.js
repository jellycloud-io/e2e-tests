const { run } = require('./shell');
const { toolEnv } = require('./cluster-settings');
const { kubectlJson } = require('./kube');

/**
 * Runs the JellyCloud installer (install.sh) on Linux inside the test cluster: a Kubernetes Job
 * with bash, kubectl and helm, signed in to its own cluster with a temporary service account
 * that has cluster-admin (the installer needs it: it installs CRDs and cluster-wide RBAC).
 *
 * Everything it needs lives in the temporary namespace "jelly-installer" and is deleted when the
 * installer is done, whether it passed or failed; only what install.sh installs stays:
 *   Namespace       jelly-installer
 *   ServiceAccount  jelly-installer          + ClusterRoleBinding jelly-installer -> cluster-admin
 *   ConfigMap       jelly-installer-script   install.sh (downloaded from INSTALLER_URL)
 *   Secret          jelly-install-command    the tenant's Install command (has the API key)
 *   Job             install / uninstall      the pod that runs install.sh
 * The manifest goes to "kubectl apply -f -" on stdin, so the API key is never written to a file
 * or put on a command line.
 *
 * INSTALLER_IMAGE: the image (default alpine/k8s, which has bash, kubectl, helm, curl, jq).
 */
const NAMESPACE = 'jelly-installer';
const ACCOUNT = 'jelly-installer';
const DEFAULT_IMAGE = 'alpine/k8s:1.35.3';

// In the pod: a kubeconfig for its own cluster with the service account's token (the token file
// is kept up to date by Kubernetes), then the installer with the test's flags ("$@").
// The context has no namespace, so the installer works in "default" as with a customer's
// kubeconfig: what it installs is never in the temporary jelly-installer namespace.
const POD_SCRIPT = `set -euo pipefail
SA=/var/run/secrets/kubernetes.io/serviceaccount
export HOME=/tmp KUBECONFIG=/tmp/kubeconfig
cat > "$KUBECONFIG" <<EOF
apiVersion: v1
kind: Config
clusters:
- name: this-cluster
  cluster:
    server: https://kubernetes.default.svc
    certificate-authority: $SA/ca.crt
users:
- name: ${ACCOUNT}
  user:
    tokenFile: $SA/token
contexts:
- name: ${ACCOUNT}
  context:
    cluster: this-cluster
    user: ${ACCOUNT}
current-context: ${ACCOUNT}
EOF
# Helm 4 removed "helm list --all", which install.sh uses to find the JellyCloud release (its error
# is hidden, so --uninstall says "release not found"). With Helm 4, --all in a "helm list" becomes
# the equivalent status flags, which Helm 3 and 4 both have.
if helm version --template '{{.Version}}' 2>/dev/null | grep -q '^v[4-9]'; then
  export REAL_HELM="$(command -v helm)"
  mkdir -p /tmp/helm-shim
  cat > /tmp/helm-shim/helm <<'SHIM'
#!/bin/bash
list=0; for x in "$@"; do [ "$x" = list ] && list=1; done
a=(); for x in "$@"; do
  if [ $list = 1 ] && [ "$x" = --all ]; then a+=(--deployed --failed --pending --uninstalling); else a+=("$x"); fi
done
exec "$REAL_HELM" "\${a[@]}"
SHIM
  chmod +x /tmp/helm-shim/helm
  export PATH="/tmp/helm-shim:$PATH"
  echo "[e2e] Helm $("$REAL_HELM" version --template '{{.Version}}'): 'helm list --all' (install.sh) runs as 'helm list --deployed --failed --pending --uninstalling' (Helm 4 has no --all)"
fi
# The Install command's own arguments (--api-key '...' --version ... --env ...) come first, as
# the Console shows them; they come from the Secret, so they are never on a command line.
if [ -n "\${JELLY_INSTALL_ARGS:-}" ]; then
  eval "set -- $JELLY_INSTALL_ARGS \\"\\$@\\""
fi
exec bash /installer/install.sh "$@"`;

const kubectl = (args, options = {}) =>
  run(`kubectl ${args}`, { env: toolEnv(), timeoutMs: 5 * 60_000, ...options });

/** The Kubernetes objects for one installer run, as one List for "kubectl apply -f -". */
function manifest({ jobName, script, args, installArgs, timeoutMs, image }) {
  const items = [
    { apiVersion: 'v1', kind: 'Namespace', metadata: { name: NAMESPACE } },
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: ACCOUNT, namespace: NAMESPACE } },
    {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'ClusterRoleBinding',
      metadata: { name: ACCOUNT },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' },
      subjects: [{ kind: 'ServiceAccount', name: ACCOUNT, namespace: NAMESPACE }],
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'jelly-installer-script', namespace: NAMESPACE },
      data: { 'install.sh': script },
    },
  ];
  // The tenant's Install command (has the API key): env vars from a Secret
  const secretData = {};
  if (installArgs) secretData.JELLY_INSTALL_ARGS = installArgs;
  const hasSecret = Object.keys(secretData).length > 0;
  if (hasSecret) {
    items.push({
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: { name: 'jelly-install-command', namespace: NAMESPACE },
      type: 'Opaque',
      stringData: secretData,
    });
  }
  items.push({
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name: jobName, namespace: NAMESPACE },
    spec: {
      backoffLimit: 0, // a failed install is not retried
      activeDeadlineSeconds: Math.ceil(timeoutMs / 1000),
      template: {
        metadata: { labels: { app: 'jelly-installer' } },
        spec: {
          serviceAccountName: ACCOUNT,
          restartPolicy: 'Never',
          containers: [
            {
              name: 'installer',
              image,
              command: ['bash', '-c', POD_SCRIPT, 'install.sh', ...args],
              envFrom: hasSecret ? [{ secretRef: { name: 'jelly-install-command' } }] : [],
              volumeMounts: [{ name: 'installer', mountPath: '/installer' }],
              resources: { requests: { cpu: '100m', memory: '128Mi' } },
            },
          ],
          volumes: [{ name: 'installer', configMap: { name: 'jelly-installer-script' } }],
        },
      },
    },
  });
  return JSON.stringify({ apiVersion: 'v1', kind: 'List', items });
}

/** Deletes everything the installer pod needed (not what install.sh installed). */
async function removeInstallerObjects() {
  await kubectl(`delete clusterrolebinding ${ACCOUNT} --ignore-not-found`, { quiet: true, allowFail: true });
  await kubectl(`delete namespace ${NAMESPACE} --ignore-not-found --wait=true --timeout=5m`, {
    quiet: true,
    allowFail: true,
    timeoutMs: 6 * 60_000,
  });
}

/** Waits until the installer pod has started (or failed to start). */
async function waitForPodStart(jobName) {
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    const { items } = await kubectlJson(`get pods -n ${NAMESPACE} -l job-name=${jobName}`);
    const pod = items[0];
    const state = pod?.status?.containerStatuses?.[0]?.state || {};
    if (state.running || state.terminated) return;
    const reason = state.waiting?.reason;
    if (/ErrImagePull|ImagePullBackOff|InvalidImageName|CreateContainerConfigError|CreateContainerError/.test(reason || '')) {
      throw new Error(`The installer pod could not start: ${reason} (${state.waiting.message || ''}). Check INSTALLER_IMAGE`);
    }
    if (Date.now() > deadline) {
      throw new Error(`The installer pod did not start within 10 min (${pod ? pod.status.phase : 'no pod'}${reason ? `, ${reason}` : ''})`);
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
}

/** "Complete" or "Failed" when the Job has finished, otherwise null. */
async function jobResult(jobName) {
  const job = await kubectlJson(`get job ${jobName} -n ${NAMESPACE}`);
  const done = (job.status?.conditions || []).find((c) => ['Complete', 'Failed'].includes(c.type) && c.status === 'True');
  return done ? { type: done.type, reason: done.reason, message: done.message } : null;
}

/**
 * Runs install.sh with `args` in the pod and shows its output live. Fails if the installer
 * fails. Optional, from the tenant's Install command (via a Secret): `installArgs` go before
 * `args` (JELLY_INSTALL_ARGS).
 */
async function runInstallerInPod({ script, args, installArgs, timeoutMs = 30 * 60_000 }) {
  const jobName = args.includes('--uninstall') ? 'uninstall' : 'install';
  const image = process.env.INSTALLER_IMAGE || DEFAULT_IMAGE;

  await removeInstallerObjects(); // leftovers of an interrupted earlier run
  try {
    console.log(`Starting the installer in namespace ${NAMESPACE} (job ${jobName}, image ${image})`);
    await kubectl('apply -f -', { input: manifest({ jobName, script, args, installArgs, timeoutMs, image }) });
    await waitForPodStart(jobName);

    // The installer's output, live, until the pod ends (the installer masks the API key)
    await kubectl(`logs -f job/${jobName} -n ${NAMESPACE}`, { allowFail: true, timeoutMs, label: `install.sh output (job ${jobName})` });

    let result = null;
    for (let i = 0; i < 24 && !result; i++) {
      result = await jobResult(jobName);
      if (!result) await new Promise((r) => setTimeout(r, 5_000));
    }
    if (result?.type !== 'Complete') {
      const { out } = await kubectl(`logs job/${jobName} -n ${NAMESPACE} --tail=30`, { quiet: true, allowFail: true });
      throw new Error(
        `install.sh ${args.join(' ')} failed in the cluster (job ${jobName}: ${result ? [result.reason || result.type, result.message].filter(Boolean).join(': ') : 'no result after 2 min'})\n${out}`
      );
    }
    console.log(`install.sh ${args.join(' ')} finished successfully`);
  } finally {
    await removeInstallerObjects();
    console.log(`Removed the temporary installer objects (namespace ${NAMESPACE}, cluster-admin binding)`);
  }
}

module.exports = { runInstallerInPod, manifest };
