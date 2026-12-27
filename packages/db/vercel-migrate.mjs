if (process.env.VERCEL_ENV === 'production' && process.env.MIGRATE_ON_BUILD === '1') {
  await import('./migrate.mjs');
  await import('./auth-migrate.mjs');
}
