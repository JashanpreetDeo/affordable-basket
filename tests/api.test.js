import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../server/app.js';

test('catalog and comparison work end to end over HTTP', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const root = `http://127.0.0.1:${server.address().port}`;
    const catalog = await (await fetch(`${root}/api/catalog`)).json();
    assert.equal(catalog.products.length, 12);
    assert.equal(catalog.mode, 'sample');
    const response = await fetch(`${root}/api/compare`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ productId: 6, quantity: 1 }, { productId: 3, quantity: 1 }] }) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.stores[2].complete, false);
    assert.equal(result.bestSingleStoreId, 1);
    const invalid = await fetch(`${root}/api/compare`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [] }) });
    assert.equal(invalid.status, 400);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
