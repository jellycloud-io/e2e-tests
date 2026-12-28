const { runFile } = require('./shell');
const { config } = require('./config');

/**
 * AWS Secrets Manager through the AWS CLI (already required for the cluster tests), with the
 * same sign-in as the other AWS calls: locally AWS_PROFILE, in CI the job's credentials.
 * Secret values are never printed: the commands run quietly and only their names are logged.
 */
function aws(args, label) {
  const env = { AWS_REGION: config.awsRegion, AWS_DEFAULT_REGION: config.awsRegion };
  if (config.awsProfile) env.AWS_PROFILE = config.awsProfile;
  return runFile('aws', ['secretsmanager', ...args, '--region', config.awsRegion], {
    env,
    quiet: true,
    allowFail: true,
    timeoutMs: 2 * 60_000,
    label,
  });
}

const notFound = (err) => /ResourceNotFoundException/.test(err);

function failure(what, { code, err }) {
  // stderr of the AWS CLI holds the error, never the secret value
  return new Error(`${what} failed (exit ${code}): ${err.trim().split('\n').slice(-3).join(' ')}`);
}

/** True if the secret exists and is not scheduled for deletion. */
async function secretExists(name) {
  const res = await aws(['describe-secret', '--secret-id', name, '--output', 'json'], `aws secretsmanager describe-secret ${name}`);
  if (res.code !== 0) {
    if (notFound(res.err)) return false;
    throw failure(`Reading secret ${name}`, res);
  }
  return !JSON.parse(res.out).DeletedDate;
}

/** The secret's text value (SecretString). Fails if it doesn't exist. */
async function getSecretString(name) {
  const res = await aws(
    ['get-secret-value', '--secret-id', name, '--query', 'SecretString', '--output', 'text'],
    `aws secretsmanager get-secret-value ${name} (value not shown)`
  );
  if (res.code !== 0) {
    if (notFound(res.err)) throw new Error(`Secret ${name} does not exist in ${config.awsRegion}`);
    throw failure(`Reading secret ${name}`, res);
  }
  const value = res.out.replace(/\r?\n$/, '');
  if (!value || value === 'None') throw new Error(`Secret ${name} has no text value (SecretString)`);
  return value;
}

/** Deletes the secret at once (no recovery window). Returns false if it didn't exist. */
async function deleteSecret(name) {
  const res = await aws(
    ['delete-secret', '--secret-id', name, '--force-delete-without-recovery', '--output', 'json'],
    `aws secretsmanager delete-secret ${name}`
  );
  if (res.code !== 0) {
    if (notFound(res.err)) return false;
    throw failure(`Deleting secret ${name}`, res);
  }
  return true;
}

module.exports = { secretExists, getSecretString, deleteSecret };
