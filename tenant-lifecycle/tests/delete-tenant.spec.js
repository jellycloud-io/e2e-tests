// @ts-check
// DELETE ONLY: deletes the tenant whose id and email were saved by the last
// successful create; if nothing is saved, uses $env:TENANT_ID and $env:TENANT_EMAIL.
const { test } = require('@playwright/test');
const { deleteTenant } = require('../flows/delete-tenant');
const { loadTenantToDelete } = require('../utils/last-tenant');
const { config } = require('../utils/config');

test('delete tenant', async ({ browser }) => {
  // Waiting for the CloudFormation stack to be deleted can take a while
  test.setTimeout(30 * 60_000);

  const tenant = loadTenantToDelete();
  test.skip(
    !tenant,
    'No tenant to delete: nothing saved by a successful create, and $env:TENANT_ID / $env:TENANT_EMAIL are not both set'
  );

  console.log(
    tenant.source === 'saved'
      ? `Using the id and email saved by the last successful create`
      : `Nothing saved: using $env:TENANT_ID and $env:TENANT_EMAIL`
  );
  await deleteTenant({ browser }, {
    id: tenant.id,
    email: tenant.email,
    password: config.signupPassword,
  });
});
