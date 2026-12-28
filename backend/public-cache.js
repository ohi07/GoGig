// Optional Redis cache ONLY for the anonymous, unfiltered public job list.
// Database version in the key makes every successful atomic write invalidate
// prior generations, including writes from the offline admin command.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { dbFile } = require('./db');
const { createClient } = require('redis');
const TTL = 30;
const namespace = crypto.createHash('sha256').update(dbFile).digest('hex').slice(0, 24);
let client;
let retryAt = 0;

function readyClient() {
  if (!process.env.REDIS_URL) return null;
  if (client?.isReady) return client;
  if (client?.isOpen || Date.now() < retryAt) return null;
  retryAt = Date.now() + 30_000;
  try {
    client = createClient({
      url: process.env.REDIS_URL, disableOfflineQueue: true,
      socket: { connectTimeout: 500, reconnectStrategy: false }
    });
    client.on('error', () => {});
    client.connect().catch(() => {});
  } catch { /* Redis is optional */ }
  return null;
}

async function withTimeout(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Cache timeout')), 100);
    })]);
  } finally { clearTimeout(timer); }
}

async function publicJobs(load) {
  const cache = readyClient();
  if (!cache) return load();
  let key;
  try {
    const stat = await fs.stat(dbFile, { bigint: true });
    key = 'gogig:v1:' + namespace + ':public-jobs:' + [stat.ino, stat.mtimeNs, stat.size].join('-');
    const cached = await withTimeout(cache.get(key));
    if (cached) {
      const jobs = JSON.parse(cached);
      if (Array.isArray(jobs) && jobs.every(job => job.status === 'open' && !job.flagged)) return jobs;
    }
  } catch { /* fall back to authoritative JSON */ }
  const jobs = await load();
  if (key) {
    // Never delay the response on a cache fill; stale generations expire.
    cache.set(key, JSON.stringify(jobs), { EX: TTL }).catch(() => {});
  }
  return jobs;
}
module.exports = { publicJobs };
