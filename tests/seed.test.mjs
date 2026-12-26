import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { seedCatalogue } from '../packages/db/catalogue.mjs';

test('migration and seed can run twice and retain the original IDs', async () => {
  const db = new PGlite();
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.deepEqual(await seedCatalogue(db, sql => db.exec(sql)), { restaurants: 120, dishes: 3000 });
    }
    const { rows } = await db.query("SELECT restaurant_id FROM dishes WHERE id='D0001'");
    assert.equal(rows[0].restaurant_id, 'R001');
    const flagged = await db.query('SELECT count(*)::int AS n FROM restaurants WHERE injection_flagged');
    assert.equal(flagged.rows[0].n, 8);
  } finally {
    await db.close();
  }
});
