# inviteUser – "invite user" test

A JellyCloud user creates a tenant, invites a new user, and the new user completes the
registration from the invitation email. Then the test checks Cognito and DynamoDB, and removes
everything it created.

## Comands to run tests 

npm install
npx playwright install chromium
aws sso login --profile e2etest

npm run inviteUser:full

npm run inviteUser:create

npm run inviteUser:delete



## The three tests

| Command | Test file | What it does |
|---|---|---|
| `npm run inviteUser:full` (also `npm test`) | `tests/invite-user.spec.js` | **create + delete**: steps 1–36, then cleanup 37–41, whether the test passed or failed |
| `npm run inviteUser:create` | `tests/invite-user-create.spec.js` | **create only**: steps 1–36 and keeps everything. If it fails, nothing is deleted: it lists what was created and, if the tenant exists, saves it for `inviteUser:delete` |
| `npm run inviteUser:delete` | `tests/invite-user-delete.spec.js` | **delete only**: steps 38–41 for what the last create saved; fails if anything is left |

Run them from this folder. Settings and secrets come from `.env` (copy `.env.example`); in
GitHub Actions they come from the repository variables and secrets.

### What "delete only" deletes

1. What the last `inviteUser:create` (or `inviteUser:full`) saved in `.last-invite.json`: the
   tenant id, the original user's email and the invited user's email.
2. If nothing is saved: `TENANT_ID` and `TENANT_EMAIL` (the original user) from the
   environment. The invited user is `INVITED_EMAIL`, or by default the original email with
   `-invited` added (`e2e+<x>@jellycloud.io` → `e2e+<x>-invited@jellycloud.io`).
3. If neither: the test is skipped.

The original user's password is `SIGNUP_PASSWORD`. After everything is deleted,
`.last-invite.json` is removed, so the same run is not deleted twice.

```
# PowerShell: delete a run that was not saved
$env:TENANT_ID="<tenant id>"; $env:TENANT_EMAIL="e2e+<x>@jellycloud.io"; npm run inviteUser:delete
```

## Test steps

The run id `<x>` is the start time (UTC, `yyyyMMddHHmmss`) locally, or the GitHub run id in CI.

### 1. Create the original user and its tenant (sign-up)

1. Open `<CONSOLE_URL>/sign-up`.
2. Fill in the sign-up form:
   - Email: `e2e+<x>@jellycloud.io`
   - Password and Confirm password: `SIGNUP_PASSWORD`
   - First name `E2E`, Last name `Test`
   - Company name `e2e+<x>`
   - Country `Israel`
   - Tenant name `e2e+<x>`
   - Tenant color `Green`
   - Agree to the Terms and Conditions
3. Click **Create Account**.
4. The **Verify your email** window opens.
5. Read the 6-digit verification code from the test mailbox (`MAIL_USER`, sent by `MAIL_FROM`).
6. Enter the code (one digit per box) and click **Confirm**.
7. The verify window closes without an error.
8. **Set up two-factor authentication**: click **Skip for now**.
9. Cognito (`dev-jellycloud-user-pool`): the user is email verified, `CONFIRMED` and enabled.
10. DynamoDB `dev-Tenants`: a row with company name `e2e+<x>` exists, type `Tenant`, email
    `e2e+<x>@jellycloud.io`. Its `id` is the tenant id.
11. CloudFormation: wait until the stack `dev-tenant-<id>-e2e-<x>` is `CREATE_COMPLETE`.
12. DynamoDB `dev-Tenants`: the row's status is `Completed`.
13. Sign in as `e2e+<x>@jellycloud.io` in a new browser session (skip the two-factor offer).
14. The tenant must have been created successfully, otherwise the test fails here.

### 2. Invite the new user

15. Sign in as the original user in a new browser session.
16. Open the **User menu** → **Invite User**.
17. The dialog **Send an email invitation** opens. Fill in:
    - Email: `e2e+<x>-invited@jellycloud.io`
    - First Name `E2E`, Last Name `Invited`
18. Click **Send Invite**.
19. The **Invitation Sent** dialog says "An invitation has been sent to
    `e2e+<x>-invited@jellycloud.io`". Click **Done** (or it closes by itself).

### 3. The invited user completes the registration

20. Find the invitation email ("Welcome to JellyCloud – Complete Your Registration") sent to
    `e2e+<x>-invited@jellycloud.io`, and read the **Registration Link** and the
    **Temporary Password** from it. The temporary password is never written to the log.
21. Open the Registration Link (the sign-in page) in a new browser session.
22. Sign in with the invited email and the temporary password (**Sign in with Email**).
23. The **Change Your Password** screen opens.
24. Fill in **New Password** and **Confirm New Password** with `SIGNUP_PASSWORD`.
25. Click **Change Password**; the screen closes without an error.
26. **Set up two-factor authentication**: click **Skip for now**.
27. The sign-in page opens again: sign in with the invited email and the new password.
28. If **Verify your email** appears: enter the code from the mailbox and click **Confirm**.
29. If the two-factor offer appears again: click **Skip for now**.
30. The dashboard opens (not the sign-in page) and the **User menu** shows `E2E Invited`.

### 4. Checks in AWS

31. Cognito: the invited user is email verified, `CONFIRMED` and enabled.
32. DynamoDB `dev-Tenants`: the tenant row still exists, its email column has the original
    user's email and not the invited user's email.
33. DynamoDB `dev-Tenants`: no row has the invited user's email (the invited user got no tenant
    of its own).
34. DynamoDB `dev-Users`: a row for the original user and a row for the invited user, both
    connected to the tenant id (in their `tenants` map).
35. DynamoDB `dev-Users`: exactly these 2 users are connected to the tenant.

36. Save the tenant id, the original user's email and the invited user's email in
    `.last-invite.json` (for "delete only").

### 5. Delete / cleanup

In `inviteUser:full` this always runs (also when the test failed), `inviteUser:delete` runs steps 38–41,
and `inviteUser:create` never deletes. It removes whatever was created, even when the
create failed part-way, and tries every step, then reports every problem together.

37. If the tenant creation did not finish: look for the tenant row by company name
    `e2e+<x>`. If it exists, it is deleted in step 39.
38. Invited user (if the invitation was sent): sign in as the original user to get an API token,
    then `DELETE <API_URL>/user/<invited email>`. If the user is still in Cognito or `dev-Users`
    afterwards, it is checked again in step 41.
39. Tenant (if it exists): the delete tenant flow – sign in as the original user,
    `DELETE <API_URL>/tenants/<id>`, wait until the stack is `DELETE_COMPLETE`, no DynamoDB
    tables ending with `-<id>` are left, and the `dev-Tenants` row is removed.
40. Original user: if it is still in Cognito or `dev-Users` (normally the tenant deletion removes
    it), `DELETE <API_URL>/user/<email>` and wait up to 2 minutes until it is gone. If that
    fails, the error says to delete the user by hand.
41. Invited user (if its DELETE in step 38 left it): it must be gone from Cognito and `dev-Users`
    now. When everything is gone, `.last-invite.json` is removed.
