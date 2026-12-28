// Explicit, offline, empty-target-only import. Nothing is auto-migrated.
const fs = require('node:fs/promises');
const path = require('node:path');
const { normalize, collections, dbFile, readDb, writeDb, withRequestDb, persistUploads, assertEmptyImportTarget, postgres } = require('./db');

async function main() {
  const apply = process.argv.includes('--apply');
  const data = normalize(JSON.parse(await fs.readFile(dbFile, 'utf8')));
  const dir = path.resolve(process.env.GOGIG_UPLOAD_DIR || path.join(__dirname, 'uploads'));
  const names = new Set();
  function scan(value) {
    if (typeof value === 'string' && value.startsWith('/uploads/')) {
      const name = value.slice('/uploads/'.length);
      if (!/^[A-Za-z0-9._-]+\.(png|jpe?g|webp)$/i.test(name)) throw new Error('Unsupported legacy upload name');
      names.add(name);
      if (/-lg\.webp$/.test(name)) for (const size of ['sm','md']) names.add(name.replace('-lg.webp', '-' + size + '.webp'));
    } else if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === 'object') Object.values(value).forEach(scan);
  }
  scan(data);
  const files = [];
  let size = 0;
  for (const name of names) {
    const target = path.join(dir, name);
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Legacy upload must be a regular file');
    size += stat.size;
    if (size > 100 * 1024 * 1024) throw new Error('Import exceeds pilot image quota');
    files.push({name, content:await fs.readFile(target)});
  }
  console.log('Import inventory:', Object.fromEntries(collections.map(name => [name, data[name].length])), 'image files:', files.length);
  if (!apply) return console.log('Dry run only. Back up both files; rerun with --apply to import into a new empty database.');
  // Revoke sessions at migration; existing password hashes remain intact.
  data.tokens = [];
  if (!postgres.enabled) throw new Error('Set DATABASE_URL for the empty destination');
  await withRequestDb(async () => {
    const target = await readDb();
    if (collections.some(name => target[name].length) || Object.keys(target).some(key => !collections.includes(key))) throw new Error('Destination is not empty');
    // Active row lock prevents two imports or requests from overwriting data.
    await assertEmptyImportTarget();
    Object.assign(target, data);
    if (files.length) await persistUploads(files);
    await writeDb(target);
  });
  console.log('Import committed. Legacy users must sign in again.');
}
main().catch(error => { console.error('Import failed:', error.code || error.name); process.exitCode=1; })
  .finally(() => postgres.enabled ? postgres.getPool().end() : undefined);
