import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { request as httpRequest } from 'node:http';
import { normalizeGroceries, createGroceryCatalog, catalogIsStale, MAX_AGE_MS } from '../server/grocery-catalog.js';
import { createApp } from '../server/app.js';
import { fetchGroceryPrices } from '../server/apify-client.js';

const fixture = JSON.parse(await readFile(new URL('../data/fixtures/apify-milk-2026-10-07.json', import.meta.url), 'utf8'));
const savedTime = Date.parse('2026-10-07T19:37:38.372Z');
const now = Date.now();
const fresh = fixture.map(row => ({ ...row, scraped_at: new Date(now).toISOString() }));

test('real package identities stay separate; summaries never become products or totals', () => {
  const catalog = normalizeGroceries(fixture, savedTime);
  assert.equal(catalog.products.length, 3);
  assert.deepEqual(catalog.prices.map(p => p.cents), [549, 581, 809]);
  assert.equal(new Set(catalog.products.map(p => p.id)).size, 3);
  const reverse = normalizeGroceries([...fixture].reverse(), savedTime);
  for (const product of catalog.products) assert.equal(reverse.products.find(p => p.size === product.size).id, product.id);
  assert.equal(catalogIsStale(catalog, savedTime + MAX_AGE_MS + 1), true);
});

test('unusable, old, promotional and unsafe-source rows are excluded without changing other packages', () => {
  const base = fixture.find(r => r._type === 'comparison');
  const invalid = [
    { currency: 'USD' }, { price: -1 }, { price: '5.49' }, { price: 5.499 },
    { selling_type: 'by_weight' }, { is_on_sale: true }, { pc_optimum_offer: 'Members only' },
    { availability: 'out_of_stock' }, { store_id: '9999' }, { source_url: 'javascript:alert(1)' },
    { source_url: 'https://example.com/item' }, { scraped_at: 'bad date' },
    { scraped_at: new Date(savedTime - MAX_AGE_MS - 1).toISOString() },
  ].map(patch => ({ ...base, ...patch }));
  const catalog = normalizeGroceries([...fixture, ...invalid], savedTime);
  assert.equal(catalog.products.length, 3);
  assert.equal(catalog.excludedCount, invalid.length);
  assert.throws(() => normalizeGroceries(invalid, savedTime), /No usable/);
});

test('cache persists, GET-style reads make no paid call, concurrent refreshes share one call, failures retain prices', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'grocery-cache-'));
  let calls = 0;
  let time = now;
  let fail = false;
  const service = createGroceryCatalog({ cacheFile: path.join(directory, 'catalog.json'), clock: () => time,
    fetchRecords: async () => { calls++; if (fail) throw new Error('Provider failed'); return fresh; } });
  try {
    assert.equal((await service.read()).products.length, 0);
    assert.equal(calls, 0);
    const [first, second] = await Promise.all([service.refresh(), service.refresh()]);
    assert.equal(first.version, second.version);
    assert.equal(calls, 1);
    await service.read(); await service.read();
    assert.equal(calls, 1);
    const restarted = createGroceryCatalog({ cacheFile: path.join(directory, 'catalog.json') });
    assert.equal((await restarted.read()).version, first.version);
    await assert.rejects(service.refresh(), /five minutes/);
    time += 300001; fail = true;
    await assert.rejects(service.refresh(), /Provider failed/);
    assert.equal((await service.read()).version, first.version);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('HTTP refresh, catalog and basket use real selected packages; protect refresh and reject changed/expired snapshots', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'grocery-api-'));
  const service = createGroceryCatalog({ cacheFile: path.join(directory, 'catalog.json'), fetchRecords: async () => fresh });
  let catalog;
  let calls = 0;
  const app = createApp({ readCatalog: async () => catalog ?? service.read(), refreshCatalog: async () => { calls++; return service.refresh(); } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  const compare = body => fetch(`${root}/api/compare`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal((await fetch(`${root}/api/groceries/refresh`, { method: 'POST' })).status, 403);
    const wrongHostStatus = await new Promise((resolve, reject) => {
      const request = httpRequest(`${root}/api/groceries/refresh`, { method: 'POST', headers: { 'X-Grocery-Refresh': '1', Host: 'untrusted.example' } }, response => { response.resume(); resolve(response.statusCode); });
      request.on('error', reject); request.end();
    });
    assert.equal(wrongHostStatus, 403);
    assert.equal(calls, 0);
    const refreshed = await fetch(`${root}/api/groceries/refresh`, { method: 'POST', headers: { 'X-Grocery-Refresh': '1' } });
    assert.equal(refreshed.status, 200);
    const data = await (await fetch(`${root}/api/catalog?source=apify`)).json();
    assert.equal(data.products.length, 3);
    const milk = data.products.find(p => p.size === '4l');
    const body = { source: 'apify', catalogVersion: data.version, items: [{ productId: milk.id, quantity: 2 }] };
    assert.equal((await (await compare(body)).json()).stores[0].subtotalCents, 1162);
    assert.equal(calls, 1);
    assert.equal((await compare({ ...body, catalogVersion: 'old-version' })).status, 409);
    assert.equal((await compare({ ...body, items: [{ productId: 1, quantity: 1 }] })).status, 400);
    catalog = { ...data, prices: data.prices.map(p => ({ ...p, updatedAt: '2000-01-01' })) };
    assert.equal((await compare(body)).status, 409);
  } finally { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); }
});

test('website refresh searches three terms in one store with an explicit charge limit and private header', async () => {
  let calls = 0;
  await fetchGroceryPrices('test-token-only', async (url, options) => {
    calls++;
    const input = JSON.parse(options.body);
    assert.deepEqual(input.queries, ['2% milk 4 L', 'eggs 12 pack', 'butter 454 g']);
    assert.deepEqual(input.retailers, ['nofrills']);
    assert.equal(input.maxResultsPerQueryPerRetailer, 3);
    assert.equal(url.searchParams.get('maxTotalChargeUsd'), '0.25');
    assert.equal(url.searchParams.has('token'), false);
    return new Response(JSON.stringify(fresh));
  });
  assert.equal(calls, 1);
});
