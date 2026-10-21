import { fetchMilkPrices, milkRequest } from '../server/apify-client.js';
import { selectMilkOffer } from '../server/match-milk.js';

try {
  console.log('Requesting 2% milk, 4 L, from No Frills store 3240.');
  console.log('One paid Apify run; spending cap: USD $0.10. Waiting for results...');
  const records = await fetchMilkPrices();
  const result = selectMilkOffer(records, milkRequest);

  for (const { product, reasons } of result.rejected) {
    console.log(`Rejected ${product.matched_product} (${product.package_size}): ${reasons.join(' ')}`);
  }

  const offer = result.selected;
  if (!offer) {
    console.log('No suitable 4 L package passed our checks. This does not prove the store has no stock.');
    process.exitCode = 2;
  } else {
    console.log(`Selected: ${offer.matched_product} (${offer.package_size})`);
    console.log(`Package price: CAD $${(offer.cents / 100).toFixed(2)}`);
    console.log(`Fetched: ${offer.scraped_at}`);
    console.log(`Source: ${offer.source_url}`);
    console.log(offer.matchReview);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
