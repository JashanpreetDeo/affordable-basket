import { reviewedProductMatches } from './reviewed-product-matches.js';
import {
  normalizeText, normalizeName, normalizeArea, normalizePackage, normalizeGtin,
  readReportedBarcode, readManufacturerBrand, validSource,
} from './product-identity.js';

const sharedCatalogRetailers = new Set(['nofrills', 'superstore']);
const byMember = new Map();
const byBarcode = new Map();
for (const entry of reviewedProductMatches) {
  if (entry.reviewed !== true) continue;
  for (const member of entry.members) {
    const key = `${member.retailer}:${member.productId}`;
    // Ambiguous registry entries fail closed, even if someone hand-edits the file.
    byMember.set(key, byMember.has(key) ? null : { entry, member });
  }
  for (const barcode of entry.barcodes) {
    const key = normalizeGtin(barcode.value);
    if (key) byBarcode.set(key, byBarcode.has(key) ? null : entry);
  }
}

function agreesWithReview(product, entry, names, requireBrand) {
  const brand = readManufacturerBrand(product);
  const barcode = readReportedBarcode(product);
  if (['invalid', 'conflicting'].includes(barcode.barcodeStatus)) return false;
  if (barcode.reportedBarcode && !entry.barcodes.some(item => normalizeGtin(item.value) === barcode.reportedBarcode)) return false;
  if (brand && normalizeName(brand) !== normalizeName(entry.manufacturerBrand)) return false;
  if (requireBrand && !brand) return false;
  return normalizePackage(product.size) !== null &&
    normalizePackage(product.size) === normalizePackage(entry.packageSize) &&
    names.some(name => normalizeName(name) === normalizeName(product.name)) &&
    validSource(product.sourceUrl, normalizeText(product.retailer), product.retailerProductId);
}

export function getProductMatch(product) {
  const retailer = normalizeText(product.retailer);
  const id = typeof product.retailerProductId === 'string' ? product.retailerProductId.trim() : '';
  const area = normalizeArea(product.postalCode);
  const separate = {
    key: JSON.stringify(['product', product.id]), method: 'unconfirmed',
    canonicalId: null, manufacturerBrand: null,
  };
  if (!retailer || !id || !area) return separate;

// Match manufacturer barcodes across all supported stores.
// Brand, package size and postal area must also agree.
const reported = readReportedBarcode(product);
const manufacturer = readManufacturerBrand(product);
const packageKey = normalizePackage(product.size);

if (
  ['invalid', 'conflicting'].includes(
    reported.barcodeStatus
  )
) {
  return separate;
}

if (
  reported.reportedBarcode &&
  manufacturer &&
  packageKey &&
  validSource(product.sourceUrl, retailer, id)
) {
  return {
    key: JSON.stringify([
      'reported-gtin-v1',
      area,
      reported.reportedBarcode,
      normalizeName(manufacturer),
      packageKey,
    ]),
    method: 'reported-barcode',
    canonicalId: reported.reportedBarcode,
    manufacturerBrand: manufacturer,
  };
}

  const reviewed = byMember.get(`${retailer}:${id}`);
  if (byMember.has(`${retailer}:${id}`)) {
    if (!reviewed || !agreesWithReview(product, reviewed.entry, reviewed.member.names, false)) return separate;
    return {
      key: JSON.stringify(['reviewed-package-v1', area, reviewed.entry.id]),
      method: 'reviewed-mapping', canonicalId: reviewed.entry.id,
      manufacturerBrand: reviewed.entry.manufacturerBrand,
    };
  }
  const barcode = readReportedBarcode(product);
  if (['invalid', 'conflicting'].includes(barcode.barcodeStatus)) return separate;
  const entry = byBarcode.get(barcode.reportedBarcode);
  if (entry && agreesWithReview(product, entry, entry.names, true)) {
    return {
      key: JSON.stringify(['reviewed-package-v1', area, entry.id]),
      method: 'verified-barcode', canonicalId: entry.id,
      manufacturerBrand: entry.manufacturerBrand,
    };
  }
  // Keep the previously checked No Frills / Superstore catalog rule.
  // Names, package, shared ID and the actual catalog image must agree.
  if (!sharedCatalogRetailers.has(retailer)) return separate;
  const name = normalizeText(product.name);
  const size = normalizePackage(product.size) ?? normalizeText(product.size).replace(/\s/g, '');
  if (!name || !size) return separate;
  try {
    const image = new URL(product.imageUrl);
    if (image.protocol !== 'https:' || image.hostname !== 'digital.loblaws.ca' ||
        image.username || image.password || !image.pathname.startsWith(`/PCX/${id}/`)) return separate;
    return {
      key: JSON.stringify(['shared-catalog-v2', area, id, name, size,
        image.origin + image.pathname, normalizeName(readManufacturerBrand(product)), barcode.reportedBarcode]),
      method: 'shared-catalog', canonicalId: null, manufacturerBrand: null,
    };
  } catch { return separate; }
}

export function getComparisonKey(product) {
  return getProductMatch(product).key;
}

export function enrichProductIdentity(product) {
  const match = getProductMatch(product);
  return {
    ...product,
    comparisonKey: match.key,
    manufacturerBrand: match.manufacturerBrand ?? readManufacturerBrand(product),
    matchMethod: match.method,
    canonicalProductId: match.canonicalId,
  };
}
