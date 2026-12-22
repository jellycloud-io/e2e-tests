const { spawn } = require('child_process');

/**
 * Runs a shell command (cmd.exe on Windows, sh elsewhere) and returns its output.
 * Output is shown live unless quiet. Fails on a non-zero exit code or timeout.
 */
function run(command, options = {}) {
  return spawnAndCollect(command, [], { ...options, shell: true });
}

/** Runs a program with arguments directly (no shell, so no quoting problems on Windows). */
function runFile(file, args, options = {}) {
  return spawnAndCollect(file, args, { ...options, shell: false });
}

function spawnAndCollect(
  command,
  args,
  { env = {}, quiet = false, timeoutMs = 60 * 60_000, allowFail = false, shell, label, input } = {}
) {
  return new Promise((resolve, reject) => {
    const shown = label || [command, ...args].join(' ');
    if (!quiet) console.log(`$ ${shown}`);
    // stdin: `input` if given (e.g. a manifest for "kubectl apply -f -", so secrets never touch
    // the disk); otherwise closed, so a command that unexpectedly asks a question gets no answer
    // instead of waiting until the timeout
    const child = spawn(command, args, {
      shell,
      env: { ...process.env, ...env },
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    if (input !== undefined) child.stdin.end(input);
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      killTree(child);
      reject(new Error(`Timed out after ${Math.round(timeoutMs / 60_000)} min: ${shown}`));
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      out += d;
      if (!quiet) process.stdout.write(d);
    });
    child.stderr.on('data', (d) => {
      err += d;
      if (!quiet) process.stderr.write(d);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 || allowFail) return resolve({ code, out, err });
      reject(new Error(`Command failed (exit ${code}): ${shown}\n${(err || out).slice(-2000)}`));
    });
  });
}

const TOOLS = {
  aws: { check: 'aws --version', install: 'winget install Amazon.AWSCLI' },
  eksctl: { check: 'eksctl version', install: 'winget install eksctl.eksctl' },
  kubectl: { check: 'kubectl version --client', install: 'winget install Kubernetes.kubectl' },
};

/**
 * Stops a command and everything it started. On Windows child.kill() stops only cmd.exe and
 * leaves the real program (eksctl, helm, ...) running, so the whole process tree is ended.
 */
function killTree(child) {
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill();
  }
}

/** Fails with install instructions if a command-line tool is missing. */
async function checkTools(names = Object.keys(TOOLS)) {
  const missing = [];
  for (const name of names) {
    const { code } = await run(TOOLS[name].check, { quiet: true, allowFail: true, timeoutMs: 60_000 });
    if (code !== 0) missing.push(`${name}  (install: ${TOOLS[name].install})`);
  }
  if (missing.length) {
    throw new Error(`Missing tools, install them and open a new terminal:\n  ${missing.join('\n  ')}`);
  }
}

module.exports = { run, runFile, checkTools };
