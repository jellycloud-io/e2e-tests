const { DynamoDBClient, ListTablesCommand } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { awsConfig } = require('./aws');

/**
 * Reads tenant rows from the "dev-Tenants" table (like "Explore table items").
 *
 * Env vars:
 *   TENANTS_TABLE   table name   (default: dev-Tenants)
 *
 * IAM permissions needed: dynamodb:Scan, dynamodb:GetItem on the table, dynamodb:ListTables
 */
const TABLE = process.env.TENANTS_TABLE || 'dev-Tenants';
const ddb = new DynamoDBClient(awsConfig);
const db = DynamoDBDocumentClient.from(ddb);

/** Finds the row whose companyName equals `companyName` (null if not there yet). */
async function findTenantByCompanyName(companyName) {
  let ExclusiveStartKey;
  do {
    const res = await db.send(
      new ScanCommand({
        TableName: TABLE,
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

/** Reads one row by its id (partition key). */
async function getTenantById(id) {
  const res = await db.send(new GetCommand({ TableName: TABLE, Key: { id } }));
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
    const res = await ddb.send(new ListTablesCommand({ ExclusiveStartTableName, Limit: 100 }));
    names.push(...(res.TableNames || []).filter((n) => n.endsWith(suffix)));
    ExclusiveStartTableName = res.LastEvaluatedTableName;
  } while (ExclusiveStartTableName);
  return names;
}

module.exports = { TABLE, findTenantByCompanyName, getTenantById, tenantStatus, listTablesEndingWith };
