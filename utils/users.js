const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { lazyClient } = require('./aws');
const { config } = require('./config');

/**
 * Reads the "<STAGE>-Users" table, e.g. dev-Users (like "Explore table items").
 * Key: email. "tenants" is a map with one entry per tenant the user belongs to,
 * keyed by tenant id. The table name can be overridden with USERS_TABLE.
 * IAM permissions needed: dynamodb:GetItem, dynamodb:Scan on the table
 */
const db = lazyClient((cfg) => DynamoDBDocumentClient.from(new DynamoDBClient(cfg)));

/** The user's row, or null. */
async function getUserRow(email) {
  const res = await db().send(new GetCommand({ TableName: config.usersTable, Key: { email } }));
  return res.Item || null;
}

/** Tenant ids the user row is connected to. */
function tenantIdsOf(row) {
  return Object.keys(row?.tenants || {});
}

/** Emails of all users connected to the tenant (sorted). */
async function emailsOfTenantUsers(tenantId) {
  const emails = [];
  let ExclusiveStartKey;
  do {
    const res = await db().send(
      new ScanCommand({
        TableName: config.usersTable,
        FilterExpression: 'attribute_exists(#tenants.#tid)',
        ExpressionAttributeNames: { '#tenants': 'tenants', '#tid': String(tenantId) },
        ProjectionExpression: 'email',
        ExclusiveStartKey,
      })
    );
    emails.push(...(res.Items || []).map((r) => r.email));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return emails.sort();
}

module.exports = { getUserRow, tenantIdsOf, emailsOfTenantUsers };
