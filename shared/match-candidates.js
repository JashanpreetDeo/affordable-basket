import {
  normalizeName, normalizeArea, normalizePackage, readManufacturerBrand,
  readReportedBarcode, validSource,
} from './product-identity.js';
import { getProductMatch } from './product-matching.js';

// Accept an exported Apify array or the app's saved catalog. No network access.
export function productsForReview(data, postalCode) {
  const area = postalCode ?? data?.postalCode;
  if (!normalizeArea(area)) throw new Error('Supply the postal code used for this dataset.');
  const rows = Array.isArray(data) ? data.filter(row => row?._type === 'comparison') : data?.products;
  if (!Array.isArray(rows)) throw new Error('Choose an Apify JSON export or a saved catalog JSON file.');
  if (rows.length > 2000) throw new Error('Review at most 2,000 products at a time. Split larger exports first.');
  const unique = new Map();
  for (const [index, row] of rows.entries()) {
    const product = row._type === 'comparison' ? {
      id: index + 1, retailer: row.retailer, retailerProductId: row.product_id,
      name: row.matched_product, size: row.package_size, sourceUrl: row.source_url,
      imageUrl: row.image_url, postalCode: area,
      reportedManufacturerBrand: readManufacturerBrand(row), ...readReportedBarcode(row),
    } : { ...row, postalCode: row.postalCode ?? area };
    if (!validSource(product.sourceUrl, product.retailer, product.retailerProductId)) continue;
    unique.set(`${product.retailer}:${product.retailerProductId}:${normalizeArea(product.postalCode)}`, product);
  }
  return [...unique.values()];
}

function tokens(product) {
  const brand = normalizeName(readManufacturerBrand(product));
  const ignored = new Set(['g', 'kg', 'ml', 'l', 'ea', 'pack', 'jar', 'bottle', ...brand.split(' ')]);
  return new Set(normalizeName(product.name).split(' ').filter(word => word && !ignored.has(word) && !/^\d+$/.test(word)));
}

const importantWords = [
  'smooth', 'crunchy', 'organic', 'unsalted', 'salted', 'light', 'lactose',
  'chocolate', 'candy', 'duck', 'quail', 'boiled', 'liquid', 'white', 'brown',
  'large', 'medium', 'jumbo', 'vanilla', 'strawberry', 'original', 'spicy',
];

// Suggestions never change comparison keys or approve products.
export function suggestProductMatches(products, { limit = 50 } = {}) {
  const candidates = [];
  for (let left = 0; left < products.length; left++) {
    const a = products[left];
    const size = normalizePackage(a.size);
    if (!size) continue;
    for (let right = left + 1; right < products.length; right++) {
      const b = products[right];
      if (a.retailer === b.retailer || normalizeArea(a.postalCode) !== normalizeArea(b.postalCode) ||
          size !== normalizePackage(b.size)) continue;
      const ma = getProductMatch(a);
      const mb = getProductMatch(b);
      if (ma.method !== 'unconfirmed' && ma.key === mb.key) continue;
      const brandA = normalizeName(readManufacturerBrand(a));
      const brandB = normalizeName(readManufacturerBrand(b));
      if (brandA && brandB && brandA !== brandB) continue;
      const barcodeA = readReportedBarcode(a);
      const barcodeB = readReportedBarcode(b);
      if ([barcodeA, barcodeB].some(item => ['invalid', 'conflicting'].includes(item.barcodeStatus))) continue;
      if (barcodeA.reportedBarcode && barcodeB.reportedBarcode && barcodeA.reportedBarcode !== barcodeB.reportedBarcode) continue;
      const sameBarcode = barcodeA.reportedBarcode && barcodeA.reportedBarcode === barcodeB.reportedBarcode;
      const ta = tokens(a);
      const tb = tokens(b);
      const overlap = [...ta].filter(token => tb.has(token)).length;
      const similarity = overlap / Math.max(1, new Set([...ta, ...tb]).size);
      if (!sameBarcode && (overlap < 2 || similarity < 0.5)) continue;
      const conflicts = importantWords.filter(word => ta.has(word) !== tb.has(word));
      const fat = name => normalizeName(name).match(/\b\d+(?: \d+)?%/g)?.join(',') ?? '';
      if (fat(a.name) !== fat(b.name)) conflicts.push('fat percentage');
      candidates.push({
        score: Math.round((sameBarcode ? 100 : similarity * 80) - conflicts.length * 5),
        reasons: [sameBarcode ? 'Same reported barcode; source verification still required.' : 'Similar listing names.', 'Same normalized package size.'],
        needsReview: [
          ...(!brandA || !brandB ? ['Manufacturer brand is missing from at least one record.'] : []),
          ...conflicts.map(word => `Check variant detail: ${word}.`),
          'Inspect every source page. Name similarity and Actor match confidence do not prove equivalence.',
        ],
        suggestedBarcode: sameBarcode || null,
        mapping: {
          id: '', reviewed: false, reviewedBy: '', reviewedAt: '',
          manufacturerBrand: readManufacturerBrand(a) ?? readManufacturerBrand(b) ?? '',
          name: a.name, packageSize: a.size, names: [...new Set([a.name, b.name])],
          notes: '', barcodes: [],
          members: [a, b].map(product => ({ retailer: product.retailer,
            productId: product.retailerProductId, sourceUrl: product.sourceUrl, names: [product.name] })),
        },
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return { totalCandidates: candidates.length, truncated: candidates.length > limit, candidates: candidates.slice(0, limit) };
}
