const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

const { config } = require('./config');

const CODE_SUBJECT = 'Your verification code';

/**
 * Reads the MAIL_USER inbox (IMAP) until a mail received after `since` gives a result.
 *  - search: IMAP search criteria (narrows the mails fetched)
 *  - pick(parsedMail): returns the wanted value, or null to keep looking
 * Newest mail first. Each poll opens a fresh connection, so a dropped connection
 * (ECONNRESET) is retried.
 *
 * Settings (utils/config.js): MAIL_USER, MAIL_PASSWORD (secret), MAIL_HOST, MAIL_FROM;
 * MAIL_PORT (SSL) is optional, default 993.
 */
async function waitForMail({ since, search, pick, what, timeoutMs = 120_000, pollMs = 5_000 }) {
  const user = config.mailUser;
  const pass = config.mailPassword;
  const deadline = Date.now() + timeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    try {
      const found = await findInMailbox({ user, pass, since, search, pick });
      if (found) return found;
    } catch (err) {
      lastError = err;
      // Wrong password is not worth retrying
      if (err.authenticationFailed) {
        throw new Error(`IMAP login failed for ${user}: check MAIL_PASSWORD (App password)`);
      }
      console.warn(`IMAP attempt failed (${err.code || err.message}), retrying...`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }

  throw new Error(
    `No ${what} in ${user} within ${timeoutMs / 1000}s` +
      (lastError ? `; last IMAP error: ${lastError.code || lastError.message}` : '')
  );
}

async function findInMailbox({ user, pass, since, search, pick }) {
  const client = new ImapFlow({
    host: config.mailHost,
    port: Number(process.env.MAIL_PORT || 993),
    secure: true,
    auth: { user, pass },
    logger: false,
    connectionTimeout: 20_000,
  });
  // Without a listener a socket error would crash the test process
  client.on('error', () => {});

  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      // IMAP "since" is day-level only; exact time is checked below.
      const uids = (await client.search({ ...search, since }, { uid: true })) || [];
      for (const uid of [...uids].reverse()) {
        const msg = await client.fetchOne(String(uid), { source: true, internalDate: true }, { uid: true });
        if (!msg || new Date(msg.internalDate) < since) continue;
        const found = pick(await simpleParser(msg.source));
        if (found) return found;
      }
      return null;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

/**
 * The code from "Your confirmation code is 123456", sent by MAIL_FROM to `to` after `since`.
 * Only the mail sent to this user counts, so two runs at the same time (e.g. a laptop run and a
 * GitHub run sharing the mailbox) never take each other's code.
 */
function waitForVerificationCode({ since, to, timeoutMs }) {
  if (!to) throw new Error('waitForVerificationCode: the recipient (to) is required');
  return waitForMail({
    since,
    timeoutMs,
    what: `verification email from ${config.mailFrom} to ${to}`,
    search: { from: config.mailFrom, subject: CODE_SUBJECT, to },
    pick: (mail) => {
      if (!sentTo(mail, to)) return null;
      const body = mail.text || String(mail.html || '');
      const match = body.match(/confirmation code is\s*(\d{4,8})/i) || body.match(/\b(\d{6})\b/);
      return match ? match[1] : null;
    },
  });
}

/** True if the parsed mail was sent to `to`. */
function sentTo(mail, to) {
  return (mail.to?.text || '').toLowerCase().includes(to.toLowerCase());
}

/** Plain text of a mail: its text part, or its HTML with the tags removed. */
function plainText(mail) {
  if (mail.text) return mail.text;
  return String(mail.html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * The invitation email sent to `to` after `since` ("Welcome to JellyCloud - Complete Your
 * Registration"): returns { link, tempPassword } - the "Registration Link" (falls back to the
 * sign-in page, which is where it leads) and the "Temporary Password". Never logged.
 */
function waitForInvitation({ since, to, timeoutMs }) {
  return waitForMail({
    since,
    timeoutMs,
    what: `invitation email to ${to}`,
    search: { to },
    pick: (mail) => {
      if (!sentTo(mail, to)) return null;
      if ((mail.subject || '').includes(CODE_SUBJECT)) return null;

      const tempPassword = plainText(mail).match(/Temporary Password:\s*(\S+)/i)?.[1];
      if (!tempPassword) return null;

      const links = [...`${mail.html || ''} ${mail.text || ''}`.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)].map((m) =>
        m[0].replace(/&amp;/g, '&')
      );
      const link =
        links.find((l) => l.startsWith(config.consoleUrl)) ||
        links.find((l) => /invit|regist|sign-?(in|up)|accept|join/i.test(l)) ||
        config.signInUrl;
      return { link, tempPassword };
    },
  });
}

module.exports = { waitForVerificationCode, waitForInvitation };
