const { Pool } = require('pg');
const { migrate } = require('./postgres');
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL_UNPOOLED or DATABASE_URL for the schema owner');
const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10000 });
migrate(pool).then(() => console.log('GoGig PostgreSQL schema is initialized.'))
  .catch(error => { console.error('Migration failed:', error.code || error.name); process.exitCode = 1; })
  .finally(() => pool.end());
