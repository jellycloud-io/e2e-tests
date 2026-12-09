const fs = require('fs');
const path = require('path');

// A successful create saves the tenant's id and email here; delete reads them.
const FILE = path.join(__dirname, '..', '.last-tenant.json');

/** Saves the id and email of a successfully created tenant. */
function saveLastTenant({ id, email }) {
  fs.writeFileSync(FILE, JSON.stringify({ id, email, savedAt: new Date().toISOString() }, null, 2));
}

/** The saved tenant, or null if none is saved (or it lacks id/email). */
function readSavedTenant() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return saved?.id && saved?.email ? saved : null;
  } catch {
    return null; // nothing saved
  }
}

/** Forgets the saved tenant once it has been deleted, so it isn't deleted twice. */
function clearSavedTenant(id) {
  const saved = readSavedTenant();
  if (!id || String(saved?.id) === String(id)) fs.rmSync(FILE, { force: true });
}

/**
 * Which tenant to delete:
 *  1. the id and email saved by the last successful create, if both exist;
 *  2. otherwise $env:TENANT_ID and $env:TENANT_EMAIL, if both are set;
 *  3. otherwise null.
 * Returns { id, email, source }.
 */
function loadTenantToDelete() {
  const saved = readSavedTenant();
  if (saved) return { id: String(saved.id), email: saved.email, source: 'saved' };
  if (process.env.TENANT_ID && process.env.TENANT_EMAIL) {
    return { id: process.env.TENANT_ID, email: process.env.TENANT_EMAIL, source: 'env' };
  }
  return null;
}

module.exports = { saveLastTenant, clearSavedTenant, loadTenantToDelete };
