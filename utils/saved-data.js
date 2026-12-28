const fs = require('fs');
const path = require('path');
const { findTenantsWithEmail } = require('./dynamodb');

/**
 * What a "create" test created, saved for its "delete" test. Every flow has its own file, so
 * tests never use each other's data: .saved/tenant.json, .saved/invite-user.json, and for the
 * cluster flows .saved/<flow>-<variant>.json (clustersetup-eks, onboarding-oracle,
 * nodepool-oracleforeks)
 * Contents: { tenantId, email, invitedEmail? } (no passwords: they come from SIGNUP_PASSWORD).
 */
const DIR = path.join(__dirname, '..', '.saved');
const fileOf = (area) => path.join(DIR, `${area}.json`);

function saveCreated(area, data) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(fileOf(area), JSON.stringify({ ...data, savedAt: new Date().toISOString() }, null, 2));
  console.log(`Saved for delete (${path.relative(path.join(__dirname, '..'), fileOf(area))}): ${describe(data)}`);
}

function readSaved(area) {
  try {
    const saved = JSON.parse(fs.readFileSync(fileOf(area), 'utf8'));
    return saved?.tenantId && saved?.email ? saved : null;
  } catch {
    return null; // nothing saved
  }
}

/** Forgets what was saved once it has been deleted, so it isn't deleted twice. */
function clearSaved(area, tenantId) {
  const saved = readSaved(area);
  if (saved && String(saved.tenantId) === String(tenantId)) fs.rmSync(fileOf(area), { force: true });
}

/**
 * What a "delete" test should delete:
 *  1. what the last "create" of this area saved, if anything;
 *  2. otherwise TENANT_EMAIL (the user that created the tenant) and TENANT_ID; TENANT_ID may
 *     be left out: the tenant is then found in the tenants table by that email. For the
 *     invite-user area the invited user is INVITED_EMAIL, or by default the original email with
 *     "-invited" added;
 *  3. otherwise null.
 * Returns { tenantId, email, invitedEmail?, source }.
 */
async function whatToDelete(area, { invitedEmailOf } = {}) {
  const saved = readSaved(area);
  if (saved) return { ...saved, tenantId: String(saved.tenantId), source: 'saved' };

  const email = process.env.TENANT_EMAIL;
  if (!email) return null;
  let tenantId = process.env.TENANT_ID;
  if (!tenantId) {
    const rows = await findTenantsWithEmail(email);
    if (rows.length !== 1) {
      throw new Error(
        `TENANT_ID is not set and ${rows.length} tenants have email ${email}` +
          (rows.length ? ` (ids ${rows.map((r) => r.id).join(', ')}): set TENANT_ID` : '')
      );
    }
    tenantId = String(rows[0].id);
  }
  const target = { tenantId, email, source: process.env.TENANT_ID ? 'env' : 'env (id found by email)' };
  if (invitedEmailOf) target.invitedEmail = process.env.INVITED_EMAIL || invitedEmailOf(email);
  return target;
}

function describe({ tenantId, email, invitedEmail }) {
  return `tenant ${tenantId}, user ${email}${invitedEmail ? `, invited user ${invitedEmail}` : ''}`;
}

module.exports = { saveCreated, clearSaved, whatToDelete, describe };
