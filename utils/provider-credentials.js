/**
 * Provider credentials (see utils/providers.js): read from a secret's value, and compared with
 * what JellyCloud stored. Values are never printed: messages name only fields and secret keys.
 */

/** Key/value pairs of a secret: JSON (nested objects flattened to "a.b"), or "key=value" lines. */
function keyValues(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  const pairs = {};
  if (data && typeof data === 'object') {
    const walk = (obj, prefix) => {
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v === 'object') walk(v, `${prefix}${k}.`);
        else if (v !== null && v !== undefined) pairs[`${prefix}${k}`] = String(v);
      }
    };
    walk(data, '');
    return pairs;
  }
  // Config file style: [DEFAULT] / user=... / fingerprint=...
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([^#=\[\s][^=]*?)\s*=\s*(.*)$/);
    if (m) pairs[m[1]] = m[2].trim();
  }
  return pairs;
}

/** The field a secret key belongs to (null if none); the last part of a nested key counts. */
function fieldOfKey(provider, key) {
  const last = key.split('.').pop();
  const order = provider.keyOrder || provider.fields.map((f) => f.id);
  const id = order.find((fid) => provider.fields.find((f) => f.id === fid).key.test(last));
  return id ? provider.fields.find((f) => f.id === id) : null;
}

/** A PEM key as text: "\n" written as two characters, CRLF, or base64 of the whole PEM are accepted. */
function pemText(value) {
  let v = String(value).replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  if (!v.includes('-----BEGIN')) {
    const decoded = Buffer.from(v, 'base64').toString('utf8');
    if (decoded.includes('-----BEGIN')) v = decoded.replace(/\r\n/g, '\n').trim();
  }
  return v.includes('-----BEGIN') ? `${v}\n` : null;
}

/** Only the "-----BEGIN ... END-----" block counts (an Oracle key file has an "OCI_API_KEY" line after it). */
function pemBlock(value) {
  const text = pemText(value) || String(value);
  const m = text.match(/-----BEGIN[^-]*-----[\s\S]*?-----END[^-]*-----/);
  return (m ? m[0] : text).replace(/\s+/g, '');
}

function normalized(field, value) {
  if (field.pem) return pemBlock(value);
  const v = String(value).trim();
  return field.caseless ? v.toLowerCase() : v;
}

/**
 * The credentials in the provider's test secret: { <field id>: value }. Fails, naming the
 * secret's keys (never values), if a required field has no value.
 */
function parseCredentials(provider, text, secretName) {
  const pairs = keyValues(text);
  const creds = {};
  const usedKeys = {};
  for (const [key, value] of Object.entries(pairs)) {
    const field = fieldOfKey(provider, key);
    if (!field || creds[field.id] !== undefined || value === '') continue;
    creds[field.id] = value.trim();
    usedKeys[field.id] = key;
  }
  for (const field of provider.fields) {
    if (!creds[field.id] && field.fallback && creds[field.fallback]) {
      creds[field.id] = creds[field.fallback];
      const fallbackLabel = provider.fields.find((f) => f.id === field.fallback).label;
      console.log(`Secret ${secretName} has no ${field.label}: using the ${fallbackLabel}`);
    }
  }
  const missing = provider.fields.filter((f) => f.required && !creds[f.id]);
  if (missing.length) {
    throw new Error(
      `Secret ${secretName}: no value for ${missing.map((f) => f.label).join(', ')}. ` +
        `Keys in the secret: ${Object.keys(pairs).join(', ') || '(none)'}. Map them in utils/providers.js.`
    );
  }
  for (const field of provider.fields.filter((f) => f.pem && creds[f.id])) {
    const pem = pemText(creds[field.id]);
    if (!pem) {
      throw new Error(
        `Secret ${secretName}: key "${usedKeys[field.id]}" is not a PEM key ` +
          '(no "-----BEGIN ... KEY-----"); it must hold the key itself, not a file path'
      );
    }
    creds[field.id] = pem;
  }
  console.log(
    `${provider.name} credentials from ${secretName} (values not shown): ` +
      Object.entries(usedKeys)
        .map(([id, key]) => `${provider.fields.find((f) => f.id === id).label} <- ${key}`)
        .join(', ')
  );
  return creds;
}

/**
 * Compares what was entered with the secret JellyCloud stored. Each entered field must be in it:
 * under a key of the same kind (e.g. "tenancy", "tenancy_ocid") or, if JellyCloud uses other key
 * names, as any value. Returns the problems (field and key names only, never values).
 */
function compareWithStored(provider, entered, storedText, secretName) {
  const pairs = keyValues(storedText);
  const problems = [];
  for (const field of provider.fields) {
    if (!entered[field.id]) continue;
    const want = normalized(field, entered[field.id]);
    const sameKind = Object.entries(pairs).filter(([k]) => fieldOfKey(provider, k)?.id === field.id);
    if (sameKind.some(([, v]) => normalized(field, v) === want)) continue;
    if (Object.values(pairs).some((v) => normalized(field, v) === want)) continue;
    problems.push(
      sameKind.length
        ? `${field.label}: ${sameKind.map(([k]) => k).join(', ')} in ${secretName} differs from what was entered`
        : `${field.label}: not found in ${secretName}`
    );
  }
  if (problems.length) problems.push(`Keys in ${secretName}: ${Object.keys(pairs).join(', ') || '(none)'}`);
  return problems;
}

module.exports = { parseCredentials, compareWithStored };
