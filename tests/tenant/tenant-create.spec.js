// @ts-check
// TENANT - CREATE ONLY (npm run tenant:create):
// creates a user + tenant and keeps them. Saves the tenant id and email in .saved/tenant.json
// for "delete only" (npm run tenant:delete). If it fails, nothing is deleted: what was created
// is saved for "delete only" if the tenant exists. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { createTenant } = require('../../business-actions/create-tenant');
const { saveCreated } = require('../../utils/saved-data');

// The data this test created (user, tenant, invited user), filled in as soon as each thing exists
const testData = {};

test('tenant - create', async ({ page, browser }) => {
  // Sign-up + email + waiting for the CloudFormation stack (up to 20 min)
  test.setTimeout(30 * 60_000);
  const tenant = await test.step('create tenant', () => createTenant({ page, browser }, testData));
  saveCreated('tenant', { tenantId: tenant.id, email: tenant.email });
});

// Failed: keep everything, save it for "delete only" if the tenant exists
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account) return;
  console.log(`Create failed - nothing deleted. Created: user ${testData.account.email}${testData.tenant ? `, tenant ${testData.tenant.id}` : ', no tenant found'}`);
  if (testData.tenant) saveCreated('tenant', { tenantId: testData.tenant.id, email: testData.account.email });
});
