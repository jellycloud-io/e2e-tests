// @ts-check
// TENANT - CREATE + DELETE (npm run tenant:full):
// creates a user + tenant, then deletes them. If the create fails part-way, whatever it
// created is deleted anyway. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { createTenant } = require('../../business-actions/create-tenant');
const { cleanupTestDataOrFail } = require('../../business-actions/cleanup-test-data');

// The data this test created (user, tenant, invited user), filled in as soon as each thing exists
const testData = {};

test('tenant - full', async ({ page, browser, request }) => {
  // Create (up to ~30 min) + delete (up to ~30 min)
  test.setTimeout(60 * 60_000);

  await test.step('create tenant', () => createTenant({ page, browser }, testData));

  testData.deleting = true; // from here on, the test itself deletes (the afterEach doesn't)
  await test.step('delete tenant and its user', () => cleanupTestDataOrFail({ browser, request }, testData));
});

// The create failed: delete whatever it created
test.afterEach(async ({ browser, request }, testInfo) => {
  if (!testData.account || testData.deleting) return;
  testInfo.setTimeout(testInfo.timeout + 30 * 60_000);
  await cleanupTestDataOrFail({ browser, request }, testData, 'Cleanup');
});
