const fs = require('fs');
const path = require('path');

// "create" saves what it created here (also when it failed, if the tenant exists); "delete" reads it.
const FILE = path.join(__dirname, '..', '.last-invite.json');

/** Saves the tenant id, the original user's email and the invited user's email. */
function saveLastInvite({ tenantId, email, invitedEmail }) {
  fs.writeFileSync(
    FILE,
    JSON.stringify({ tenantId, email, invitedEmail, savedAt: new Date().toISOString() }, null, 2)
  );
}

/** The saved invite run, or null if none is saved (or it is incomplete). */
function readSavedInvite() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return saved?.tenantId && saved?.email && saved?.invitedEmail ? saved : null;
  } catch {
    return null; // nothing saved
  }
}

/** Forgets the saved run once it has been deleted, so it isn't deleted twice. */
function clearSavedInvite(tenantId) {
  const saved = readSavedInvite();
  if (saved && String(saved.tenantId) === String(tenantId)) fs.rmSync(FILE, { force: true });
}

/**
 * What to delete:
 *  1. what the last create saved, if it exists;
 *  2. otherwise $env:TENANT_ID and $env:TENANT_EMAIL (the original user), if both are set;
 *     the invited user is $env:INVITED_EMAIL, or by default the original email with
 *     "-invited" added (e2e+<x>@... -> e2e+<x>-invited@...), as the test creates it;
 *  3. otherwise null.
 * Returns { tenantId, email, invitedEmail, source }.
 */
function loadInviteToDelete({ inviteeEmailOf }) {
  const saved = readSavedInvite();
  if (saved) {
    return { tenantId: String(saved.tenantId), email: saved.email, invitedEmail: saved.invitedEmail, source: 'saved' };
  }
  if (process.env.TENANT_ID && process.env.TENANT_EMAIL) {
    return {
      tenantId: process.env.TENANT_ID,
      email: process.env.TENANT_EMAIL,
      invitedEmail: process.env.INVITED_EMAIL || inviteeEmailOf(process.env.TENANT_EMAIL),
      source: 'env',
    };
  }
  return null;
}

module.exports = { saveLastInvite, clearSavedInvite, loadInviteToDelete };
