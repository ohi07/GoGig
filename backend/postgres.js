// Native PostgreSQL, including Neon pooled connection URLs. No implicit local
// fallback after DATABASE_URL is configured; a database failure fails closed.
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { createHash } = require('node:crypto');
const enabled = Boolean(process.env.DATABASE_URL);
let pool;
function getPool() {
  if (!enabled) throw new Error('DATABASE_URL is required');
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000,
      allowExitOnIdle: true,
    });
    pool.on('error', error => console.error('PostgreSQL pool error', error.code || error.name));
  }
  return pool;
}
async function migrate(client = getPool()) {
  const statements = await fs.readFile(path.join(__dirname, 'schema.sql'), 'utf8');
  await client.query(statements);
}
async function openSnapshot(client, lock = false) {
  const { rows } = await client.query('SELECT data, revision FROM gogig_state WHERE id=1' + (lock ? ' FOR UPDATE' : ''));
  if (!rows[0]) throw new Error('GoGig schema is not initialized; run npm run db:migrate');
  return rows[0];
}
async function persist(client, data) {
  const json = JSON.stringify(data);
  // Compatibility bridge deliberately bounded to avoid oversized state and
  // surprise free-tier consumption. Normalize/query individual tables next.
  if (Buffer.byteLength(json) > 8 * 1024 * 1024) throw new Error('GoGig state exceeds compatibility storage limit');
  await client.query('UPDATE gogig_state SET data=$1::jsonb, revision=revision+1 WHERE id=1', [json]);
}
async function insertUploads(client, files) {
  const { rows } = await client.query('SELECT COALESCE(SUM(octet_length(content)), 0)::bigint AS bytes FROM gogig_uploads');
  if (files.some(f => f.content.length > 4 * 1024 * 1024)) throw new Error('Converted image exceeds served-image limit');
  const total = files.reduce((sum, f) => sum + f.content.length, 0);
  // Conservative limit across all variants. Caller holds the state row lock.
  if (Number(rows[0].bytes) + total > 100 * 1024 * 1024) throw new Error('GoGig image quota reached');
  for (const f of files) await client.query('INSERT INTO gogig_uploads(name, content) VALUES ($1, $2)', [f.name, f.content]);
}
async function eventRevision(authorization) {
  const token = typeof authorization === 'string' && /^Bearer ([a-f0-9]{64})$/.exec(authorization)?.[1];
  if (!token) return null;
  const hash = createHash('sha256').update(token).digest('hex');
  // Authorize at the database before disclosing even the revision; no full
  // snapshot or private records are transferred to the function for polling.
  const { rows } = await getPool().query(`
    SELECT s.revision FROM gogig_state s
    WHERE s.id=1 AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(coalesce(s.data->'tokens','[]'::jsonb)) t
      JOIN jsonb_array_elements(coalesce(s.data->'users','[]'::jsonb)) u
        ON u->>'id'=t->>'userId'
      WHERE t->>'hash'=$1 AND (t->>'expiresAt')::numeric > $2
        AND coalesce((u->>'banned')::boolean,false)=false
    )`, [hash, Date.now()]);
  return rows[0]?.revision ?? null;
}
async function loadUpload(name) {
  const { rows } = await getPool().query('SELECT content FROM gogig_uploads WHERE name=$1', [name]);
  return rows[0]?.content || null;
}
module.exports = { enabled, getPool, migrate, openSnapshot, persist, insertUploads, loadUpload, eventRevision };
