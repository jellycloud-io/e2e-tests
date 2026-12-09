const { test, expect } = require('@playwright/test');
const { signIn, tokenClaims } = require('../utils/auth');
const { config } = require('../utils/config');
const { getTenantById, tenantStatus, listTablesEndingWith } = require('../utils/dynamodb');
const { findStack, waitForStackDeleted } = require('../utils/cloudformation');
const { clearSavedTenant } = require('../utils/last-tenant');

/**
 * Deletes a tenant with HTTP DELETE /tenants/<id> (signed in as its user, in a fresh
 * browser session), then checks the stack reaches DELETE_COMPLETE and no
 * DynamoDB tables ending with "-<id>" are left.
 * tenant: { id, email, password }
 */
async function deleteTenant({ browser }, tenant) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const url = `${config.apiUrl}/tenants/${tenant.id}`;
    console.log(`Deleting tenant id ${tenant.id} for ${tenant.email}`);

    // Sign in as the tenant's user and take the application token (POST /auth/token response)
    const token = await test.step(`sign in as ${tenant.email}`, () =>
      signIn(page, { email: tenant.email, password: tenant.password })
    );

    // The token must belong to the tenant we are deleting
    const claims = tokenClaims(token);
    expect(claims.email, 'token email').toBe(tenant.email);
    expect(String(claims.tenant), 'token tenant').toBe(String(tenant.id));

    // Remember the tenant's stack before deleting (a deleted stack is only found by its id)
    const stackPrefix = config.tenantStackPrefix(tenant.id);
    const stackBefore = await findStack(stackPrefix);
    console.log(`Stack before delete: ${stackBefore ? `${stackBefore.StackName} ${stackBefore.StackStatus}` : 'not found'}`);

    // HTTP DELETE <API_URL>/tenants/<id> with the application token
    const response = await test.step(`DELETE ${url}`, () =>
      page.request.delete(url, {
        // Same headers the web app sends to the API
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: config.consoleUrl,
          Referer: `${config.consoleUrl}/`,
          Accept: 'application/json, text/plain, */*',
        },
      })
    );

    const body = await response.text();
    console.log(`DELETE ${url} -> ${response.status()} ${body.slice(0, 300)}`);
    expect(response.ok(), `DELETE returned ${response.status()}: ${body.slice(0, 300)}`).toBeTruthy();

    // CloudFormation: Stacks -> "dev-tenant-<id>-*" must reach DELETE_COMPLETE
    const finalStatus = await test.step(`CloudFormation stack ${stackPrefix}* is DELETE_COMPLETE`, () =>
      waitForStackDeleted({ stackId: stackBefore?.StackId, prefix: stackPrefix })
    );
    expect(finalStatus).toBe('DELETE_COMPLETE');
    console.log(`Stack ${stackBefore?.StackName ?? stackPrefix + '*'}: ${finalStatus}`);

    // DynamoDB -> Tables: no table may be left that ends with "-<tenant id>"
    const suffix = `-${tenant.id}`;
    await test.step(`no DynamoDB tables ending with "${suffix}"`, async () => {
      await expect
        .poll(() => listTablesEndingWith(suffix), {
          message: `DynamoDB tables ending with "${suffix}" still exist`,
          timeout: 2 * 60_000, // tables can take a moment to disappear
          intervals: [10_000],
        })
        .toEqual([]);
    });
    console.log(`No DynamoDB tables ending with "${suffix}" left`);

    // DynamoDB -> <stage>-Tenants: the tenant's row must be removed
    await test.step(`${config.tenantsTable} row ${tenant.id} is removed`, async () => {
      await expect
        .poll(
          async () => {
            const row = await getTenantById(tenant.id);
            return row ? `still there (status ${tenantStatus(row)})` : 'removed';
          },
          {
            message: `${config.tenantsTable} row ${tenant.id} after delete`,
            timeout: 2 * 60_000, // the row can take a moment to disappear
            intervals: [10_000],
          }
        )
        .toBe('removed');
    });
    console.log(`After delete: ${config.tenantsTable} row removed`);

    // Deleted: forget the saved values, so the next delete doesn't try this tenant again
    clearSavedTenant(tenant.id);

    const message = `The Tenant ${tenant.id} was deleted successfully`;
    console.log(message);
    test.info().annotations.push({ type: 'Tenant result', description: message });
  } finally {
    await context.close();
  }
}

module.exports = { deleteTenant };
