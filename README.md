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
| `npm run clusterSetup:eks:full` | create a tenant + EKS cluster, connect them, then delete everything |
| `npm run clusterSetup:eks:create` | create a tenant + EKS cluster and connect them (saved for `clusterSetup:eks:delete`) |
| `npm run clusterSetup:eks:delete` | disconnect and delete the cluster, then delete the tenant |
| `npm run onboarding:oracle:full` | tenant + connected cluster, connect Oracle in the Console, check the stored secret, then delete everything |
| `npm run onboarding:oracle:create` | the same, and keep everything (saved for `onboarding:oracle:delete`) |
| `npm run onboarding:oracle:delete` | disconnect and delete the Oracle onboarding cluster, the provider secret, the tenant |
| `npm run nodePool:oracleForEks:full` | onboarding Oracle on an EKS cluster, create an Oracle node pool, then delete everything |
| `npm run nodePool:oracleForEks:create` | the same, and keep everything (saved for `nodePool:oracleForEks:delete`) |
| `npm run nodePool:oracleForEks:delete` | disconnect and delete the node pool cluster, the provider secret, the tenant |
| `npm run report` | open the last HTML report |

Onboarding commands name the provider: `onboarding:<provider>:<action>`. Today `oracle`; another
provider (e.g. `onboarding:azure:full`) is added as described in [Connect provider](#connect-provider).

Settings and secrets come from `.env` (copy `.env.example` to `.env` and fill in the two
passwords). In GitHub Actions they come from the repository variables and secrets.

## How the code is organized

```
e2e-tests/
  tests/               what to run, in which order (Playwright runs only these files)
    tenant/              tenant-full / tenant-create / tenant-delete .spec.js
    invite-user/         invite-user-full / -create / -delete .spec.js
    cluster-setup/       cluster-setup-eks-full / -create / -delete .spec.js (per cluster kind)
    onboarding/          onboarding-full / -create / -delete .spec.js (run per provider)
    node-pool/           node-pool-full / -create / -delete .spec.js (run per variant)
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
    create-connected-cluster.js     tenant + cluster + connect (cluster setup, onboarding, node pool)
    onboard-provider.js             connect provider + check provider secret + success message
    create-node-pool.js             Node Pools -> + Add -> Add Node Pool -> fill -> Save -> Create Node Pool
    delete-cluster-and-tenant.js disconnect + delete the cluster, then the tenant; cleanup after a failure
    connect-provider.js             Providers -> <provider> -> Connect your cloud -> Credentials -> Apply
    check-provider-secret.js        providers/<tenant id>/<provider> holds the entered Credentials
    delete-provider-secret.js       delete providers/<tenant id>/<provider>
  utils/               technical helpers: config, mail, Cognito, DynamoDB, CloudFormation, EKS,
                       kubectl, installer, cluster checks, sign-in, saved data, Secrets Manager,
                       providers.js (the providers onboarding can connect) ...
  scripts/run-summary.js      the run summary GitHub Actions mails at the end of a run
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
    `tc` tenant create, `if` invite user full, `ic` invite user create, `cc` cluster setup
    create (`cf` full); onboarding and node pool add the variant: `of-oracle` onboarding full
    with Oracle, `nf-oracleforeks` node pool full. Example: `e2e+20261215140641-tf@jellycloud.io`.
- Every run of a cluster test has its own EKS cluster, `e2e-<flow>-<variant>-<tenant id>`
  (`CLUSTER_PREFIX`, default `e2e`), e.g. `e2e-nodepool-oracleforeks-5546940089`, tagged with the
  tenant id and email. So any tests can run at the same time; the limit is AWS's quota (below).
- The original user is `e2e+<x>@jellycloud.io`, the invited user `e2e+<x>-invited@jellycloud.io`;
  company and tenant name `e2e+<x>`. All emails arrive in the test mailbox `MAIL_USER`.
- A "create" test saves what it created in its own file, for its "delete" test:
  `.saved/tenant.json`, `.saved/invite-user.json`, and `.saved/<flow>-<variant>.json` for the
  cluster flows (`clustersetup-eks`, `onboarding-oracle`, `nodepool-oracleforeks`) (tenant id and
  emails, no passwords). The "delete" test removes the file when everything is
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

Every flow has three tests: **full** creates, checks and deletes, and if any step fails it
deletes everything it created up to then; **create** only creates and keeps everything, also
when it fails (it says what it left and saves it for the delete test); **delete** deletes what create left.

### clusterSetup:eks:full (`tests/cluster-setup/cluster-setup-eks-full.spec.js`)
Steps 1-4 of `clusterSetup:eks:create`, then steps 2-4 of `clusterSetup:eks:delete`
(disconnect, delete the cluster, delete the tenant and its user). If any step before the
delete fails, it deletes everything it created up to then: the cluster (if its creation
started), then the tenant and its user.

### clusterSetup:eks:create (`tests/cluster-setup/cluster-setup-eks-create.spec.js`)
1. Check `eksctl`, `kubectl` and `aws` are installed and `INSTALLER_URL` is set.
2. [Create tenant](#create-tenant); save the tenant id and email in
   `.saved/clustersetup-eks.json`.
3. [Create cluster](#create-cluster): `e2e-clustersetup-eks-<tenant id>`
4. [Connect cluster](#connect-cluster)

If it fails, nothing is deleted: it lists what it created, and `clusterSetup:eks:delete`
deletes it (the tenant is in `.saved/clustersetup-eks.json` and in the cluster's tags).

### clusterSetup:eks:delete (`tests/cluster-setup/cluster-setup-eks-delete.spec.js`)
1. Find the tenant, and with it its cluster `e2e-clustersetup-eks-<tenant id>`: from
   `.saved/clustersetup-eks.json`, else `TENANT_EMAIL` / `TENANT_ID`, else the only cluster named
   `e2e-clustersetup-eks-…` in the region (its tags name the tenant). If there are several such
   clusters, it stops and asks for `TENANT_ID`. Skipped if there is no cluster and no tenant.
2. If the cluster is `ACTIVE`: [Disconnect cluster](#disconnect-cluster)
3. [Delete cluster](#delete-cluster)
4. [Clean up test data](#clean-up-test-data) (tenant and user)
5. Tries every step, then fails if anything is left; otherwise removes the saved file.

### `onboarding:<provider>:full` (`tests/onboarding/onboarding-full.spec.js`)
`npm run onboarding:oracle:full` runs it for Oracle (Playwright project `oracle`, see
[Connect provider](#connect-provider)). Its cluster: `e2e-onboarding-<provider>-<tenant id>`;
saved file `.saved/onboarding-<provider>.json`.
1. Read the provider's credentials from its test secret (`test/OCI` for Oracle), before anything
   is created, so a broken secret costs nothing.
2. Check `eksctl`, `kubectl`, `aws` and `INSTALLER_URL`.
3. [Create tenant](#create-tenant); saved in `.saved/onboarding-<provider>.json`.
4. [Create cluster](#create-cluster), then [Connect cluster](#connect-cluster) (installer in a
   temporary pod inside the cluster).
5. [Connect provider](#connect-provider)
6. [Check provider secret](#check-provider-secret)
7. The Console showed the provider's success message after Apply (else the test fails, after
   step 6).
8. Terminate: [Disconnect cluster](#disconnect-cluster), [Delete cluster](#delete-cluster),
   delete the secret `providers/<tenant id>/<provider>`, [Clean up test data](#clean-up-test-data).

If any step before 8 fails, it deletes everything this test created up to then: the cluster (if
its creation started), the provider secret (if it exists), the tenant and its user. It only
ever touches its own cluster: the name has the tenant id of this run.

### `onboarding:<provider>:create` (`tests/onboarding/onboarding-create.spec.js`)
Steps 1-7 of the full test, then keeps everything for `onboarding:<provider>:delete`. If it
fails, nothing is deleted: it lists what it created, and `onboarding:<provider>:delete`
deletes it.

### `onboarding:<provider>:delete` (`tests/onboarding/onboarding-delete.spec.js`)
Like `clusterSetup:eks:delete`, for the `e2e-onboarding-<provider>-<tenant id>` cluster and
`.saved/onboarding-<provider>.json`, and it also deletes the secret `providers/<tenant id>/<provider>`
before the tenant.

### `nodePool:<variant>:full` (`tests/node-pool/node-pool-full.spec.js`)
`npm run nodePool:oracleForEks:full` runs it for the variant `oracleForEks`: the provider Oracle
on an EKS cluster (Playwright project `oracleForEks`, defined in `utils/providers.js`). Its
cluster: `e2e-nodepool-oracleforeks-<tenant id>`; saved file `.saved/nodepool-oracleforeks.json`.
1. Steps 1-7 of `onboarding:<provider>:full`: read the credentials, create the tenant, the cluster
   and connect it, [Connect provider](#connect-provider), [Check provider secret](#check-provider-secret).
2. [Create node pool](#create-node-pool)
3. [Check node pool](#check-node-pool): in the Console and in Kubernetes.
4. Terminate: [Disconnect cluster](#disconnect-cluster), [Delete cluster](#delete-cluster),
   delete the secret `providers/<tenant id>/<provider>`, [Clean up test data](#clean-up-test-data)
   (the node pool goes with the tenant).

If any step before 4 fails, it deletes everything it created up to then.

### `nodePool:<variant>:create` (`tests/node-pool/node-pool-create.spec.js`)
Steps 1-3 of the full test, then keeps everything for `nodePool:<variant>:delete`. If it fails,
nothing is deleted: it lists what it created, and `nodePool:<variant>:delete` deletes it.

### `nodePool:<variant>:delete` (`tests/node-pool/node-pool-delete.spec.js`)
Like `onboarding:<provider>:delete`, for the `e2e-nodepool-<variant>-<tenant id>` cluster and
`.saved/nodepool-<variant>.json`.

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

1. `eksctl create cluster` from a generated definition: cluster `e2e-<flow>-<variant>-<tenant id>`
   (see Test data), 1 Spot node `t3.large`/`t3a.large`, no NAT gateway, EKS Auto Mode off,
   tagged with the tenant id and email.
2. The cluster is `ACTIVE`; its kubectl settings are written to `.kube/`.
3. Kubernetes is 1.33 or newer.
4. The node(s) are `Ready`.
5. A node has 2 vCPUs and 4 GB allocatable (1900m CPU, 3300 MiB) for the JellyCloud Operator.
6. There is room for at least 2 more pods (`MIN_FREE_PODS`).

### Connect cluster
`business-actions/connect-cluster.js`

1. Sign in as the tenant's user, open **Add** → **Add Cluster** → **Connect Kubernetes cluster**
   and copy the **Install command**,
   `bash <(curl -fsSL https://get.jellycloud.io/cluster/install.sh) --api-key '…' --version … --env dev`.
   It contains the tenant's API key, so it is never printed. The installer is downloaded from
   the URL in the command, and the command's arguments are passed to it.
2. Run the installer on Linux, in a temporary Linux pod inside the cluster (see
   [Where the installer runs](#where-the-installer-runs)): `install.sh <the command's arguments>
   -y --platform eks --cluster-name <cluster> --cluster-location <region>` (+ `INSTALLER_ARGS`).
   The command's arguments reach the pod in a Kubernetes Secret, never on a command line.
3. (The disconnect, `install.sh --uninstall -y`, uses the installer from `INSTALLER_URL`.)
4. The Helm release `jellycloud` is `deployed` (read with kubectl from Helm's release Secrets;
   helm itself is not needed on the machine).
5. The JellyCloud Operator pods (namespace `jelly`) are ready.
6. The `ClusterConfig` `cluster-config` exists with the cluster's name.
7. Every pod in the cluster is Running and ready.

### Disconnect cluster
`business-actions/disconnect-cluster.js`

1. Write the cluster's kubectl settings to `.kube/`.
2. If the Helm release `jellycloud` is installed: `install.sh --uninstall -y --timeout 1080`,
   run the same way as in [Connect cluster](#connect-cluster) step 3. If it fails, the delete
   fails (after deleting everything else).
3. A disconnect takes about 17 min: every minute, for up to 18 min (`DISCONNECT_WAIT_MIN`), the
   test checks and logs whether the Helm release `jellycloud` and the JellyCloud nodes
   (`jelly-node-*`) are gone. Then the delete goes on either way: the disconnect can also finish
   after the cluster is deleted.

Helm 4 removed `helm list --all`, which `install.sh` uses to find the release (the error is
hidden, so `--uninstall` says "release 'jellycloud' not found"). Until `install.sh` is fixed,
the installer pod runs `helm list --all` as `helm list --deployed --failed --pending
--uninstalling` when its Helm is version 4, and logs that it does.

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

### Connect provider
`business-actions/connect-provider.js`

The provider comes from the command: each provider in `utils/providers.js` is a Playwright
project (`oracle`), and `npm run onboarding:oracle:full` runs
`playwright test onboarding-full.spec.js --project=oracle`. A provider's entry holds its
command name (`project`), its name on the Providers page, its test secret (`test/OCI` for
Oracle) and its Credentials fields (label, which secret key holds the value, required or not,
file upload).

To add a provider, e.g. Azure:
1. add its entry in `utils/providers.js` (`project: 'azure'`, its secret, its fields);
2. add `onboarding:azure:full|create|delete` in `package.json` (copy the Oracle lines,
   `--project=azure`);
3. in `.github/workflows/e2e.yml`: the choice `onboarding:azure:full`, and the same in the
   **all** list.

1. Read the provider's test secret (`<PROVIDER>_CREDENTIALS_SECRET`, e.g.
   `ORACLE_CREDENTIALS_SECRET`, overrides it) with the AWS CLI.
   Its keys are matched to the fields by name. For Oracle: "user" → User OCID, "finger" →
   Fingerprint, "tenan" → Tenancy OCID, "compart" → Compartment OCID (none → the tenancy OCID,
   the root compartment), "pass" → Private key passphrase, "region" → Home region,
   "private" / "pem" / "key_file" → the private key file. A PEM key must be the key text (also
   accepted: `\n` written out, or base64). A missing required field fails the test with the
   secret's key names (never values).
2. Sign in as the tenant's user, click **Providers** in the left menu.
3. The provider's card says **Available**; click its **Connect your cloud**.
4. In the panel on the right, fill the Credentials fields the secret has values for. A file
   field gets a file made in memory, never written to disk.
5. **Apply** is enabled; click it. The save request to the API succeeds, no error message is
   shown, and the provider's success message appears (Oracle: "Credentials saved. Your cloud
   account is ready to go."; set as `successMessage` in `utils/providers.js`, `APPLY_SUCCESS_TEXT`
   overrides it).

### Create node pool
`business-actions/create-node-pool.js`; the values come from `utils/node-pool-settings.js`
(env overrides there).

1. Sign in as the tenant's user, click **Node Pools** in the left menu.
2. **+ Add** → **Add Node Pool**: the panel "New Node Pool Configuration" opens on the right.
3. Node Pool name `e2e-<tenant id>-<provider>` (e.g. `e2e-5546940089-oracle`).
4. Select cloud: the onboarded provider (**Oracle**).
5. Compartments: the first one.
6. Continent: **North America**. Deployment Region: **Select all** → **Confirm**.
7. Type: **CPU**. Select Instance Family (waits up to 90 s for the families to load): the first
   family's **Select VM**, then its machine with **4 vCPU**; Capacity Type becomes available.
8. Quota - min instances **0**, max instances **1**, Warm nodes **0**.
9. Capacity Type: **Spot First**.
10. **Save Node Pool** → popup "JellyCloud manages your clusters scaling" → **Create Node Pool**.
11. It worked: the save request succeeds, no error message, the popup and the panel close, and
    the message "Node Pool configuration submitted successfully!" appears (it can take 30 s or
    more: waits up to 120 s, `NODE_POOL_MESSAGE_WAIT_SEC`; text: `NODE_POOL_SUCCESS_TEXT`).

### Check node pool
`business-actions/check-node-pool.js`

**Console:** sign in, click **Node Pools**: the card of the node pool (its name) shows what was
chosen:
- the provider tag (**Oracle**);
- Region: includes the first region of the delivery order;
- Instance Family: `Machine Type - <machine>` (e.g. `VM.Standard.E5.Flex-2-24`);
- Capacity: **Spot first**; Scaling Range: **0 to 1 Nodes**;
- CPU Architecture: **AMD64** (ARM64 for an ARM family).

Every difference is listed in one failure, with a screenshot of the list.

**Kubernetes:** the JellyCloud node `jelly-node-generic-linux-amd64` (`-arm64` for an ARM family;
`NODE_POOL_K8S_NODE`) appears in the cluster within 5 min (`NODE_POOL_K8S_WAIT_MIN`), and its
annotation `node.jellycloud.io/scalable-capacity` (as in `kubectl describe node …` →
Annotations) is what the pool can scale to, which depends on the number of nodes:
- `cpu` = max instances × the machine's vCPU (e.g. 1 × 4 = `4`);
- `memory` = max instances × the machine's RAM (e.g. 1 × 24 GB = `24576Mi`), within 5%
  (`NODE_POOL_K8S_MEMORY_TOLERANCE_PCT`);
- `pods` above 0.

The expected and the actual values are logged.

### Check provider secret
`business-actions/check-provider-secret.js`

1. The secret `providers/<tenant id>/<provider>` (`PROVIDER_SECRET_NAME`) appears in Secrets
   Manager: checked every 15 s for up to 10 min (`PROVIDER_SECRET_WAIT_MIN`). Every check is
   logged ("does not exist yet", "exists" or the AWS error), and a timeout names the last one.
2. Every field entered in step 4 above is in it, with the same value: under a key of the same
   kind, or as any value if JellyCloud uses other key names. A PEM key is compared without line
   breaks and extra lines (Oracle's `OCI_API_KEY` line), the fingerprint and region without case.
   A difference names the field and the key, never the values.

### Delete provider secret
`business-actions/delete-provider-secret.js`: deletes `providers/<tenant id>/<provider>` at once,
without a recovery window; nothing to do if it doesn't exist.

## GitHub Actions

`.github/workflows/e2e.yml`:

- **Run workflow** (Actions → E2E tests) offers only the full tests, which delete everything
  they create, so a GitHub run leaves nothing behind: `tenant:full`, `inviteUser:full`,
  `clusterSetup:eks:full`, `onboarding:oracle:full`, `nodePool:oracleForEks:full` (the default),
  and **all**, which runs them all in parallel. The create and delete tests run on your machine
  (`npm run ...`).
- All tests can run at the same time: every cluster test run has its own cluster.
- **AWS quota:** eksctl creates a VPC per cluster, and a region allows 5 VPCs by default (the
  default VPC included), so about 4 test clusters can exist at once in `us-east-1`. Raise it in
  AWS Service Quotas (VPCs per Region) if needed; the EKS quota (100 clusters) is no limit.
- **Every night** (turned off for now): the `schedule` lines in the workflow are commented out.
  Remove the `#` from them to run `tenant:full` and `inviteUser:full` every night at 01:23 UTC.
  It runs only from the default branch (`main`). The cluster tests only by hand (they cost
  money).
- Repository variables: `STAGE`, `CONSOLE_URL`, `API_URL`, `AWS_REGION`, `MAIL_USER`,
  `MAIL_HOST`, `MAIL_FROM`, `INSTALLER_URL`; optional: `MAIL_TO` (mail recipients), `MAIL_SMTP_HOST`; for onboarding `ORACLE_CREDENTIALS_SECRET`,
  `PROVIDER_SECRET_NAME`, `APPLY_SUCCESS_TEXT`. Secrets: `MAIL_PASSWORD`, `SIGNUP_PASSWORD`,
  `AWS_ROLE_ARN` (for the cluster tests the role also needs EKS/EC2 rights for eksctl; for
  onboarding, Secrets Manager `GetSecretValue` on the provider's test secret (`test/OCI`) and `DescribeSecret`,
  `GetSecretValue`, `DeleteSecret` on `providers/*`).
- **Mail at the end of every run:** each test of the run sends a summary to the recipients in
  the variable `MAIL_TO` (comma-separated; without it, to `MAIL_USER`): the subject says the test and its result
  (`[E2E dev] nodePool:oracleForEks:full: passed` / `FAILED`); the mail has the run details (start,
  duration, branch, who started it, the link to the run), every step with its time and result,
  the errors, and the last 60 lines of the test's output; the whole output is attached
  (`run-summary.txt`). It is sent with SMTP (`smtp.gmail.com:465`, `MAIL_SMTP_HOST` to change)
  with `MAIL_USER` and `MAIL_PASSWORD`, by `scripts/run-summary.js` and the action
  `dawidd6/action-send-mail` (a fixed commit). The output never has passwords, tokens, codes or
  the API key; the tests that read the mailbox only look at mails from `MAIL_FROM`.
- Reports, traces and `.saved/` are kept as artifacts for 7 days. A failed test's trace and video
  show what the test typed and saw (passwords, the Install command with its API key): anyone
  who can read the repository can download them, so keep its access restricted.
