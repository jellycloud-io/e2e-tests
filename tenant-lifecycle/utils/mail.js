const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

const FROM = 'do-not-reply@jellycloud.io';
const SUBJECT = 'Your verification code';

/**
 * Polls the e2e@jellycloud.io inbox (IMAP) until a JellyCloud verification mail
 * arrives after `since`, then returns the code from "Your confirmation code is 123456".
 * Only mails received after `since` are used; the newest matching mail wins.
 * Each poll opens a fresh connection, so a dropped connection (ECONNRESET) is retried.
 *
 * Env vars:
 *   MAIL_USER      mailbox login            (default: e2e@jellycloud.io)
 *   MAIL_PASSWORD  mailbox App password     (required, keep it in a secret)
 *   MAIL_HOST      IMAP server              (default: imap.gmail.com)
 *   MAIL_PORT      IMAP port, SSL           (default: 993)
 */
async function waitForVerificationCode({ since, timeoutMs = 120_000, pollMs = 5_000 }) {
  const user = process.env.MAIL_USER || 'e2e@jellycloud.io';
  const pass = process.env.MAIL_PASSWORD;
  if (!pass) {
    throw new Error('Set MAIL_PASSWORD to read the verification email from ' + user);
  }

  const deadline = Date.now() + timeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    try {
      const code = await findCode({ user, pass, since });
      if (code) return code;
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
    `No verification email from ${FROM} in ${user} within ${timeoutMs / 1000}s` +
      (lastError ? `; last IMAP error: ${lastError.code || lastError.message}` : '')
  );
}

async function findCode({ user, pass, since }) {
  const client = new ImapFlow({
    host: process.env.MAIL_HOST || 'imap.gmail.com',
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
      const uids =
        (await client.search({ from: FROM, subject: SUBJECT, since }, { uid: true })) || [];

      // Newest first
      for (const uid of [...uids].reverse()) {
        const msg = await client.fetchOne(String(uid), { source: true, internalDate: true }, { uid: true });
        if (!msg || new Date(msg.internalDate) < since) continue;

        const parsed = await simpleParser(msg.source);
        const body = parsed.text || String(parsed.html || '');
        const match =
          body.match(/confirmation code is\s*(\d{4,8})/i) || body.match(/\b(\d{6})\b/);
        if (match) return match[1];
      }
      return null;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

module.exports = { waitForVerificationCode };
