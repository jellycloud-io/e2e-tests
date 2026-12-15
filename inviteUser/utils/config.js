/**
 * All environment-specific settings and secrets, read from environment variables.
 * Nothing environment-specific is written in the code.
 *
 *  - Locally: put them in a .env file in the project folder (copy .env.example).
 *    .env is never committed (see .gitignore).
 *  - GitHub Actions: repository variables (vars.*) and secrets (secrets.*), see the workflow.
 *
 * A required value that is missing fails the test with a clear message, only when it is used.
 */
function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing environment variable ${name}: set it in .env (see .env.example) ` +
        'or in the GitHub Actions variables/secrets'
    );
  }
  return value;
}

const withoutTrailingSlash = (url) => url.replace(/\/+$/, '');

const config = {
  // JellyCloud URLs
  get consoleUrl() {
    return withoutTrailingSlash(required('CONSOLE_URL')); // e.g. https://console.dev.jellycloud.io
  },
  get apiUrl() {
    return withoutTrailingSlash(required('API_URL')); // e.g. https://api.dev.jellycloud.io
  },
  get signUpUrl() {
    return `${this.consoleUrl}/sign-up`;
  },
  get signInUrl() {
    return `${this.consoleUrl}/sign-in`;
  },

  // Environment name used in AWS resource names (dev-Tenants, dev-tenant-<id>-..., ...)
  get stage() {
    return required('STAGE'); // e.g. dev
  },
  get tenantsTable() {
    return process.env.TENANTS_TABLE || `${this.stage}-Tenants`;
  },
  get usersTable() {
    return process.env.USERS_TABLE || `${this.stage}-Users`;
  },
  get userPoolName() {
    return process.env.COGNITO_POOL_NAME || `${this.stage}-jellycloud-user-pool`;
  },
  /** Prefix of a tenant's CloudFormation stack and tables: "<stage>-tenant-<id>-..." */
  tenantStackPrefix(tenantId) {
    return `${this.stage}-tenant-${tenantId}-`;
  },

  // Secrets
  get signupPassword() {
    return required('SIGNUP_PASSWORD'); // password for the test accounts
  },
  get mailPassword() {
    return required('MAIL_PASSWORD'); // App password of the mailbox
  },

  // Mailbox that receives the verification codes; sign-up emails are <user>+<run id>@<domain>
  get mailUser() {
    return required('MAIL_USER'); // e.g. e2e@jellycloud.io
  },
  get mailHost() {
    return required('MAIL_HOST'); // e.g. imap.gmail.com
  },
  get mailFrom() {
    return required('MAIL_FROM'); // sender of the code, e.g. do-not-reply@jellycloud.io
  },

  // Generic test data
  get testPrefix() {
    return process.env.TEST_PREFIX || 'e2e';
  },

  // AWS: region always from the environment; locally an AWS CLI profile, in CI the job's credentials
  get awsRegion() {
    return required('AWS_REGION');
  },
  get awsProfile() {
    return process.env.CI ? undefined : process.env.AWS_PROFILE || undefined;
  },
};

module.exports = { config };
