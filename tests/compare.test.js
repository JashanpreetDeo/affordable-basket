import test from 'node:test';
import assert from 'node:assert/strict';
import { compareBasket } from '../shared/compare.js';
import { products, stores, prices } from '../data/sample.js';

test('a complete basket compares exact quantities and calculates split savings', () => {
  const basket = [{ productId: 1, quantity: 2 }, { productId: 2, quantity: 1 }, { productId: 3, quantity: 1 }];
  const result = compareBasket(basket, products, stores, prices);
  assert.deepEqual(result.stores.map(s => s.subtotalCents), [1946, 1986, 2016]);
  assert.equal(result.bestSingleStoreId, 1);
  assert.equal(result.split.totalCents, 1886);
  assert.equal(result.split.savingsCents, 60);
});
test('a missing item makes a store incomplete and ineligible as best complete option', () => {
  const result = compareBasket([{ productId: 6, quantity: 1 }, { productId: 3, quantity: 1 }], products, stores, prices);
  assert.equal(result.stores[2].complete, false);
  assert.deepEqual(result.stores[2].missing, ['Baby spinach']);
  assert.notEqual(result.bestSingleStoreId, 3);
});
test('invalid or unknown products fail without a misleading total', () => {
  assert.throws(() => compareBasket([{ productId: 1, quantity: 0 }], products, stores, prices), /quantity/);
  assert.throws(() => compareBasket([{ productId: 999, quantity: 1 }], products, stores, prices), /unknown product/);
});
