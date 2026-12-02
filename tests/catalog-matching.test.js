import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reviewedProductMatches } from '../shared/reviewed-product-matches.js';
import { compareBasket } from '../shared/compare.js';

// Load the actual catalog module with isolated API stubs. Tests can never start an Apify run.
let directory;
let normalizeGroceries;
let createGroceryCatalog;
const NOW = Date.parse('2026-10-21T12:00:00Z');
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'basket-catalog-'));
  await mkdir(join(directory, 'server'));
  await mkdir(join(directory, 'shared'));
  await writeFile(join(directory, 'package.json'), '{"type":"module"}');
  for (const name of ['product-identity.js', 'product-matching.js', 'reviewed-product-matches.js']) {
    await copyFile(fileURLToPath(new URL(`../shared/${name}`, import.meta.url)), join(directory, 'shared', name));
  }
  await copyFile(fileURLToPath(new URL('../server/grocery-catalog.js', import.meta.url)), join(directory, 'server/grocery-catalog.js'));
  await writeFile(join(directory, 'server/apify-client.js'), `
    export const groceryStores = [
      { retailer: 'nofrills', storeId: '3240', name: 'No Frills' },
      { retailer: 'superstore', storeId: '1556', name: 'Real Canadian Superstore' },
      { retailer: 'saveonfoods', storeId: '918', name: 'Save-On-Foods' }
    ];
    export const groceryQueries = ['peanut butter'];
    export async function fetchGroceryPrices() { throw new Error('Network runs are disabled in this test.'); }
  `);
  await writeFile(join(directory, 'server/apify-progress.js'), `
    export const DEFAULT_POSTAL_CODE = 'V3S 0C3';
    export function normalizePostalCode(value) {
      const code = String(value).replace(/ /g, '').toUpperCase();
      if (!/^[A-Z][0-9][A-Z][0-9][A-Z][0-9]$/.test(code)) throw new Error('Invalid postal code');
      return code.slice(0, 3) + ' ' + code.slice(3);
    }
  `);
  ({ normalizeGroceries, createGroceryCatalog } = await import(pathToFileURL(join(directory, 'server/grocery-catalog.js')).href));
});
after(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

function records() {
  const storeIds = ['3240', '1556', '918'];
  const comparisons = reviewedProductMatches[0].members.map((member, index) => ({
    _type: 'comparison', retailer: member.retailer, store_id: storeIds[index],
    product_id: member.productId, matched_product: member.names[0], package_size: '500g',
    source_url: member.retailer === 'saveonfoods'
      ? `https://www.saveonfoods.com/sm/planning/rsid/918/product/id_${member.productId}`
      : member.sourceUrl,
    query: 'peanut butter', currency: 'CAD', selling_type: 'by_unit',
    availability: 'in_stock', price: [6, 5.5, 5][index], is_on_sale: false,
    sale_price: null, multi_buy_deal: null, pc_optimum_offer: null,
    scraped_at: new Date(NOW).toISOString(),
  }));
  return [...comparisons, { _type: 'run_meta', retailer_status: {
    nofrills: { status: 'success' }, superstore: { status: 'success' }, saveonfoods: { status: 'success' },
  }, warnings: [], billing: { chargeLimitReached: false } }];
}

test('catalog imports reviewed identity and actual manufacturer separately from store labels', () => {
  const rows = records();
  rows[2].upc = '068100084214';
  rows[2].brand = 'Kraft';
  const catalog = normalizeGroceries(rows, NOW, ['peanut butter']);
  assert.equal(catalog.products.length, 3);
  assert.equal(catalog.products[2].brand, 'Save-On-Foods');
  assert.equal(catalog.products[2].manufacturerBrand, 'Kraft');
  assert.equal(catalog.products[2].reportedManufacturerBrand, 'Kraft');
  assert.equal(catalog.products[2].reportedBarcode, '00068100084214');
  assert.equal(catalog.products[2].barcodeStatus, 'reported');
  assert.equal(catalog.products[0].barcodeStatus, 'missing');
  const result = compareBasket([{ productId: catalog.products[0].id, quantity: 2 }], catalog.products, catalog.stores, catalog.prices, { now: NOW });
  assert.equal(result.bestSingleStoreId, 3);
  assert.equal(result.stores[2].totalCents, 1000);
});

test('sale prices still require an unconditional, consistent single-package discount', () => {
  const rows = records();
  Object.assign(rows[2], { is_on_sale: true, price: 4.5, sale_price: 4.5, was_price: 5, multi_buy_deal: 'SAVE $0.50' });
  let catalog = normalizeGroceries(rows, NOW, ['peanut butter']);
  assert.equal(catalog.prices[2].cents, 450);
  assert.equal(catalog.prices[2].regularCents, 500);
  assert.equal(catalog.prices[2].isOnSale, true);
  for (const change of [
    { multi_buy_deal: '2 for $9' }, { pc_optimum_offer: 'members only' },
    { price: 5 }, { was_price: null }, { multi_buy_deal: 'SAVE $1.00' },
  ]) {
    const altered = structuredClone(rows);
    Object.assign(altered[2], change);
    catalog = normalizeGroceries(altered, NOW, ['peanut butter']);
    assert.equal(catalog.products.length, 2);
  }
});

test('untrusted barcode details keep the listing visible but block its cross-store identity', () => {
  const rows = records();
  rows[2].gtin = '00068100084245';
  const catalog = normalizeGroceries(rows, NOW, ['peanut butter']);
  assert.equal(catalog.products.length, 3);
  assert.equal(catalog.products[2].matchMethod, 'unconfirmed');
});

test('old saved catalogs gain reviewed identity on read without refreshing price timestamps', async () => {
  const file = join(directory, 'old-cache.json');
  const catalog = normalizeGroceries(records(), NOW, ['peanut butter']);
  for (const product of catalog.products) {
    delete product.manufacturerBrand;
    delete product.matchMethod;
    delete product.canonicalProductId;
    product.comparisonKey = 'old-key';
  }
  await writeFile(file, JSON.stringify(catalog));
  const cached = createGroceryCatalog({ cacheFile: file, clock: () => NOW + 86400001 });
  const loaded = await cached.read();
  assert.equal(loaded.products[2].matchMethod, 'reviewed-mapping');
  assert.equal(loaded.products[2].manufacturerBrand, 'Kraft');
  assert.equal(loaded.stale, true);
  assert.equal(loaded.prices[2].updatedAt, new Date(NOW).toISOString());
});

test('finished search save keeps postal-code caches separate and cannot save a failed run', async () => {
  const file = join(directory, 'saved-cache.json');
  const cached = createGroceryCatalog({ cacheFile: file, clock: () => NOW });
  await cached.saveCompleted(records(), ['peanut butter'], 'V3S 0C3');
  await cached.saveCompleted(records(), ['peanut butter'], 'M5V 2T6');
  assert.equal((await cached.read('V3S 0C3')).products[0].postalCode, 'V3S 0C3');
  assert.equal((await cached.read('M5V 2T6')).products[0].postalCode, 'M5V 2T6');
  const failed = records();
  failed.at(-1).billing.chargeLimitReached = true;
  await assert.rejects(cached.saveCompleted(failed, ['peanut butter']), /spending limit/);
  assert.equal((await cached.read()).products.length, 3);
});
