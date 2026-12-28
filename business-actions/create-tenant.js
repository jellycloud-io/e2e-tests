const { test, expect } = require('@playwright/test');
const { getRunId } = require('../utils/run-id');
const { config } = require('../utils/config');
const { waitForVerificationCode } = require('../utils/mail');
const { getUserByEmail } = require('../utils/cognito');
const { findTenantByCompanyName, getTenantById, tenantStatus, asText } = require('../utils/dynamodb');
const { waitForStackResult } = require('../utils/cloudformation');
const { signIn } = require('../utils/auth');
const { openPage } = require('../utils/browser');

/**
 * Generic sign-up data for a new tenant, unique per test and run (x = run id + test tag, see
 * utils/run-id.js): company and tenant "<prefix>+<x>", and the email is the test mailbox with
 * "+<x>" added, so the verification code arrives in MAIL_USER's inbox.
 */
function newTenantData() {
  const x = getRunId();
  const prefix = config.testPrefix; // TEST_PREFIX, default "e2e"
  const [mailboxName, domain] = config.mailUser.split('@');
  return {
    x,
    email: `${mailboxName}+${x}@${domain}`,
    password: config.signupPassword,
    firstName: 'E2E',
    lastName: 'Test',
    companyName: `${prefix}+${x}`,
    country: 'Israel',
    tenantName: `${prefix}+${x}`,
    tenantColor: 'Green',
  };
}

/**
 * BUSINESS ACTION "create tenant": signs up a new user + tenant through the UI (with email
 * verification), checks it in Cognito, DynamoDB and CloudFormation, then signs in with the new
 * account. Fails if the tenant's stack failed.
 * Returns { id, email, password, tenantName, companyName }.
 *
 * `created` (optional) is filled in as soon as each thing exists, so the caller can clean up
 * after a failure part-way (see business-actions/cleanup-test-data.js):
 *  - testData.account = { email, password, companyName }: the sign-up was submitted
 *  - testData.tenant  = { id, ... }: the tenant row exists in DynamoDB
 */
async function createTenant({ page, browser }, testData = {}) {
  const data = newTenantData();
  const x = data.x;

  console.log(`Run ${x} -> email ${data.email}, tenant ${data.tenantName}`);

  await openPage(page, config.signUpUrl);
  await expect(page.getByRole('button', { name: 'Create Account' })).toBeVisible();

  // Account details
  await page.locator('input[name="email"]').fill(data.email);
  await page.locator('input[name="password"]').fill(data.password);
  await page.locator('input[name="confirmPassword"]').fill(data.password);
  await page.locator('input[name="firstName"]').fill(data.firstName);
  await page.locator('input[name="lastName"]').fill(data.lastName);
  await page.locator('input[name="companyName"]').fill(data.companyName);

  // Country (autocomplete): type, then pick the exact option
  const country = page.getByRole('combobox', { name: 'Country' });
  await country.click();
  await country.fill(data.country);
  // Options are shown as "Israel (IL)"
  await page.getByRole('option', { name: new RegExp(`^${data.country}\\b`) }).click();
  await expect(country).toHaveValue(new RegExp(`^${data.country}`));

  // Tenant
  await page.locator('input[name="tenantName"]').fill(data.tenantName);

  // Tenant color (dropdown)
  await page.getByRole('combobox', { name: 'Tenant color' }).click();
  await page.getByRole('option', { name: data.tenantColor, exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Tenant color' })).toContainText(data.tenantColor);

  // Terms and Conditions
  const terms = page.locator('input[name="agreeToTerms"]');
  await terms.check();
  await expect(terms).toBeChecked();

  // Submit (remember the time, so only emails from this run are used)
  const sentAfter = new Date(Date.now() - 60_000); // 1 min margin for clock differences
  await page.getByRole('button', { name: 'Create Account' }).click();
  testData.account = { email: data.email, password: data.password, companyName: data.companyName };

  // "Verify your email" window opens
  const verifyTitle = page.getByRole('heading', { name: 'Verify your email' });
  await expect(verifyTitle).toBeVisible({ timeout: 30_000 });

  // Read the code from the test mailbox (MAIL_USER)
  const code = await waitForVerificationCode({ since: sentAfter, to: data.email });
  console.log('Verification code received (not shown)');

  // Enter the code: one box per digit ("Confirmation code digit 1" ... "6")
  for (let i = 0; i < code.length; i++) {
    await page.getByRole('textbox', { name: `Confirmation code digit ${i + 1}`, exact: true }).fill(code[i]);
  }

  const confirm = page.getByRole('button', { name: 'Confirm' });
  await expect(confirm).toBeEnabled();
  await confirm.click();

  // Success: the verify window closes and no error is shown. If it stays open, the error names
  // what the window shows (e.g. a rejected code or tenant name); the code itself is in the
  // digit boxes, not in that text.
  const closed = await verifyTitle.waitFor({ state: 'hidden', timeout: 60_000 }).then(() => true, () => false);
  if (!closed) {
    const window = page.getByRole('dialog').filter({ has: verifyTitle }).or(page.locator('main')).first();
    const shown = (await window.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 500);
    throw new Error(
      `The "Verify your email" window did not close within 60s after Confirm (tenant name "${data.tenantName}", ` +
        `${data.tenantName.length} characters). It shows: "${shown}"`
    );
  }
  await expect(page.getByRole('alert').filter({ hasText: /invalid|error|failed|expired/i })).toHaveCount(0);

  // "Set up two-factor authentication" screen: Skip for now
  await test.step('skip two-factor setup', async () => {
    const twoFactor = page.getByRole('heading', { name: 'Set up two-factor authentication' });
    await expect(twoFactor).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await expect(twoFactor).toBeHidden({ timeout: 30_000 });
  });

  // Cognito: user pool "<stage>-jellycloud-user-pool" -> Users -> the new user
  await test.step('user is verified, confirmed and enabled in Cognito', async () => {
    // Poll briefly in case Cognito is a moment behind the UI
    await expect
      .poll(() => getUserByEmail(data.email), {
        message: `Cognito user ${data.email}`,
        timeout: 30_000,
      })
      .toMatchObject({
        emailVerified: 'Yes',
        confirmationStatus: 'CONFIRMED',
        status: 'Enabled',
      });

    const user = await getUserByEmail(data.email);
    console.log(`Cognito user: ${user.username} -> ${JSON.stringify(user)}`);
  });

  // DynamoDB: <stage>-Tenants -> Explore table items -> row where companyName = our company
  const tenant = await test.step(`tenant row in ${config.tenantsTable}: type Tenant, email ${data.email}`, async () => {
    let row = null;
    await expect
      .poll(async () => (row = await findTenantByCompanyName(data.companyName)), {
        message: `${config.tenantsTable} row with companyName "${data.companyName}"`,
        timeout: 60_000,
        intervals: [2_000, 5_000],
      })
      .not.toBeNull();

    expect(row.type, 'type').toBe('Tenant');
    expect(asText(row.email), 'email').toContain(data.email);
    console.log(`${config.tenantsTable} row found: id ${row.id}`);
    return row;
  });
  const tenantId = tenant.id; // used for CloudFormation
  testData.tenant = { ...testData.account, id: tenantId };

  // CloudFormation: Stacks -> "<stage>-tenant-<id>-<tenant name>", wait until creation has finished
  const stackPrefix = config.tenantStackPrefix(tenantId);
  const stack = await test.step(`CloudFormation stack ${stackPrefix}* finished`, () =>
    waitForStackResult(stackPrefix)
  );
  console.log(`Stack ${stack.stackName}: ${stack.status}`);

  // Back to DynamoDB: the same row must show the matching status
  const expectedStatus = stack.result === 'success' ? 'Completed' : 'Failed';
  await test.step(`${config.tenantsTable} row status is "${expectedStatus}"`, async () => {
    await expect
      .poll(async () => tenantStatus(await getTenantById(tenantId)), {
        message: `Status of ${config.tenantsTable} row ${tenantId} (stack is ${stack.status})`,
        timeout: 2 * 60_000,
        intervals: [5_000],
      })
      .toBe(expectedStatus);
  });

  const message =
    stack.result === 'success'
      ? `The Tenant ${data.tenantName} was created successfully (id ${tenantId})`
      : `The creation of Tenant ${data.tenantName} failed (id ${tenantId}, stack ${stack.status})`;
  console.log(message);
  test.info().annotations.push({ type: 'Tenant result', description: message });

  // Finally: sign in with the new account, in a fresh browser session (not logged in)
  await test.step(`sign in as ${data.email}`, async () => {
    const context = await browser.newContext();
    const signInPage = await context.newPage();
    try {
      await signIn(signInPage, { email: data.email, password: data.password });
      console.log(`Signed in as ${data.email} -> ${signInPage.url()}`);
    } finally {
      await context.close();
    }
  });

  expect(stack.result, `tenant ${data.tenantName} created (stack ${stack.status})`).toBe('success');

  testData.tenant = {
    id: tenantId,
    email: data.email,
    password: data.password,
    tenantName: data.tenantName,
    companyName: data.companyName,
  };
  return testData.tenant;
}

module.exports = { createTenant };
