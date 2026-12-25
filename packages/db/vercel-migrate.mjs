// Opt in on the production deployment only. Preview builds must never migrate production.
if (process.env.VERCEL_ENV === 'production' && process.env.MIGRATE_ON_BUILD === '1') {
  await import('./migrate.mjs');
}
