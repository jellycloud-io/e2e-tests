// @ts-check
// CREATE AND DELETE: creates a tenant, then deletes that same tenant.
// The id goes straight from one step to the next (no saved file, TENANT_ID is ignored).
const { test } = require('@playwright/test');
const { createTenant } = require('../flows/create-tenant');
const { deleteTenant } = require('../flows/delete-tenant');

test('create and delete tenant', async ({ page, browser }) => {
  // Create (up to ~30 min) + delete (up to ~30 min)
  test.setTimeout(60 * 60_000);

  const tenant = await test.step('create tenant', () => createTenant({ page, browser }));
  await test.step(`delete tenant ${tenant.id}`, () => deleteTenant({ browser }, tenant));
});
