const { spawnSync } = require('node:child_process');
// Only a Vercel Preview or explicit public test build gets the connected interface.
// Missing or unknown deployment environments default to a public, read-only showcase.
const publicTest = process.env.VERCEL_ENV === 'production' && process.env.GOGIG_PUBLIC_TEST === '1';
const connected = process.env.VERCEL_ENV === 'preview' || publicTest;
const env = {
  ...process.env,
  VITE_GOGIG_PUBLIC_TEST: String(publicTest),
  VITE_GOGIG_HOSTED_BACKEND: String(connected),
  VITE_GOGIG_REVIEW_PREVIEW: String(!connected),
  VITE_GOGIG_PUBLIC_SHOWCASE: String(!connected),
};
const result = spawnSync('npm', ['run', 'build', '--prefix', 'frontend'], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
