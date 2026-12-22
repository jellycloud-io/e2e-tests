// @ts-check
// INVITE USER - CREATE + DELETE (npm run inviteUser:full):
// creates a user + tenant, the user invites a new user, the new user completes the registration,
// checks Cognito and DynamoDB, then deletes everything. If the test fails part-way, whatever it
// created is deleted anyway. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { createTenant } = require('../../business-actions/create-tenant');
const { inviteUser } = require('../../business-actions/invite-user');
const { cleanupTestDataOrFail } = require('../../business-actions/cleanup-test-data');

// The data this test created (user, tenant, invited user), filled in as soon as each thing exists
const testData = {};

test('invite user - full', async ({ page, browser, request }) => {
  // Tenant (~3 min) + invitation + registration + checks + delete
  test.setTimeout(60 * 60_000);

  const tenant = await test.step('create tenant', () => createTenant({ page, browser }, testData));
  await inviteUser({ browser }, tenant, testData);

  testData.deleting = true; // from here on, the test itself deletes (the afterEach doesn't)
  await test.step('delete the invited user, the tenant and its user', () =>
    cleanupTestDataOrFail({ browser, request }, testData)
  );
});

// The test failed before its delete stage: delete whatever it created
test.afterEach(async ({ browser, request }, testInfo) => {
  if (!testData.account || testData.deleting) return;
  testInfo.setTimeout(testInfo.timeout + 30 * 60_000);
  await cleanupTestDataOrFail({ browser, request }, testData, 'Cleanup');
});
