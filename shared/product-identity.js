import { reviewedBrandAliases } from './reviewed-brand-aliases.js';
// Pure helpers shared by the browser, server and local review script.
export function normalizeText(value) {
  return typeof value === 'string'
    ? value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
    : '';
}

export function normalizeName(value) {
  return normalizeText(value).replace(/[®™]/g, '').replace(/['’‘ʼ]/g, '').replace(/[^\p{L}\p{N}%]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeArea(value) {
  return normalizeText(value).replace(/\s/g, '');
}

// A multipack remains different from one large package with the same total weight.
export function normalizePackage(value) {
  let size = normalizeText(value).replace(/×/g, 'x');
  const units = { millilitres:'ml', milliliters:'ml', millilitre:'ml', milliliter:'ml', litres:'l', liters:'l', litre:'l', liter:'l', kilograms:'kg', kilogram:'kg', grams:'g', gram:'g', milligrams:'mg', milligram:'mg' };
  size = size.replace(/\b(millilitres?|milliliters?|litres?|liters?|kilograms?|milligrams?|grams?)\b/g, word => units[word]);
  size = size.replace(/\s+(jar|bottle|carton|bag|tub)$/,'').replace(/\s/g,'');
  let match = size.match(/^(?:(\d+)x)?(\d+(?:\.\d+)?)(mg|kg|g|ml|lb|oz|l)$/);
  if (!match) {
    const reversed = size.match(/^(\d+(?:\.\d+)?)(mg|kg|g|ml|lb|oz|l)x(\d+)$/);
    if (reversed) match = [reversed[0],reversed[3],reversed[1],reversed[2]];
  }
  if (match) {
    const count=Number(match[1]??1), amount=Number(match[2]), unit=match[3];
    const base=amount*({mg:0.001,g:1,kg:1000,ml:1,l:1000,lb:453.59237,oz:28.349523125}[unit]);
    if (!Number.isSafeInteger(count)||count<1||!Number.isFinite(base)||base<=0) return null;
    return `${['ml','l'].includes(unit)?'volume':'mass'}:${count}:${Number(base.toPrecision(12))}`;
  }
  const count = size.match(/^(\d+)(ea|each|ct|count|pack|pk|pcs|pieces|eggs)$/);
  if (count && Number.isSafeInteger(Number(count[1])) && Number(count[1])>0) return `count:${Number(count[1])}`;
  const dozen=size.match(/^(\d+)dozen$/);
  if(dozen && Number.isSafeInteger(Number(dozen[1])*12) && Number(dozen[1])>0)return `count:${Number(dozen[1])*12}`;
  return null; // Unknown/ambiguous formats are explained, never guessed.
}

// A valid check digit checks formatting; it does not verify product identity.
export function normalizeGtin(value) {
  if (typeof value !== 'string') return null;
  const digits = value.trim();
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits) || /^0+$/.test(digits)) return null;
  let sum = 0;
  for (let index = digits.length - 2, weight = 3; index >= 0; index--, weight = 4 - weight) {
    sum += Number(digits[index]) * weight;
  }
  if ((10 - sum % 10) % 10 !== Number(digits.at(-1))) return null;
  return digits.padStart(14, '0');
}

const BARCODE_FIELDS = ['gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14', 'upc', 'upc_code', 'ean', 'ean13'];
export function readReportedBarcode(value) {
  // Deliberately never read product_id / retailerProductId as a barcode.
  const supplied = [
    ...(value.reportedBarcode != null ? [value.reportedBarcode] : []),
    ...BARCODE_FIELDS.filter(key => value[key] != null && value[key] !== '').map(key => value[key]),
    ...(Array.isArray(value.upcs) ? value.upcs : value.upcs == null ? [] : [value.upcs]),
  ];
  if (value.barcodeStatus === 'invalid' || value.barcodeStatus === 'conflicting') {
    return { reportedBarcode: null, barcodeStatus: value.barcodeStatus };
  }
  let present = supplied.filter(item => item !== null && item !== '');
  // The tested Loblaws feed reports an 11-digit UPC body without its check
  // digit. Accept that body only alongside an independently valid GTIN whose
  // UPC-A body agrees exactly. Never generate a barcode from a product ID.
  const gtin = normalizeGtin(value.gtin);
  const retailer = normalizeText(value.retailer ?? value.banner);
  if (gtin && gtin.startsWith('00') && ['nofrills', 'superstore'].includes(retailer)) {
    present = present.filter(item => !(typeof item === 'string' &&
      /^\d{11}$/.test(item) && item === gtin.slice(2, -1)));
  }
  if (!present.length) return { reportedBarcode: null, barcodeStatus: 'missing' };
  const normalized = present.map(normalizeGtin);
  if (normalized.some(item => !item)) return { reportedBarcode: null, barcodeStatus: 'invalid' };
  const unique = [...new Set(normalized)];
  return unique.length === 1
    ? { reportedBarcode: unique[0], barcodeStatus: 'reported' }
    : { reportedBarcode: null, barcodeStatus: 'conflicting' };
}

const CHAIN_NAMES = new Set(['no frills', 'nofrills', 'superstore', 'real canadian superstore', 'save on foods', 'saveonfoods']);
export function readManufacturerBrand(value) {
  const fields = ['reportedManufacturerBrand', 'manufacturerBrand', 'manufacturer_brand', 'brand_name', 'brand'];
  for (const key of fields) {
    if (typeof value[key] !== 'string' || !value[key].trim()) continue;
    const name = normalizeName(value[key]);
    if (name && !CHAIN_NAMES.has(name)) return value[key].trim().slice(0, 160);
  }
  return null;
}

export const RETAILER_HOSTS = Object.freeze({
  nofrills: ['nofrills.ca', 'www.nofrills.ca'],
  superstore: ['realcanadiansuperstore.ca', 'www.realcanadiansuperstore.ca'],
  saveonfoods: ['saveonfoods.com', 'www.saveonfoods.com'],
});

export function validSource(url, retailer, productId) {
  if (typeof productId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(productId)) return false;
  try {
    const source = new URL(url);
    if (source.protocol !== 'https:' || source.username || source.password ||
        !RETAILER_HOSTS[retailer]?.includes(source.hostname)) return false;
    const path = decodeURIComponent(source.pathname).replace(/\/$/, '');
    return retailer === 'saveonfoods'
      ? path.endsWith(`/product/id_${productId}`) ||
        (path.includes('/product/') && path.endsWith(`-id-${productId}`))
      : path.endsWith(`/p/${productId}`);
  } catch {
    return false;
  }
}

export function safeEvidenceUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

// Aliases are explicit, auditable and fail closed when ambiguous.
function brandToken(value) { return normalizeName(value).normalize('NFKD').replace(/\p{M}/gu, ''); }
export function createBrandNormalizer(entries = []) {
  const aliases = new Map();
  for (const entry of entries) {
    if (entry.reviewed !== true || !entry.reviewedBy?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewedAt??'') ||
        !entry.evidence?.length || !entry.evidence.every(e => safeEvidenceUrl(e.url) && e.notes?.trim())) {
      throw new Error('Brand aliases require reviewer, date and HTTPS evidence notes.');
    }
    const canonical = brandToken(entry.canonical);
    if (!canonical || !Array.isArray(entry.aliases) || !entry.aliases.length) throw new Error('Invalid brand alias entry.');
    for (const name of [entry.canonical,...entry.aliases]) {
      const alias=brandToken(name);
      if(!alias)throw new Error('Empty brand alias.');
      if(aliases.has(alias)&&aliases.get(alias)!==canonical) throw new Error(`Ambiguous brand alias: ${alias}`);
      aliases.set(alias,canonical);
    }
  }
  // Forbid alias chains/cycles that could split one identity across keys.
  for(const target of aliases.values()) if(aliases.get(target)!==target)throw new Error('Brand aliases must point directly to one canonical brand.');
  return value => { const key=brandToken(value);return aliases.get(key)??key; };
}
export const normalizeBrand = createBrandNormalizer(reviewedBrandAliases);

// Explicit contradictory attributes block matching, even when a feed reuses a GTIN.
// An absent attribute is unknown; it is not assumed to mean "regular".
export function productVariant(value) {
  const name=normalizeName(typeof value==='string'?value:value.name??value.matched_product);
  const result={};
  if(/\bseedless\b/.test(name))result.seeds='seedless';
  if(/\b(with seeds|seeded)\b/.test(name))result.seeds='seeded';
  if(/\bextra crunchy\b/.test(name))result.texture='extra_crunchy';
  else if(/\bcrunchy\b/.test(name))result.texture='crunchy';
  else if(/\b(smooth|creamy)\b/.test(name))result.texture='smooth';
  if(/\b(no sugar added|no added sugar)\b/.test(name))result.sugar='no_added_sugar';
  else if(/\bsugar free\b/.test(name))result.sugar='sugar_free';
  else if(/\b(regular sugar|with added sugar)\b/.test(name))result.sugar='added_sugar';
  const flavours=['strawberry','raspberry','blueberry','apricot','grape','orange','chocolate','vanilla'];
  const found=flavours.filter(f=>new RegExp(`\\b${f}\\b`).test(name));
  if(found.length)result.flavour=found.sort().join('+');
  const fat=name.match(/\b(\d+(?:\.\d+)?)\s*%/);
  if(fat)result.fat=String(Number(fat[1]));
  if(/\bnon organic\b/.test(name))result.organic='non_organic';
  else if(/\borganic\b/.test(name))result.organic='organic';
  if (typeof value==='object'&&value.purchaseUnit==='weight') {
    const size=name.match(/\b(extra large|jumbo|large|medium|small)\b/);
    if(size)result.produceSize=size[1];
  }
  return result;
}
export function variantConflicts(left,right) {
  const a=productVariant(left),b=productVariant(right);
  return Object.keys(a).filter(key=>b[key]!==undefined&&a[key]!==b[key]);
}
