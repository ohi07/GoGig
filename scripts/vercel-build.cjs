const { spawnSync } = require('node:child_process');
// Only an explicit Vercel Preview build gets the connected test interface.
// Missing or unknown deployment environments default to a public, read-only showcase.
const connected = process.env.VERCEL_ENV === 'preview';
const env = {
  ...process.env,
  VITE_GOGIG_HOSTED_BACKEND: String(connected),
  VITE_GOGIG_REVIEW_PREVIEW: String(!connected),
  VITE_GOGIG_PUBLIC_SHOWCASE: String(!connected),
};
const result = spawnSync('npm', ['run', 'build', '--prefix', 'frontend'], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
