const {
  CognitoIdentityProviderClient,
  ListUserPoolsCommand,
  ListUsersCommand,
} = require('@aws-sdk/client-cognito-identity-provider');

const { lazyClient } = require('./aws');
const { config } = require('./config');

/**
 * Reads users from Cognito (credentials and region: see utils/aws.js).
 *
 * User pool: "<STAGE>-jellycloud-user-pool", e.g. dev-jellycloud-user-pool
 * (can be overridden with COGNITO_POOL_NAME).
 *
 * IAM permissions needed: cognito-idp:ListUserPools, cognito-idp:ListUsers
 */
const client = lazyClient((cfg) => new CognitoIdentityProviderClient(cfg));

let cachedPoolId;

/** Finds the user pool id by its name (like clicking it in the "User pools" list). */
async function getUserPoolId(name = config.userPoolName) {
  if (cachedPoolId) return cachedPoolId;
  let NextToken;
  do {
    const res = await client().send(new ListUserPoolsCommand({ MaxResults: 60, NextToken }));
    const pool = (res.UserPools || []).find((p) => p.Name === name);
    if (pool) return (cachedPoolId = pool.Id);
    NextToken = res.NextToken;
  } while (NextToken);
  throw new Error(`Cognito user pool "${name}" not found in ${await client().config.region()}`);
}

/**
 * Finds the user created at sign-up by email (like the "Users" table)
 * and returns the three values shown there.
 */
async function getUserByEmail(email) {
  const UserPoolId = await getUserPoolId();
  const res = await client().send(
    new ListUsersCommand({ UserPoolId, Filter: `email = "${email}"`, Limit: 2 })
  );
  const user = (res.Users || [])[0];
  if (!user) return null;

  const attr = (n) => (user.Attributes || []).find((a) => a.Name === n)?.Value;
  return {
    username: user.Username,
    emailVerified: attr('email_verified') === 'true' ? 'Yes' : 'No', // "Email verified"
    confirmationStatus: user.UserStatus, // "Confirmation status", e.g. CONFIRMED
    status: user.Enabled ? 'Enabled' : 'Disabled', // "Status"
  };
}

module.exports = { getUserByEmail };
