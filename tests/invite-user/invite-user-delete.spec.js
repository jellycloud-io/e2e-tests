// @ts-check
// INVITE USER - DELETE ONLY (npm run inviteUser:delete):
// deletes what the last "create only" saved in .saved/invite-user.json: the invited user, the
// tenant and the original user. If nothing is saved: TENANT_EMAIL, TENANT_ID (optional) and
// INVITED_EMAIL (optional) from the environment. Fails if anything is left.
// All steps one by one: README.md.
const { test } = require('@playwright/test');
const { config } = require('../../utils/config');
const { whatToDelete, clearSaved, describe } = require('../../utils/saved-data');
const { newInviteeData } = require('../../business-actions/invite-user');
const { cleanupTestDataOrFail } = require('../../business-actions/cleanup-test-data');

test('invite user - delete', async ({ browser, request }) => {
  // Waiting for the CloudFormation stack to be deleted can take a while
  test.setTimeout(30 * 60_000);

  const target = await whatToDelete('invite-user', { invitedEmailOf: (email) => newInviteeData({ email }).email });
  test.skip(!target, 'Nothing to delete: nothing saved by inviteUser:create, and TENANT_EMAIL is not set');
  console.log(`Deleting (${target.source}): ${describe(target)}`);

  await cleanupTestDataOrFail(
    { browser, request },
    {
      account: { email: target.email, password: config.signupPassword },
      tenant: { id: target.tenantId },
      invitee: { email: target.invitedEmail },
    }
  );
  clearSaved('invite-user', target.tenantId);
  console.log(`Deleted: ${describe(target)}`);
});
