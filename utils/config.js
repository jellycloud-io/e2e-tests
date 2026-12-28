/**
 * All environment-specific settings and secrets, read from environment variables.
 * Nothing environment-specific is written in the code.
 *
 *  - Locally: put them in the .env file in the e2e-tests folder (copy .env.example).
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
    return withoutTrailingSlash(required('CONSOLE_URL'));
  },
  get apiUrl() {
    return withoutTrailingSlash(required('API_URL'));
  },
  get signUpUrl() {
    return `${this.consoleUrl}/sign-up`;
  },
  get signInUrl() {
    return `${this.consoleUrl}/sign-in`;
  },

  // Environment name used in AWS resource names (<stage>-Tenants, <stage>-tenant-<id>-..., ...)
  get stage() {
    return required('STAGE');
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
    return required('SIGNUP_PASSWORD'); // password of the accounts the tests create
  },
  get mailPassword() {
    return required('MAIL_PASSWORD'); // App password of the test mailbox
  },

  // Test mailbox: receives the verification codes and invitations; test emails are
  // <user>+<run id>@<domain>
  get mailUser() {
    return required('MAIL_USER');
  },
  get mailHost() {
    return required('MAIL_HOST');
  },
  get mailFrom() {
    return required('MAIL_FROM'); // sender of the JellyCloud emails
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

  // Installer used to disconnect a cluster (install.sh --uninstall); installing uses the one named
  // in the Console's Install command (see .env.example)
  get installerUrl() {
    return required('INSTALLER_URL');
  },
  /** Extra installer flags, added after the ones the test always passes (optional). */
  get installerArgs() {
    return (process.env.INSTALLER_ARGS || '').split(/\s+/).filter(Boolean);
  },

  // Onboarding (the providers are in utils/providers.js)
  /** Secret JellyCloud writes for a tenant's provider (default providers/{tenantId}/{provider}). */
  providerSecretName(tenantId, provider) {
    return (process.env.PROVIDER_SECRET_NAME || 'providers/{tenantId}/{provider}')
      .replace('{tenantId}', String(tenantId))
      .replace('{provider}', provider);
  },
  /** Optional: the Console's message after Apply, instead of the provider's (utils/providers.js). */
  get applySuccessText() {
    return process.env.APPLY_SUCCESS_TEXT || '';
  },
  /** Minutes to wait for JellyCloud to store the provider secret after Apply (default 10). */
  get providerSecretWaitMin() {
    return Number(process.env.PROVIDER_SECRET_WAIT_MIN || 10);
  },
};

module.exports = { config };
