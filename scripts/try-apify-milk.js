import { readFile } from 'node:fs/promises';
import { selectMilkOffer } from '../server/match-milk.js';

// This reads the saved export. No API token or paid request is involved.
const file = new URL('../data/fixtures/apify-milk-2026-10-07.json', import.meta.url);
const records = JSON.parse(await readFile(file, 'utf8'));
const quantity = Number(process.argv[2] ?? 1);
if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) {
  throw new Error('Quantity must be a whole number from 1 to 99.');
}

const result = selectMilkOffer(records, {
  query: '2% milk 4 L',
  retailer: 'nofrills',
  storeId: '3240',
  fatPercent: 2,
  volumeMl: 4000,
});

console.log('Saved Apify snapshot from October 7, 2026. Prices are not refreshed.');
console.log('Request: 2% plain milk, 4 L, No Frills store 3240.');
console.log(`Ignored ${result.ignoredRecords} summary/metadata records.`);
for (const { product, reasons } of result.rejected) {
  console.log(`Rejected ${product.matched_product} (${product.package_size}): ${reasons.join(' ')}`);
}

if (result.selected) {
  const offer = result.selected;
  const totalCents = offer.cents * quantity;
  console.log(`Selected: ${offer.matched_product} (${offer.package_size})`);
  console.log(`Package price: CAD $${(offer.cents / 100).toFixed(2)}`);
  console.log(`Quantity: ${quantity}; calculated total: CAD $${(totalCents / 100).toFixed(2)}`);
  console.log(offer.matchReview);
  console.log(`Source: ${offer.source_url}`);
  console.log(`Fetched: ${offer.scraped_at}`);
} else {
  console.log('No suitable package found. Keep this basket item missing or send it for review.');
  process.exitCode = 1;
}
