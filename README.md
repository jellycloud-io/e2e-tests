# e2e-tests

This repo would be used to manage end-to-end tests and test suits to provide the real test
coverage for the deployed functionality.

## Commands to run tests

From the `e2e-tests` folder:

```
npm install
npx playwright install chromium
aws sso login --profile e2etest
```

| Command | What it does |
|---|---|
| `npm run tenant:full` | create a tenant, then delete it |
| `npm run tenant:create` | create a tenant and keep it (saved for `tenant:delete`) |
| `npm run tenant:delete` | delete what `tenant:create` saved |
| `npm run inviteUser:full` | create a tenant, invite a user, then delete everything |
| `npm run inviteUser:create` | create a tenant, invite a user and keep them (saved for `inviteUser:delete`) |
| `npm run inviteUser:delete` | delete what `inviteUser:create` saved |
| `npm run awsKubernetesSetup:create` | create a tenant + EKS cluster and connect them (saved for `terminate`) |
| `npm run awsKubernetesSetup:terminate` | disconnect and delete the cluster, then delete the tenant |
| `npm run report` | open the last HTML report |

Settings and secrets come from `.env` (copy `.env.example` to `.env` and fill in the two
passwords). In GitHub Actions they come from the repository variables and secrets.

## How the code is organized

```
e2e-tests/
  tests/               what to run, in which order (Playwright runs only these files)
    tenant/              tenant-full / tenant-create / tenant-delete .spec.js
    invite-user/         invite-user-full / -create / -delete .spec.js
    aws-kubernetes-setup/  aws-kubernetes-setup-create / -terminate .spec.js
  business-actions/    one business action per file, written once, used by every test that needs it
    create-tenant.js       sign up a user + tenant and check it
    delete-tenant.js       delete a tenant and check it
    invite-user.js         invite a user, complete the registration, check it
    delete-user.js         delete a user through the API
    cleanup-test-data.js   delete everything a test created (invited user, tenant, tenant's user)
    create-cluster.js      create the EKS cluster for a tenant and check it
    connect-cluster.js     connect the cluster to JellyCloud (installer) and check it
    disconnect-cluster.js  disconnect the cluster from JellyCloud (installer --uninstall)
    delete-cluster.js      delete the EKS cluster and check nothing is left
  utils/               technical helpers: config, mail, Cognito, DynamoDB, CloudFormation, EKS,
                       kubectl, installer, cluster checks, sign-in, saved data ...
  .github/workflows/e2e.yml   GitHub Actions
```

A test is a short list of business actions. For example, "create tenant" is written once, in
`business-actions/create-tenant.js`; `tenant-create.spec.js` runs it alone, and
`invite-user-full.spec.js` runs it as its first stage, before "invite user".

## Test data

Every test creates its own data; no test uses data of another test.

- Names: `e2e+<x>` where `<x>` is the run id, a dash and a 2-letter tag of the test file:
  - the run id is the start time (UTC, `yyyyMMddHHmmss`) locally, or the GitHub run id in CI;
  - the tag is the first letter of the test area and of the action: `tf` tenant full,
    `tc` tenant create, `if` invite user full, `ic` invite user create, `ac` AWS Kubernetes
    setup create. Example: `e2e+20261215140641-tf@jellycloud.io`.
- The original user is `e2e+<x>@jellycloud.io`, the invited user `e2e+<x>-invited@jellycloud.io`;
  company and tenant name `e2e+<x>`. All emails arrive in the test mailbox `MAIL_USER`.
- A "create" test saves what it created in its own file, for its "delete" test:
  `.saved/tenant.json`, `.saved/invite-user.json`, `.saved/aws-kubernetes-setup.json`
  (tenant id and emails, no passwords). The "delete" test removes the file when everything is
  deleted. A failed "create" deletes nothing, and saves what it created if the tenant exists.
- If nothing is saved (another machine, CI), a "delete" test uses `TENANT_EMAIL` (the user that
  created the tenant) and `TENANT_ID` (optional: if empty, the tenant is found by the email).
  `inviteUser:delete` uses `INVITED_EMAIL`, by default `TENANT_EMAIL` with `-invited` added.
  ```
  $env:TENANT_EMAIL="e2e+<x>@jellycloud.io"; npm run tenant:delete
  ```

## The tests

### tenant:full (`tests/tenant/tenant-full.spec.js`)
1. [Create tenant](#create-tenant)
2. [Clean up test data](#clean-up-test-data)

If step 1 fails part-way, step 2 still runs for whatever was created.

### tenant:create (`tests/tenant/tenant-create.spec.js`)
1. [Create tenant](#create-tenant)
2. Save the tenant id and email in `.saved/tenant.json`.

### tenant:delete (`tests/tenant/tenant-delete.spec.js`)
1. Take the tenant from `.saved/tenant.json`, or `TENANT_EMAIL` / `TENANT_ID` (see Test data);
   if neither, the test is skipped.
2. [Clean up test data](#clean-up-test-data) (tenant and user), fail if anything is left.
3. Remove `.saved/tenant.json`.

### inviteUser:full (`tests/invite-user/invite-user-full.spec.js`)
1. [Create tenant](#create-tenant)
2. [Invite user](#invite-user)
3. [Clean up test data](#clean-up-test-data)

If step 1 or 2 fails part-way, step 3 still runs for whatever was created.

### inviteUser:create (`tests/invite-user/invite-user-create.spec.js`)
1. [Create tenant](#create-tenant)
2. [Invite user](#invite-user)
3. Save the tenant id and both emails in `.saved/invite-user.json`.

### inviteUser:delete (`tests/invite-user/invite-user-delete.spec.js`)
1. Take the tenant and both users from `.saved/invite-user.json`, or `TENANT_EMAIL` /
   `TENANT_ID` / `INVITED_EMAIL` (see Test data); if neither, the test is skipped.
2. [Clean up test data](#clean-up-test-data) (invited user, tenant, user), fail if
   anything is left.
3. Remove `.saved/invite-user.json`.

### awsKubernetesSetup:create (`tests/aws-kubernetes-setup/aws-kubernetes-setup-create.spec.js`)
1. Check `eksctl`, `kubectl` and `aws` are installed and `INSTALLER_URL` is set; the
   cluster `e2e-aws-kubernetes-setup` must not exist yet.
2. [Create tenant](#create-tenant); save the tenant id and email in
   `.saved/aws-kubernetes-setup.json`.
3. [Create cluster](#create-cluster)
4. [Connect cluster](#connect-cluster)

If it fails, it deletes what it created: [Delete cluster](#delete-cluster) (if step 3 started),
then [Clean up test data](#clean-up-test-data), and removes the saved file.

### awsKubernetesSetup:terminate (`tests/aws-kubernetes-setup/aws-kubernetes-setup-terminate.spec.js`)
1. Find the tenant: from the cluster's tags, else `.saved/aws-kubernetes-setup.json`, else
   `TENANT_EMAIL` / `TENANT_ID`. Skipped if there is no cluster and no tenant.
2. If the cluster is `ACTIVE`: [Disconnect cluster](#disconnect-cluster)
3. [Delete cluster](#delete-cluster)
4. [Clean up test data](#clean-up-test-data) (tenant and user)
5. Tries every step, then fails if anything is left; otherwise removes the saved file.

## Business actions, step by step

### Create tenant
`business-actions/create-tenant.js`

1. Open `<CONSOLE_URL>/sign-up` (retried up to 3 times on a DNS / network error).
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
5. Read the 6-digit verification code from the test mailbox: the mail from `MAIL_FROM` sent to
   `e2e+<x>@jellycloud.io` (only this user's code is accepted).
6. Enter the code (one digit per box) and click **Confirm**.
7. The verify window closes without an error.
8. **Set up two-factor authentication**: click **Skip for now**.
9. Cognito (`<STAGE>-jellycloud-user-pool`): the user is email verified, `CONFIRMED` and enabled.
10. DynamoDB `<STAGE>-Tenants`: a row with company name `e2e+<x>` exists, type `Tenant`, email
    `e2e+<x>@jellycloud.io`. Its `id` is the tenant id.
11. CloudFormation: wait until the stack `<STAGE>-tenant-<id>-e2e-<x>` has finished.
12. DynamoDB `<STAGE>-Tenants`: the row's status matches the stack (`Completed` / `Failed`).
13. Sign in as `e2e+<x>@jellycloud.io` in a new browser session (skip the two-factor offer).
14. The stack must have succeeded, otherwise the action fails here.

### Invite user
`business-actions/invite-user.js`

1. Sign in as the original user in a new browser session.
2. Open the **User menu** → **Invite User**.
3. The dialog **Send an email invitation** opens. Fill in:
   - Email: `e2e+<x>-invited@jellycloud.io`
   - First Name `E2E`, Last Name `Invited`
4. Click **Send Invite**.
5. The **Invitation Sent** dialog says "An invitation has been sent to
   `e2e+<x>-invited@jellycloud.io`". Click **Done** (or it closes by itself).
6. Find the invitation email ("Welcome to JellyCloud – Complete Your Registration") sent to
   `e2e+<x>-invited@jellycloud.io`, and read the **Registration Link** and the
   **Temporary Password** from it. The temporary password is never written to the log.
7. Open the Registration Link (the sign-in page) in a new browser session.
8. Sign in with the invited email and the temporary password (**Sign in with Email**).
9. The **Change Your Password** screen opens.
10. Fill in **New Password** and **Confirm New Password** with `SIGNUP_PASSWORD`.
11. Click **Change Password**; the screen closes without an error.
12. **Set up two-factor authentication**: click **Skip for now**.
13. The sign-in page opens again: sign in with the invited email and the new password.
14. If **Verify your email** appears: enter the code sent to the invited email and click **Confirm**.
15. If the two-factor offer appears again: click **Skip for now**.
16. The dashboard opens (not the sign-in page) and the **User menu** shows `E2E Invited`.
17. Cognito: the invited user is email verified, `CONFIRMED` and enabled.
18. DynamoDB `<STAGE>-Tenants`: the tenant row exists; its email column has the original
    user's email and not the invited user's email.
19. DynamoDB `<STAGE>-Tenants`: no row has the invited user's email (no tenant of its own).
20. DynamoDB `<STAGE>-Users`: a row for the original user and a row for the invited user, both
    connected to the tenant id (in their `tenants` map).
21. DynamoDB `<STAGE>-Users`: exactly these 2 users are connected to the tenant.

### Clean up test data
`business-actions/cleanup-test-data.js` – deletes everything the test created (invited user,
tenant, tenant's user), also after a failure part-way. Tries every step, then reports every
problem together.

1. If the tenant creation did not finish: look for the tenant row by company name
   `e2e+<x>`; if it exists, it is deleted in step 3.
2. Invited user (if there is one): [Delete user](#delete-user) with the original user's token.
   If the user is still in Cognito or `<STAGE>-Users` afterwards, it is checked again in step 5.
3. Tenant (if it exists): [Delete tenant](#delete-tenant).
4. Original user: if it is still in Cognito or `<STAGE>-Users` (normally the tenant deletion
   removes it), sign in for a fresh token, `DELETE <API_URL>/user/<email>` and wait up to
   2 minutes until it is gone. If that fails, the error says to delete it by hand.
5. Invited user (if its DELETE in step 2 left it): it must be gone from Cognito and
   `<STAGE>-Users` now.

### Delete user
`business-actions/delete-user.js`

1. Sign in in a new browser session to get a fresh application token (the original user's).
2. `DELETE <API_URL>/user/<email>` with it. On 401, sign in again and retry once. A 404 counts
   as "already gone" only if the user is not in `<STAGE>-Users`.
3. Report where the user still is (Cognito, `<STAGE>-Users`); the cleanup decides what that means.

### Delete tenant
`business-actions/delete-tenant.js`

1. Sign in as the tenant's user in a new browser session and take the application token; it
   must belong to this user and this tenant.
2. `DELETE <API_URL>/tenants/<id>` with the token.
3. CloudFormation: the stack `<STAGE>-tenant-<id>-*` reaches `DELETE_COMPLETE`.
4. DynamoDB: no tables ending with `-<id>` are left.
5. DynamoDB `<STAGE>-Tenants`: the tenant's row is removed.

### Create cluster
`business-actions/create-cluster.js`

1. `eksctl create cluster` from a generated definition: cluster `e2e-aws-kubernetes-setup`
   (`CLUSTER_NAME`), 1 Spot node `t3.large`/`t3a.large`, no NAT gateway, EKS Auto Mode off,
   tagged with the tenant id and email.
2. The cluster is `ACTIVE`; its kubectl settings are written to `.kube/`.
3. Kubernetes is 1.33 or newer.
4. The node(s) are `Ready`.
5. A node has 2 vCPUs and 4 GB allocatable (1900m CPU, 3300 MiB) for the JellyCloud Operator.
6. There is room for at least 2 more pods (`MIN_FREE_PODS`).

### Connect cluster
`business-actions/connect-cluster.js`

1. Sign in as the tenant's user, open **Add** → **Add Cluster** → **Connect Kubernetes cluster**
   and copy the **Install command** (`helm upgrade --install ...`). It contains the tenant's
   API key, so it is never printed.
2. Download the cluster installer from `INSTALLER_URL` (`cluster/install.sh` of
   github.com/jellycloud-io/onboarding, tag `1.0.0`).
3. Run it on Linux: `install.sh -y --platform eks --cluster-name <cluster>
   --cluster-location <region>` (+ `INSTALLER_ARGS`), with the Install command in
   `JELLY_HELM_COMMAND` (never on a command line), in a temporary Linux pod inside the cluster,
   see [Where the installer runs](#where-the-installer-runs).
4. The Helm release `jellycloud` is `deployed` (read with kubectl from Helm's release Secrets;
   helm itself is not needed on the machine).
5. The JellyCloud Operator pods (namespace `jelly`) are ready.
6. The `ClusterConfig` `cluster-config` exists with the cluster's name.
7. Every pod in the cluster is Running and ready.

### Disconnect cluster
`business-actions/disconnect-cluster.js`

1. Write the cluster's kubectl settings to `.kube/`.
2. If the Helm release `jellycloud` is installed: `install.sh --uninstall -y`, run the same way
   as in [Connect cluster](#connect-cluster) step 3.
3. The Helm release `jellycloud` is gone.

### Where the installer runs

`install.sh` needs Linux with bash, kubectl and helm, so it always runs in a temporary Linux pod
inside the test cluster: on the Windows dev station and in GitHub Actions alike. The real
`install.sh` runs there and the real Operator is installed. The test, with your kubectl access:

1. creates the namespace `jelly-installer` with a service account, a ClusterRoleBinding of that
   account to `cluster-admin` (the installer needs it: it installs CRDs and cluster-wide RBAC),
   a ConfigMap with `install.sh` and a Secret with the Install command. They are sent on stdin
   (`kubectl apply -f -`), so the API key never touches a file;
2. starts a Job with the image `INSTALLER_IMAGE` (default `alpine/k8s:1.35.3`: bash, kubectl,
   helm). The pod writes a kubeconfig for its own cluster with the service account's token and
   runs `install.sh` with the flags above;
3. shows the installer's output live and fails if the Job fails, or if the pod can't start;
4. always deletes the ClusterRoleBinding and the `jelly-installer` namespace afterwards. What the
   installer installed (in `default` and `jelly`) stays.

### Delete cluster
`business-actions/delete-cluster.js`

1. `eksctl delete cluster --wait`.
2. The cluster no longer exists.
3. No `eksctl-<cluster>-*` CloudFormation stacks are left.

## GitHub Actions

`.github/workflows/e2e.yml`:

- **Run workflow** (Actions → E2E tests): the default, **all**, runs every flow in parallel:
  `tenant:full`, `inviteUser:full`, and the cluster flow (`awsKubernetesSetup:create`, then
  `awsKubernetesSetup:terminate` in the same job; terminate runs even if create failed). Or pick
  one test, same names as the npm commands. For a
  delete test, fill in the tenant email (and optionally the tenant id / invited email): a
  "create" run on GitHub can't leave a saved file for a later run.
- **Every night** (turned off for now): the `schedule` lines in the workflow are commented out.
  Remove the `#` from them to run `tenant:full` and `inviteUser:full` every night at 01:23 UTC.
  It runs only from the default branch (`main`). The cluster tests only by hand (they cost
  money), one at a time.
- Repository variables: `STAGE`, `CONSOLE_URL`, `API_URL`, `AWS_REGION`, `MAIL_USER`,
  `MAIL_HOST`, `MAIL_FROM`, `INSTALLER_URL`. Secrets: `MAIL_PASSWORD`, `SIGNUP_PASSWORD`,
  `AWS_ROLE_ARN` (for the cluster tests the role also needs EKS/EC2 rights for eksctl).
- Reports, traces and `.saved/` are kept as artifacts for 14 days. They contain the values the
  tests type (passwords), so keep the repository's artifacts restricted.
