// @ts-check
// TENANT - DELETE ONLY (npm run tenant:delete):
// deletes what the last "create only" saved in .saved/tenant.json: the tenant and its user.
// If nothing is saved: TENANT_EMAIL and TENANT_ID (optional) from the environment.
// Fails if anything is left. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { config } = require('../../utils/config');
const { whatToDelete, clearSaved, describe } = require('../../utils/saved-data');
const { cleanupTestDataOrFail } = require('../../business-actions/cleanup-test-data');

test('tenant - delete', async ({ browser, request }) => {
  // Waiting for the CloudFormation stack to be deleted can take a while
  test.setTimeout(30 * 60_000);

  const target = await whatToDelete('tenant');
  test.skip(!target, 'Nothing to delete: nothing saved by tenant:create, and TENANT_EMAIL is not set');
  console.log(`Deleting (${target.source}): ${describe(target)}`);

  await cleanupTestDataOrFail(
    { browser, request },
    { account: { email: target.email, password: config.signupPassword }, tenant: { id: target.tenantId } }
  );
  clearSaved('tenant', target.tenantId);
  console.log(`Deleted: ${describe(target)}`);
});
