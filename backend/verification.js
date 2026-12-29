// Transactional email verification. Codes are keyed hashes, never returned or logged.
const { createHmac, randomBytes, randomInt, timingSafeEqual } = require('node:crypto');
const TTL = 10 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const validEmail = value => typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const requested = () => process.env.GOGIG_EMAIL_VERIFICATION === '1';
function available() {
  return requested() && Boolean(process.env.RESEND_API_KEY?.trim()) &&
    Boolean(process.env.GOGIG_EMAIL_FROM?.trim()) && (process.env.GOGIG_VERIFICATION_SECRET || '').length >= 32 &&
    validEmail(process.env.GOGIG_PRIVACY_EMAIL) && validEmail(process.env.GOGIG_SUPPORT_EMAIL);
}
function digest(value) {
  return createHmac('sha256', process.env.GOGIG_VERIFICATION_SECRET).update(value).digest('hex');
}
function clean(db, now) {
  db.pendingRegistrations = db.pendingRegistrations.filter(p => p.expiresAt > now);
  db.verificationSends = db.verificationSends.filter(s => s.at > now - DAY);
}
function issue(db, user, address, now = Date.now()) {
  clean(db, now);
  const recipient = digest('email:' + user.email);
  const client = digest('client:' + String(address || 'unknown'));
  const recent = db.verificationSends.filter(s => s.at > now - HOUR);
  const own = recent.filter(s => s.recipient === recipient);
  if (own.some(s => s.at > now - 60_000) || own.length >= 4 || recent.filter(s => s.client === client).length >= 8 ||
      recent.length >= 20 || db.verificationSends.length >= 80) return { error: 'Too many verification requests. Please try again later.' };
  if (db.pendingRegistrations.length >= 100 && !db.pendingRegistrations.some(p => p.user.email === user.email))
    return { error: 'Registration is busy. Please try again later.' };
  const id = randomBytes(32).toString('hex');
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  db.pendingRegistrations = db.pendingRegistrations.filter(p => p.user.email !== user.email);
  db.pendingRegistrations.push({id, user, hash: digest('code:' + id + ':' + code), expiresAt: now + TTL, attempts: 0});
  db.verificationSends.push({recipient, client, at: now});
  return {id, code, expiresInSeconds: TTL / 1000};
}
function verify(db, id, code, now = Date.now()) {
  clean(db, now);
  const record = db.pendingRegistrations.find(p => p.id === id);
  if (!record || record.attempts >= 5) return {error: 'Code expired or invalid. Request a new code.'};
  if (typeof code !== 'string' || !/^\d{6}$/.test(code) ||
      !timingSafeEqual(Buffer.from(record.hash, 'hex'), Buffer.from(digest('code:' + id + ':' + code), 'hex'))) {
    record.attempts++;
    if (record.attempts >= 5) db.pendingRegistrations = db.pendingRegistrations.filter(p => p !== record);
    return {error: 'Code expired or invalid. Check the code or request a new one.'};
  }
  db.pendingRegistrations = db.pendingRegistrations.filter(p => p !== record);
  return {user: record.user};
}
async function send(email, {id, code}) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'gogig-verify-' + id},
    body: JSON.stringify({from: process.env.GOGIG_EMAIL_FROM, to: [email], subject: 'Verify your GoGig email',
      text: `Your GoGig verification code is ${code}. It expires in 10 minutes. If you did not request this, you can ignore this email. Never share this code.`}),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Email delivery unavailable');
}
// Vercel supplies x-forwarded-for; self-hosted installs use the transport peer.
// Global and per-email limits also apply if an IP value is unavailable.
function clientAddress(req) {
  return process.env.VERCEL ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 128) : req.socket.remoteAddress;
}
module.exports = { requested, available, issue, verify, send, clean, clientAddress };
