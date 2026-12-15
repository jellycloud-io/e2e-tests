const { config } = require('./config');

/**
 * Settings for the AWS SDK clients, same credentials as the AWS CLI:
 *  - locally: the profile in AWS_PROFILE (run "aws sso login --profile <name>" first)
 *  - in GitHub Actions: credentials from aws-actions/configure-aws-credentials
 * Region: AWS_REGION.
 */
function awsClientConfig() {
  return { region: config.awsRegion, profile: config.awsProfile };
}

/** Creates the client on first use, so missing settings fail inside the test with a clear message. */
function lazyClient(create) {
  let client;
  return () => (client ??= create(awsClientConfig()));
}

module.exports = { awsClientConfig, lazyClient };
