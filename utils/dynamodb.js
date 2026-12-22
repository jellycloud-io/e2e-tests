const { DynamoDBClient, ListTablesCommand } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { lazyClient } = require('./aws');
const { config } = require('./config');

/**
 * Reads tenant rows from the "<STAGE>-Tenants" table, e.g. dev-Tenants (like "Explore table items").
 * The table name can be overridden with TENANTS_TABLE.
 *
 * IAM permissions needed: dynamodb:Scan, dynamodb:GetItem on the table, dynamodb:ListTables
 */
const ddb = lazyClient((cfg) => new DynamoDBClient(cfg));
const db = lazyClient(() => DynamoDBDocumentClient.from(ddb()));

/** Finds the row whose companyName equals `companyName` (null if not there yet). */
async function findTenantByCompanyName(companyName) {
  let ExclusiveStartKey;
  do {
    const res = await db().send(
      new ScanCommand({
        TableName: config.tenantsTable,
        FilterExpression: '#c = :c',
        ExpressionAttributeNames: { '#c': 'companyName' },
        ExpressionAttributeValues: { ':c': companyName },
        ExclusiveStartKey,
      })
    );
    if (res.Items && res.Items.length) return res.Items[0];
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return null;
}

/** Rows of the tenants table whose "email" contains `email` (normally none or one). */
async function findTenantsWithEmail(email) {
  const rows = [];
  let ExclusiveStartKey;
  do {
    const res = await db().send(
      new ScanCommand({
        TableName: config.tenantsTable,
        FilterExpression: 'contains(#e, :e)',
        ExpressionAttributeNames: { '#e': 'email' },
        ExpressionAttributeValues: { ':e': email },
        ExclusiveStartKey,
      })
    );
    rows.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return rows;
}

/** Reads one row by its id (partition key). */
async function getTenantById(id) {
  const res = await db().send(new GetCommand({ TableName: config.tenantsTable, Key: { id } }));
  return res.Item || null;
}

/** The "Status" column, whichever spelling the table uses. */
function tenantStatus(item) {
  return item && (item.status ?? item.Status);
}

/** Names of all tables ending with `suffix`, e.g. "-1081350471" (like searching in DynamoDB -> Tables). */
async function listTablesEndingWith(suffix) {
  const names = [];
  let ExclusiveStartTableName;
  do {
    const res = await ddb().send(new ListTablesCommand({ ExclusiveStartTableName, Limit: 100 }));
    names.push(...(res.TableNames || []).filter((n) => n.endsWith(suffix)));
    ExclusiveStartTableName = res.LastEvaluatedTableName;
  } while (ExclusiveStartTableName);
  return names;
}

/** The email column as text, whether it's a string, a list or a set. */
function asText(value) {
  if (value instanceof Set) return [...value].join(', ');
  if (Array.isArray(value)) return value.join(', ');
  return String(value ?? '');
}

module.exports = { asText, findTenantsWithEmail, findTenantByCompanyName, getTenantById, tenantStatus, listTablesEndingWith };
