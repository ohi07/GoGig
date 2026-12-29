const verification = require('./verification');
// Only public, operator-supplied configuration is exposed. Never put secrets here.
const POLICY_VERSION = 'draft-2026-12-29-2';
const text = key => (process.env[key] || '').trim();
const email = key => {
  const value = text(key);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : '';
};
function sitePolicy() {
  const entityName = text('GOGIG_LEGAL_ENTITY_NAME');
  const jurisdiction = text('GOGIG_LEGAL_JURISDICTION');
  const address = text('GOGIG_LEGAL_ADDRESS');
  const supportEmail = email('GOGIG_SUPPORT_EMAIL');
  const privacyEmail = email('GOGIG_PRIVACY_EMAIL');
  // Approval is not asserted merely because environment variables are filled.
  return {
    version: POLICY_VERSION, status: 'draft', entityName, jurisdiction, address,
    registrationNumber: text('GOGIG_REGISTRATION_NUMBER'),
    storageMode: process.env.DATABASE_URL ? 'postgresql' : 'local-json',
    supportEmail, privacyEmail, paymentMode: process.env.PAYMENT_MODE || 'demo',
    requireAcknowledgment: process.env.GOGIG_REQUIRE_POLICY_ACK === '1',
    emailVerificationRequested: verification.requested(), emailVerificationAvailable: verification.available(),
  };
}
function validateAcknowledgment(body) {
  const ack = body.policyAcknowledgment;
  if (ack === undefined && !sitePolicy().requireAcknowledgment) return { value: null };
  if (!ack || ack.version !== POLICY_VERSION || ack.terms !== true || ack.privacyNotice !== true) {
    return { error: 'Review and acknowledge the current terms and privacy notice separately.' };
  }
  return { value: { version: POLICY_VERSION, terms: true, privacyNotice: true, acknowledgedAt: new Date().toISOString(), status: 'draft' } };
}
module.exports = { sitePolicy, validateAcknowledgment, POLICY_VERSION };
