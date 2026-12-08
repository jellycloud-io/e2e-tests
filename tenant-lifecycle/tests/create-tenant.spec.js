// @ts-check
// CREATE ONLY: creates a tenant; when it succeeds, saves its id and email for "delete only".
const { test } = require('@playwright/test');
const { createTenant } = require('../flows/create-tenant');

test('create tenant', async ({ page, browser }) => {
  // Sign-up + email + waiting for the CloudFormation stack (up to 20 min)
  test.setTimeout(30 * 60_000);
  await createTenant({ page, browser });
});
