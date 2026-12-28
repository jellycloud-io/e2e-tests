const { config } = require('../utils/config');
const { deleteSecret } = require('../utils/secrets');

/**
 * BUSINESS ACTION "delete provider secret": deletes providers/<tenant id>/<provider>
 * (PROVIDER_SECRET_NAME), the credentials JellyCloud stored for the test tenant, at once and
 * without a recovery window. Nothing to do if it doesn't exist.
 * Returns the list of problems (empty if it is gone).
 */
async function deleteProviderSecret(tenantId, provider) {
  const name = config.providerSecretName(tenantId, provider.name);
  try {
    const deleted = await deleteSecret(name);
    console.log(deleted ? `Secret ${name} deleted` : `Secret ${name} does not exist: nothing to delete`);
    return [];
  } catch (err) {
    return [`Deleting secret ${name}: ${err.message.split('\n')[0]}`];
  }
}

module.exports = { deleteProviderSecret };
