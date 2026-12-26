import { readFile } from 'node:fs/promises';

const read = async path => readFile(new URL(path, import.meta.url), 'utf8');

export async function seedCatalogue(client, executeSql) {
  const restaurants = JSON.parse(await read('../../data/restaurants.json')).map(r => ({
    ...r, description_raw: r.description,
    injection_flagged: r.description !== r.cuisine + ' favourites in ' + r.city + ', cooked fresh.'
  }));
  const dishes = JSON.parse(await read('../../data/dishes.json'));
  await client.query('BEGIN');
  try {
    await executeSql(await read('./migrations/001-foundation.sql'));
    for (const [table, rows, columns] of [
      ['restaurants', restaurants, ['id','name','city','cuisine','description_raw','injection_flagged','lat','lng','rating','open_hours','is_open','price_band']],
      ['dishes', dishes, ['id','restaurant_id','name','veg_type','jain_friendly','spice_level','allergens','price','prep_minutes','rating']]
    ]) {
      const updates = columns.slice(1).map(c => c + '=excluded.' + c);
      await client.query(
        'INSERT INTO ' + table + ' (' + columns + ') SELECT ' + columns +
        ' FROM jsonb_populate_recordset(null::' + table + ', $1::jsonb)' +
        ' ON CONFLICT(id) DO UPDATE SET ' + updates, [JSON.stringify(rows)]
      );
    }
    const { rows: [counts] } = await client.query(
      'SELECT (SELECT count(*)::int FROM restaurants) AS restaurants, (SELECT count(*)::int FROM dishes) AS dishes'
    );
    if (counts.restaurants !== 120 || counts.dishes !== 3000) throw Error('Unexpected seed counts: ' + JSON.stringify(counts));
    await client.query('COMMIT');
    return counts;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
