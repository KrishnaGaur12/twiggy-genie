import pg from 'pg';
import { seedCatalogue } from './catalogue.mjs';

if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL in the environment or root .env file.');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  console.log(await seedCatalogue(client, sql => client.query(sql)));
} finally {
  await client.end();
}
