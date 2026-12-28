/**
 * The cloud providers the onboarding tests can connect, one entry each. Every provider becomes a
 * Playwright project (playwright.config.js) and is part of the command:
 *   npm run onboarding:oracle:full   (playwright test onboarding-full.spec.js --project=oracle)
 * To add a provider: add an entry here, then its three scripts in package.json
 * (onboarding:<project>:full|create|delete) and its choices in .github/workflows/e2e.yml.
 *
 *  project            the provider's name in commands, project, cluster and test data names
 *  name               the provider's name on its Providers card ("Connect your cloud")
 *  credentialsSecret  Secrets Manager secret with the test credentials (<PROJECT>_CREDENTIALS_SECRET,
 *                     e.g. ORACLE_CREDENTIALS_SECRET, overrides it)
 *  fields             the Credentials fields of its panel, in the order they are filled:
 *    id           name used in the code
 *    label        the field's label in the Console; placeholder: used if the label isn't linked
 *    key          pattern of the secret key(s) holding its value
 *    required     the test fails if the secret has no value for it
 *    file         an upload field: { name, mimeType } of the file made from the value
 *    pem          the value is a PEM key; compared without line breaks and extra lines
 *    caseless     compared without case
 *    fallback     id of the field whose value is used when the secret has none
 *  keyOrder           order in which the field patterns are tried on a secret key (default:
 *                     the field order); the first match wins
 *  successMessage     the Console's message after Apply (it is enough that the message contains
 *                     it; APPLY_SUCCESS_TEXT overrides it)
 *
 * JellyCloud stores what was entered in PROVIDER_SECRET_NAME (default
 * providers/{tenantId}/{provider}), which the test compares with what it entered.
 */
const PROVIDERS = {
  Oracle: {
    project: 'oracle',
    name: 'Oracle',
    credentialsSecret: 'test/OCI',
    successMessage: 'Credentials saved',
    fields: [
      { id: 'userOcid', label: 'User OCID', placeholder: /^ocid1\.user/, key: /user/i, required: true },
      { id: 'fingerprint', label: 'Fingerprint', placeholder: /^aa:bb/, key: /finger/i, required: true, caseless: true },
      { id: 'tenancyOcid', label: 'Tenancy OCID', placeholder: /^ocid1\.tenancy/, key: /tenan/i, required: true },
      // For the root compartment the Console says to use the tenancy OCID
      { id: 'compartmentOcid', label: 'Compartment OCID', placeholder: /^ocid1\.compartment/, key: /compart/i, fallback: 'tenancyOcid' },
      {
        id: 'privateKey',
        label: 'Private key file',
        key: /private|pem|key.?(file|content|data)|^key$/i,
        required: true,
        pem: true,
        file: { name: 'oci_api_key.pem', mimeType: 'application/x-pem-file' },
      },
      { id: 'passphrase', label: 'Private key passphrase', placeholder: /encrypted/i, key: /pass/i },
      { id: 'region', label: 'Home region', placeholder: /automatically/i, key: /region/i, caseless: true },
    ],
    // "private_key_passphrase" is the passphrase, not the key
    keyOrder: ['passphrase', 'compartmentOcid', 'tenancyOcid', 'fingerprint', 'region', 'privateKey', 'userOcid'],
  },
};

/**
 * Node pool variants: a provider (onboarded first) on a cluster kind. Each is a Playwright project
 * for tests/node-pool: npm run nodePool:oracleForEks:full -> --project=oracleForEks.
 * To add one: an entry here, its scripts in package.json and its choices in the workflow.
 */
const NODE_POOL_VARIANTS = {
  oracleForEks: { provider: 'oracle', cluster: 'eks' },
};

/** The provider of the running test: its Playwright project (--project=oracle). */
function providerOfTest() {
  const { test } = require('@playwright/test');
  const project = test.info().project.metadata?.provider;
  const found = Object.values(PROVIDERS).find((p) => p.project === project);
  if (!found) {
    const choices = Object.values(PROVIDERS).map((p) => `onboarding:${p.project}:full`).join(', ');
    throw new Error(`These tests run per provider (Playwright project), e.g. npm run ${choices}`);
  }
  return found;
}

/** The secret with the provider's test credentials. */
function credentialsSecretOf(provider) {
  return process.env[`${provider.project.toUpperCase()}_CREDENTIALS_SECRET`] || provider.credentialsSecret;
}

module.exports = { PROVIDERS, NODE_POOL_VARIANTS, providerOfTest, credentialsSecretOf };
