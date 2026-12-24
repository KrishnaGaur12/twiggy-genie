import type { Pool } from 'pg';
import { cartService, type Transaction } from '../core/src/cart';

export function postgresTransaction(pool: Pool): Transaction {
  return async work => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(async (sql, params) => (await client.query(sql, params)).rows);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
}

export function postgresCart(pool: Pool) {
  return cartService(postgresTransaction(pool));
}
