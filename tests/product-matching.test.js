import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewedProductMatches } from '../shared/reviewed-product-matches.js';
import { normalizeGtin, normalizePackage, readReportedBarcode, readManufacturerBrand } from '../shared/product-identity.js';
import { getComparisonKey, getProductMatch } from '../shared/product-matching.js';
import { validateReviewedMatch } from '../shared/match-review.js';
import { suggestProductMatches, productsForReview } from '../shared/match-candidates.js';
import { compareBasket } from '../shared/compare.js';
import { runReview } from '../scripts/review-product-matches.mjs';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const entry = reviewedProductMatches[0];
const stores = [{ id: 1, name: 'No Frills' }, { id: 2, name: 'Superstore' }, { id: 3, name: 'Save-On-Foods' }];
function products() {
  return entry.members.map((member, index) => ({
    id: index + 1, storeId: index + 1, retailer: member.retailer,
    retailerProductId: member.productId, name: member.names[0], size: '500g',
    sourceUrl: member.retailer === 'saveonfoods'
      ? `https://www.saveonfoods.com/sm/planning/rsid/918/product/id_${member.productId}`
      : member.sourceUrl,
    postalCode: 'V3S 0C3', brand: stores[index].name,
    imageUrl: `https://digital.loblaws.ca/PCX/${member.productId}/en/front.jpg`,
  }));
}
function prices(ps = products(), amounts = [600, 550, 500]) {
  // Fictional test prices only; never written to the application's cache.
  return ps.map((product, index) => ({ productId: product.id, storeId: product.storeId,
    postalCode: product.postalCode, cents: amounts[index], updatedAt: new Date(NOW).toISOString(), source: product.sourceUrl }));
}
function compare(ps = products(), offers = prices(ps), items = [{ productId: 1, quantity: 2 }]) {
  return compareBasket(items, ps, stores, offers, { now: NOW, postalCode: 'V3S 0C3' });
}

test('GTIN validates check digits, preserves zeroes and canonicalizes UPC-A', () => {
  assert.equal(normalizeGtin('068100084214'), '00068100084214');
  assert.equal(normalizeGtin('00068100084214'), '00068100084214');
  for (const bad of ['00068100084215', '00000000000000', 'banana', 68100084214]) assert.equal(normalizeGtin(bad), null);
  assert.equal(readReportedBarcode({ product_id: '00068100084214' }).barcodeStatus, 'missing');
  assert.equal(readReportedBarcode({ upc: '068100084214', gtin: '00068100084214' }).barcodeStatus, 'reported');
  assert.equal(readReportedBarcode({ upc: '068100084214', gtin: '00068100084245' }).barcodeStatus, 'conflicting');
});

test('package conversion preserves multipacks, weight versus volume and egg counts', () => {
  assert.equal(normalizePackage('0.5 kg'), normalizePackage('500 g'));
  assert.equal(normalizePackage('1 dozen'), normalizePackage('12 pack'));
  assert.notEqual(normalizePackage('2 x 250g'), normalizePackage('500g'));
  assert.notEqual(normalizePackage('500ml'), normalizePackage('500g'));
  assert.equal(normalizePackage('a box'), null);
});

test('manufacturer brand never comes from the retailer display field', () => {
  for (const brand of ['No Frills', 'Save-On-Foods', 'Real Canadian Superstore']) assert.equal(readManufacturerBrand({ brand }), null);
  assert.equal(readManufacturerBrand({ brand: 'Kraft' }), 'Kraft');
});

test('reviewed package matches all three retailers without changing their product IDs', () => {
  const ps = products();
  assert.equal(new Set(ps.map(getComparisonKey)).size, 1);
  assert.deepEqual(ps.map(p => getProductMatch(p).method), ['reviewed-mapping', 'reviewed-mapping', 'reviewed-mapping']);
  const result = compare(ps);
  assert.deepEqual(result.stores.map(s => s.totalCents), [1200, 1100, 1000]);
  assert.equal(result.bestSingleStoreId, 3);
  assert.equal(result.stores[2].lines[0].matchedProductId, 3);
});

test('wrong package, name, manufacturer, barcode or source blocks a reviewed mapping', () => {
  for (const change of [
    { size: '1kg' }, { size: '2x250g' }, { name: 'Crunchy Peanut Butter' },
    { manufacturerBrand: 'Another Brand' }, { upc: '068100084245' },
    { upc: 'bad' }, { sourceUrl: 'https://example.com/product-id-00068100084214' },
    { sourceUrl: entry.members[2].sourceUrl + '-wrong' },
  ]) {
    const ps = products();
    Object.assign(ps[2], change);
    assert.equal(compare(ps).stores[2].complete, false, JSON.stringify(change));
  }
});

test('a reported barcode joins only a verified identity with supporting brand, name, size and source', () => {
  const ps = products();
  ps[2] = { ...ps[2], retailerProductId: 'new-item', name: 'Kraft Smooth Peanut Butter',
    sourceUrl: 'https://www.saveonfoods.com/product/smooth-peanut-butter-id-new-item',
    manufacturerBrand: 'Kraft', upc: '068100084214' };
  assert.equal(getProductMatch(ps[2]).method, 'verified-barcode');
  assert.equal(compare(ps).bestSingleStoreId, 3);
  delete ps[2].manufacturerBrand;
  assert.equal(getProductMatch(ps[2]).method, 'unconfirmed');
});

test('unverified barcodes and name similarity never automatically match', () => {
  const ps = products().map(p => ({ ...p, retailerProductId: 'unknown', imageUrl: null,
    name: 'Kraft Smooth Peanut Butter', manufacturerBrand: 'Kraft', upc: '068100084245' }));
  assert.equal(new Set(ps.map(getComparisonKey)).size, 3);
  ps[2].comparisonKey = getComparisonKey(ps[0]);
  ps[2].canonicalProductId = entry.id;
  ps[2].matchMethod = 'reviewed-mapping';
  assert.notEqual(getComparisonKey(ps[0]), getComparisonKey(ps[2]));
});

test('old No Frills / Superstore shared-catalog matching still works', () => {
  const ps = products().map(p => ({ ...p, retailerProductId: 'rice_EA', name: 'Basmati Rice', size: '5kg',
    imageUrl: 'https://digital.loblaws.ca/PCX/rice_EA/en/front.jpg' }));
  assert.equal(getComparisonKey(ps[0]), getComparisonKey(ps[1]));
  assert.notEqual(getComparisonKey(ps[0]), getComparisonKey(ps[2]));
  ps[1].size = '5000 g';
  assert.equal(getComparisonKey(ps[0]), getComparisonKey(ps[1]));
  ps[1].manufacturerBrand = 'Conflicting brand';
  assert.notEqual(getComparisonKey(ps[0]), getComparisonKey(ps[1]));
  delete ps[1].manufacturerBrand;
  ps[1].imageUrl = 'https://other.example/PCX/rice_EA/en/front.jpg';
  assert.notEqual(getComparisonKey(ps[0]), getComparisonKey(ps[1]));
});

test('stale, future, provisional and different-area offers cannot win', () => {
  for (const change of [
    { updatedAt: new Date(NOW - 86400001).toISOString() },
    { updatedAt: new Date(NOW + 300001).toISOString() },
    { updatedAt: 'bad' }, { provisional: true }, { postalCode: 'M5V 2T6' },
  ]) {
    const offers = prices();
    Object.assign(offers[2], change);
    assert.equal(compare(products(), offers).stores[2].complete, false);
  }
  const ps = products();
  ps[2].postalCode = 'M5V 2T6';
  assert.notEqual(getComparisonKey(ps[0]), getComparisonKey(ps[2]));
  assert.throws(() => compare(ps, prices(ps), [{ productId: 1, quantity: 1 }, { productId: 3, quantity: 1 }]), /postal code/);
});

test('missing products do not win, ties survive, quantities and split totals remain exact', () => {
  const tied = compare(products(), prices(products(), [500, 500, 500]));
  assert.deepEqual(tied.bestSingleStoreIds, [1, 3, 2]);
  assert.equal(tied.split.totalCents, 1000);
  const ps = [...products(), { ...products()[0], id: 4, retailerProductId: 'extra', name: 'Another Product', imageUrl: null }];
  const result = compare(ps, [...prices(), { ...prices()[0], productId: 4, cents: 300 }],
    [{ productId: 1, quantity: 2 }, { productId: 4, quantity: 1 }]);
  assert.equal(result.bestSingleStoreId, 1);
  assert.equal(result.stores[2].totalCents, null);
  assert.equal(result.stores[2].subtotalCents, 1000);
  assert.equal(result.split.totalCents, 1300);
  assert.equal(result.split.savingsCents, 200);
  assert.throws(() => compare(products(), prices(), [{ productId: 1, quantity: 0 }]), /quantity/);
  assert.throws(() => compare(products(), prices(), [{ productId: 999, quantity: 1 }]), /unknown/);
});

test('suggestions are unapproved, carry source URLs and cannot affect comparison', () => {
  const ps = products().map(p => ({ ...p, retailerProductId: 'unmapped', imageUrl: null,
    name: 'Smooth Peanut Butter', manufacturerBrand: 'Kraft' }));
  const before = ps.map(getComparisonKey);
  const report = suggestProductMatches(ps);
  assert.equal(report.totalCandidates, 3);
  assert.equal(report.candidates[0].mapping.reviewed, false);
  assert.deepEqual(ps.map(getComparisonKey), before);
  ps[2].manufacturerBrand = 'Another Brand';
  assert.equal(suggestProductMatches(ps).totalCandidates, 1);
  ps[1].size = '2x250g';
  assert.equal(suggestProductMatches(ps).totalCandidates, 0);
});

test('candidate review calls out different varieties rather than trusting query confidence', () => {
  const ps = products().slice(0, 2).map(p => ({ ...p, retailerProductId: 'unknown', imageUrl: null,
    manufacturerBrand: 'Kraft', size: '500g', name: 'Kraft Smooth Peanut Butter' }));
  ps[1].name = 'Kraft Crunchy Peanut Butter';
  const report = suggestProductMatches(ps);
  assert.ok(report.candidates[0].needsReview.some(note => note.includes('crunchy')));
  assert.notEqual(getComparisonKey(ps[0]), getComparisonKey(ps[1]));
});

test('review validation rejects duplicates, missing evidence and unapproved entries', () => {
  assert.equal(validateReviewedMatch(entry), entry);
  assert.throws(() => validateReviewedMatch({ ...entry, reviewed: false }), /reviewed/);
  assert.throws(() => validateReviewedMatch({ ...entry, reviewedBy: '' }), /reviewer/);
  assert.throws(() => validateReviewedMatch(entry, [entry]), /exists/);
  assert.throws(() => validateReviewedMatch({ ...entry, id: 'duplicate' }, [entry]), /conflicting/);
  assert.throws(() => validateReviewedMatch({ ...entry, barcodes: [{ value: '00068100084214' }] }), /evidence/);
  assert.throws(() => validateReviewedMatch({ ...entry, manufacturerBrand: 'No Frills' }), /manufacturer/);
});

test('local review command writes only approved mappings and refuses accidental overwrite of suggestions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'basket-review-'));
  try {
    const input = join(dir, 'review.json');
    const registryFile = join(dir, 'registry.js');
    await writeFile(registryFile, 'original');
    await writeFile(input, JSON.stringify({ ...entry, reviewed: false }));
    await assert.rejects(runReview(['approve', input], { registryFile, existing: [] }), /reviewed/);
    assert.equal(await readFile(registryFile, 'utf8'), 'original');
    await writeFile(input, JSON.stringify(entry));
    await runReview(['approve', input], { registryFile, existing: [] });
    assert.match(await readFile(registryFile, 'utf8'), /kraft-smooth-peanut-butter-500g/);
    const catalog = join(dir, 'catalog.json');
    const output = join(dir, 'candidates.json');
    await writeFile(catalog, JSON.stringify({ postalCode: 'V3S 0C3', products: products() }));
    await runReview(['suggest', catalog, '--output', output]);
    await assert.rejects(runReview(['suggest', catalog, '--output', output]), /EEXIST/);
    assert.equal(productsForReview({ postalCode: 'V3S 0C3', products: products() }).length, 3);
    assert.throws(() => productsForReview([]), /postal code/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
