const fs = require('node:fs/promises');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const postgres = require('./postgres');
const requestData = new AsyncLocalStorage();

const dbFile = process.env.GOGIG_DB_FILE
  ? path.resolve(process.env.GOGIG_DB_FILE)
  : path.join(__dirname, 'db.json');
const collections = [
  'users', 'jobs', 'proposals', 'tokens', 'messages', 'dms', 'posts',
  'postComments', 'reviews', 'tickets', 'ticketMessages', 'orders', 'services', 'serviceRequests',
  'pendingRegistrations', 'verificationSends',
];

function normalize(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid database snapshot');
  for (const name of collections) {
    data[name] ??= [];
    if (!Array.isArray(data[name])) throw new Error(`Invalid data collection: ${name}`);
  }
  for (const entry of [...data.posts, ...data.postComments]) entry.reactions ??= {};
  for (const user of data.users) {
    user.moderator ??= false;
    user.avatar ??= null;
    user.banned ??= false;
    user.sysop ??= false;
    user.prevRole ??= null;
    user.warned ??= false;
    user.warnReason ??= null;
  }
  return data;
}

async function readDb() {
  const scope = requestData.getStore();
  if (scope?.data) return scope.data;
  let data;
  if (postgres.enabled) {
    if (scope?.mutation) {
      scope.client = await postgres.getPool().connect();
      await scope.client.query('BEGIN');
      await scope.client.query("SET LOCAL lock_timeout = '10s'");
      await scope.client.query("SET LOCAL statement_timeout = '20s'");
      const snapshot = await postgres.openSnapshot(scope.client, true);
      scope.revision = snapshot.revision;
      data = snapshot.data;
    } else data = (await postgres.openSnapshot(postgres.getPool())).data;
  } else {
    try { data = JSON.parse(await fs.readFile(dbFile, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      data = {};
    }
  }
  normalize(data);
  if (scope) scope.data = data;
  return data;
}

async function writeDb(data) {
  // Remove expired verification records during ordinary successful writes too.
  require('./verification').clean(data,Date.now());
  if (postgres.enabled) {
    const scope = requestData.getStore();
    if (!scope?.client || !scope.mutation || scope.committed || scope.data !== data) {
      throw new Error('PostgreSQL writes require an active locked snapshot');
    }
    await postgres.persist(scope.client, data);
    await scope.client.query('COMMIT');
    scope.committed = true;
    scope.client.release();
    scope.client = null;
    return;
  }
  await fs.mkdir(path.dirname(dbFile), { recursive: true });
  const temporary = `${dbFile}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(temporary, dbFile);
}

async function assertEmptyImportTarget() {
  const scope = requestData.getStore();
  if (!scope?.client || scope.committed || String(scope.revision) !== '0') throw new Error('Destination has already been used');
  const { rows } = await scope.client.query('SELECT EXISTS (SELECT 1 FROM gogig_uploads) AS present');
  if (rows[0].present) throw new Error('Destination already contains uploads');
}
async function persistUploads(files) {
  const scope = requestData.getStore();
  if (!postgres.enabled || !scope?.client || scope.committed) throw new Error('Image write requires an active locked snapshot');
  await postgres.insertUploads(scope.client, files);
}

// Across functions, mutations lock one row before loading data. Successful
// writeDb commits BEFORE the handler replies. Rejected/failed requests roll back.
async function withRequestDb(callback, { mutation = true } = {}) {
  const scope = { mutation };
  try { return await requestData.run(scope, callback); }
  finally {
    if (scope.client) {
      try { await scope.client.query('ROLLBACK'); scope.client.release(); }
      catch (error) { scope.client.release(error); }
    }
  }
}

module.exports = { readDb, writeDb, withRequestDb, persistUploads, assertEmptyImportTarget, dbFile, normalize, collections, postgres };
