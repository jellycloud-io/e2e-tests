// @ts-check
// INVITE USER - CREATE + DELETE (npm run inviteUser:full):
// creates a user + tenant, invites a new user, the new user completes the registration, checks
// Cognito and DynamoDB, then (passed or failed) removes everything it created.
// All steps one by one: README.md.
const { test } = require('@playwright/test');
const { createAndInvite, deleteInviteRun } = require('../flows/invite-run');

// What this run created, filled in as soon as each thing exists (for the cleanup)
const run = {};

test('invite user', async ({ page, browser }) => {
  // Tenant (~3 min) + invitation + registration + checks
  test.setTimeout(30 * 60_000);
  await createAndInvite({ page, browser }, run);
});

// Delete, whether the test passed or failed: whatever was created
test.afterEach(async ({ browser, request }, testInfo) => {
  if (!run.account) return; // nothing was created
  testInfo.setTimeout(testInfo.timeout + 20 * 60_000);
  const errors = await deleteInviteRun({ browser, request }, run);
  if (errors.length) throw new Error(`Cleanup was incomplete:\n${errors.join('\n')}`);
});
