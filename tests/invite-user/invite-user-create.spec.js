// @ts-check
// INVITE USER - CREATE ONLY (npm run inviteUser:create):
// creates a user + tenant, invites a new user, the new user completes the registration, checks
// Cognito and DynamoDB, and keeps everything. Saves the tenant id and both emails in
// .saved/invite-user.json for "delete only" (npm run inviteUser:delete). If it fails, nothing
// is deleted: what was created is saved for "delete only" if the tenant exists.
// All steps one by one: README.md.
const { test } = require('@playwright/test');
const { createTenant } = require('../../business-actions/create-tenant');
const { inviteUser, newInviteeData } = require('../../business-actions/invite-user');
const { saveCreated } = require('../../utils/saved-data');

// The data this test created (user, tenant, invited user), filled in as soon as each thing exists
const testData = {};

test('invite user - create', async ({ page, browser }) => {
  // Tenant (~3 min) + invitation + registration + checks
  test.setTimeout(30 * 60_000);
  const tenant = await test.step('create tenant', () => createTenant({ page, browser }, testData));
  const invitee = await inviteUser({ browser }, tenant, testData);
  saveCreated('invite-user', { tenantId: tenant.id, email: tenant.email, invitedEmail: invitee.email });
});

// Failed: keep everything, save it for "delete only" if the tenant exists
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !testData.account) return;
  console.log(
    `Create failed - nothing deleted. Created: user ${testData.account.email}` +
      (testData.tenant ? `, tenant ${testData.tenant.id}` : ', no tenant found') +
      (testData.invitee ? `, invitation to ${testData.invitee.email}` : '')
  );
  if (testData.tenant) {
    saveCreated('invite-user', {
      tenantId: testData.tenant.id,
      email: testData.account.email,
      invitedEmail: testData.invitee?.email || newInviteeData(testData.account).email,
    });
  }
});
