import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { products, stores, prices } from '../data/sample.js';

if (!process.env.DB_USER) throw new Error('Set DB_USER and DB_PASSWORD in .env first.');
const connection = await mysql.createConnection({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER, password: process.env.DB_PASSWORD, multipleStatements: true });
try {
  await connection.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  for (const p of products) await connection.execute('INSERT INTO products (id,name,brand,category,size,unit,units,icon) VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name), brand=VALUES(brand), category=VALUES(category), size=VALUES(size), unit=VALUES(unit), units=VALUES(units), icon=VALUES(icon)', [p.id,p.name,p.brand,p.category,p.size,p.unit,p.units,p.icon]);
  for (const s of stores) await connection.execute('INSERT INTO stores (id,name,color) VALUES (?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name), color=VALUES(color)', [s.id,s.name,s.color]);
  for (const p of prices) await connection.execute('INSERT INTO prices (product_id,store_id,cents,source,updated_at,match_quality) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE cents=VALUES(cents), source=VALUES(source), updated_at=VALUES(updated_at), match_quality=VALUES(match_quality)', [p.productId,p.storeId,p.cents,p.source,p.updatedAt,p.match]);
  console.log(`Seeded ${products.length} products, ${stores.length} stores and ${prices.length} prices.`);
} finally { await connection.end(); }
