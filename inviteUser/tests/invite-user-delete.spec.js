// @ts-check
// INVITE USER - DELETE ONLY (npm run inviteUser:delete):
// removes what the last "create only" saved in .last-invite.json: the invited user,
// the tenant and the original user. If nothing is saved, uses $env:TENANT_ID and
// $env:TENANT_EMAIL (the original user); the invited user is $env:INVITED_EMAIL, or by default
// the original email with "-invited" added. The original user's password is SIGNUP_PASSWORD.
// Fails if anything is left. All steps one by one: README.md.
const { test } = require('@playwright/test');
const { deleteInviteRun } = require('../flows/invite-run');
const { newInviteeData } = require('../flows/invite-user');
const { loadInviteToDelete } = require('../utils/last-invite');
const { config } = require('../utils/config');

test('invite user - delete', async ({ browser, request }) => {
  // Waiting for the CloudFormation stack to be deleted can take a while
  test.setTimeout(30 * 60_000);

  const target = loadInviteToDelete({ inviteeEmailOf: (email) => newInviteeData({ email }).email });
  test.skip(
    !target,
    'Nothing to delete: nothing saved by a create, and $env:TENANT_ID / $env:TENANT_EMAIL are not both set'
  );

  console.log(
    target.source === 'saved'
      ? `Using what the last create saved: tenant ${target.tenantId}, users ${target.email} and ${target.invitedEmail}`
      : `Nothing saved: using $env:TENANT_ID ${target.tenantId}, $env:TENANT_EMAIL ${target.email}, invited user ${target.invitedEmail}`
  );

  const errors = await deleteInviteRun(
    { browser, request },
    {
      account: { email: target.email, password: config.signupPassword },
      tenant: { id: target.tenantId },
      invitee: { email: target.invitedEmail },
    }
  );
  if (errors.length) throw new Error(`Delete was incomplete:\n${errors.join('\n')}`);
  console.log(`Deleted: users ${target.invitedEmail} and ${target.email}, tenant ${target.tenantId}`);
});
