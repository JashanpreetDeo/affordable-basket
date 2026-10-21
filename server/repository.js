import mysql from 'mysql2/promise';
import { products, stores, prices } from '../data/sample.js';
import { groceryCatalog } from './grocery-catalog.js';

let pool;
export async function getCatalog(source = 'sample') {
  if (source === 'apify') return groceryCatalog.read();
  if (process.env.DATA_SOURCE !== 'mysql') return { products, stores, prices, mode: 'sample' };
  pool ??= mysql.createPool({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME ?? 'affordable_basket',
    waitForConnections: true, connectionLimit: 5 });
  const [p] = await pool.query('SELECT id, name, brand, category, size, unit, units, icon FROM products ORDER BY id');
  const [s] = await pool.query('SELECT id, name, color FROM stores ORDER BY id');
  const [r] = await pool.query("SELECT product_id AS productId, store_id AS storeId, cents, source, DATE_FORMAT(updated_at, '%Y-%m-%d') AS updatedAt, match_quality AS `match` FROM prices");
  return { products: p.map(x => ({ ...x, units: Number(x.units) })), stores: s, prices: r, mode: 'mysql' };
}
