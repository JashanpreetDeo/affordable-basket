import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { selectMilkOffer, volumeInMillilitres } from '../server/match-milk.js';
import { compareBasket } from '../shared/compare.js';

const records = JSON.parse(await readFile(new URL('../data/fixtures/apify-milk-2026-10-07.json', import.meta.url), 'utf8'));
const request = { query: '2% milk 4 L', retailer: 'nofrills', storeId: '3240', fatPercent: 2, volumeMl: 4000 };
const correctRow = records.find(row => row.product_id === '20962518_EA');

test('the real export selects the 4 L milk despite cheaper and higher-scoring wrong sizes', () => {
  const result = selectMilkOffer(records, request);
  assert.equal(result.selected.product_id, '20962518_EA');
  assert.equal(result.selected.cents, 581);
  assert.equal(result.selected.volumeMl, 4000);
  assert.equal(result.selected.match_confidence, 'medium');
  assert.equal(result.selected.source_url, correctRow.source_url);
  assert.equal(result.selected.scraped_at, correctRow.scraped_at);
  assert.deepEqual(result.rejected.map(entry => entry.product.package_size), ['1l', '1.5l']);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.ignoredRecords, 3);
});

test('basket totals use one selected package per quantity, not the actor summary', () => {
  const offer = selectMilkOffer(records, request).selected;
  const products = [{ id: 1, name: '2% milk, 4 L' }];
  const stores = [{ id: 1, name: 'No Frills, store 3240' }];
  const prices = [{ productId: 1, storeId: 1, cents: offer.cents, source: offer.source_url, updatedAt: offer.scraped_at }];
  assert.equal(records.find(row => row._type === 'basket_summary').totals_by_retailer[0].estimated_total, 19.39);
  assert.equal(compareBasket([{ productId: 1, quantity: 1 }], products, stores, prices).stores[0].subtotalCents, 581);
  assert.equal(compareBasket([{ productId: 1, quantity: 2 }], products, stores, prices).stores[0].subtotalCents, 1162);
});

test('equivalent volume units work while ambiguous packages remain unselected', () => {
  assert.equal(selectMilkOffer([{ ...correctRow, package_size: '4000 mL' }], request).selected.cents, 581);
  assert.equal(volumeInMillilitres('1.5 L'), 1500);
  for (const size of ['4 x 1 L', '4', '4 kg', '4 L / 100 ml', '', null]) {
    assert.equal(volumeInMillilitres(size), null, String(size));
    assert.equal(selectMilkOffer([{ ...correctRow, package_size: size }], request).selected, null, String(size));
  }
});

test('different milk types and unknown names cannot qualify on size alone', () => {
  for (const name of ['1% Milk', '2% Chocolate Milk', '2% Lactose Free Milk', '2% Milk Powder', 'Unknown Brand Milk']) {
    assert.equal(selectMilkOffer([{ ...correctRow, matched_product: name }], request).selected, null, name);
  }
});

test('unusable or conditional offers stay unselected', () => {
  const changes = [
    { availability: 'out_of_stock' }, { match_confidence: 'low' }, { currency: 'USD' },
    { selling_type: 'by_weight' }, { price: null }, { price: -1 }, { price: '5.81' }, { price: 5.815 },
    { is_on_sale: true }, { multi_buy_deal: '2 for $10' }, { pc_optimum_offer: 'Member price' },
    { mismatch_reasons: ['size_mismatch'] },
  ];
  for (const change of changes) {
    const result = selectMilkOffer([{ ...correctRow, ...change }], request);
    assert.equal(result.selected, null, JSON.stringify(change));
    assert.ok(result.rejected[0].reasons.length > 0);
  }
});

test('other queries, stores and metadata never supply a price for this request', () => {
  const unrelated = [
    ...records.filter(row => row._type !== 'comparison'),
    { ...correctRow, query: 'whole milk' },
    { ...correctRow, store_id: '9999' },
    { ...correctRow, retailer: 'superstore' },
  ];
  const result = selectMilkOffer(unrelated, request);
  assert.equal(result.selected, null);
  assert.equal(result.ignoredRecords, unrelated.length);
  assert.equal(selectMilkOffer([], request).selected, null);
});
