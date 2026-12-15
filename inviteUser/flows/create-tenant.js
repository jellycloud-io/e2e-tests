const { test, expect } = require('@playwright/test');
const { getRunId } = require('../utils/run-id');
const { config } = require('../utils/config');
const { waitForVerificationCode } = require('../utils/mail');
const { getUserByEmail } = require('../utils/cognito');
const { findTenantByCompanyName, getTenantById, tenantStatus } = require('../utils/dynamodb');
const { waitForStackResult } = require('../utils/cloudformation');
const { signIn } = require('../utils/auth');

/**
 * Generic sign-up data for a new tenant, unique per run (x = run id, see utils/run-id.js):
 * company and tenant "<prefix>+<x>", e.g. e2e+20261209143005, and the email is the
 * test mailbox with "+<x>" added, e.g. e2e+20261209143005@jellycloud.io, so the
 * verification code arrives in MAIL_USER's inbox.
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
 * Creates a tenant through the sign-up UI and checks it in Cognito, DynamoDB and
 * CloudFormation, then signs in with the new account.
 * Returns { id, email, password, tenantName, companyName, created } (created: stack succeeded).
 * Optional callbacks, so a failure part-way can still be cleaned up:
 *  - onAccount({ email, password, companyName }): the sign-up was submitted (the user may exist)
 *  - onTenantId(id): the tenant row was found in DynamoDB (the tenant exists)
 */
async function createTenant({ page, browser }, { onAccount = () => {}, onTenantId = () => {} } = {}) {
  const data = newTenantData();
  const x = data.x;

  console.log(`Run ${x} -> email ${data.email}, tenant ${data.tenantName}`);

  await page.goto(config.signUpUrl);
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
  onAccount({ email: data.email, password: data.password, companyName: data.companyName });

  // "Verify your email" window opens
  const verifyTitle = page.getByRole('heading', { name: 'Verify your email' });
  await expect(verifyTitle).toBeVisible({ timeout: 30_000 });

  // Read the code from the test mailbox (MAIL_USER)
  const code = await waitForVerificationCode({ since: sentAfter });
  console.log(`Verification code: ${code}`);

  // Enter the code: one box per digit ("Confirmation code digit 1" ... "6")
  for (let i = 0; i < code.length; i++) {
    await page.getByRole('textbox', { name: `Confirmation code digit ${i + 1}`, exact: true }).fill(code[i]);
  }

  const confirm = page.getByRole('button', { name: 'Confirm' });
  await expect(confirm).toBeEnabled();
  await confirm.click();

  // Success: the verify window closes and no error is shown
  await expect(verifyTitle).toBeHidden({ timeout: 30_000 });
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
  onTenantId(tenantId);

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

  if (stack.result !== 'success') console.log('Tenant creation failed');

  return {
    id: tenantId,
    email: data.email,
    password: data.password,
    tenantName: data.tenantName,
    companyName: data.companyName,
    created: stack.result === 'success',
  };
}

/** The email column as text, whether it's a string, a list or a set. */
function asText(value) {
  if (value instanceof Set) return [...value].join(', ');
  if (Array.isArray(value)) return value.join(', ');
  return String(value ?? '');
}

module.exports = { createTenant };
