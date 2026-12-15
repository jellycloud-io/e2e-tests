// @ts-check
// INVITE USER - CREATE ONLY (npm run inviteUser:create):
// creates a user + tenant, invites a new user, the new user completes the registration, checks
// Cognito and DynamoDB, and keeps everything. Saves the tenant id and both emails in
// .last-invite.json for "delete only" (npm run inviteUser:delete).
// If it fails, nothing is deleted: what was created is listed, and saved for "delete only" if
// the tenant exists.
// All steps one by one: README.md.
const { test } = require('@playwright/test');
const { createAndInvite } = require('../flows/invite-run');
const { newInviteeData } = require('../flows/invite-user');
const { saveLastInvite } = require('../utils/last-invite');

// What this run created, filled in as soon as each thing exists
const run = {};

test('invite user - create', async ({ page, browser }) => {
  // Tenant (~3 min) + invitation + registration + checks
  test.setTimeout(30 * 60_000);
  await createAndInvite({ page, browser }, run);
});

// Failed: keep everything, list it, and save it for "delete only" if the tenant exists
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !run.account) return;
  const invitedEmail = run.invitee?.email || newInviteeData(run.account).email;
  console.log(
    `Create failed - nothing deleted. Created: user ${run.account.email}` +
      (run.tenant ? `, tenant ${run.tenant.id}` : ', no tenant found') +
      (run.invitee ? `, invitation to ${run.invitee.email}` : '')
  );
  if (run.tenant) {
    saveLastInvite({ tenantId: run.tenant.id, email: run.account.email, invitedEmail });
    console.log('Saved for delete: run "npm run inviteUser:delete" to remove it');
  }
});
