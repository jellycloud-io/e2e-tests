/**
 * Shared AWS client settings, same credentials as the AWS CLI:
 *  - locally: SSO profile "e2etest" (run "aws sso login --profile e2etest" first)
 *  - in GitHub Actions: credentials from aws-actions/configure-aws-credentials
 *
 * Env vars:
 *   AWS_PROFILE   local AWS CLI profile   (default: e2etest, ignored in CI)
 *   AWS_REGION    region of the services  (default: us-east-1)
 */
const awsConfig = {
  region: process.env.AWS_REGION || 'us-east-1',
  profile: process.env.CI ? undefined : process.env.AWS_PROFILE || 'e2etest',
};

module.exports = { awsConfig };
