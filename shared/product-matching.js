import { reviewedProductMatches } from './reviewed-product-matches.js';
import { isWeightProduct } from './weight-pricing.js';
import { produceComparisonKey } from './produce-identity.js';
import {
  normalizeText, normalizeName, normalizeArea, normalizePackage, normalizeGtin,
  readReportedBarcode, readManufacturerBrand, validSource, normalizeBrand, variantConflicts, safeEvidenceUrl,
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
  if (brand && normalizeBrand(brand) !== normalizeBrand(entry.manufacturerBrand)) return false;
  if (requireBrand && !brand) return false;
  return variantConflicts(product, { name: entry.name }).length === 0 && normalizePackage(product.size) !== null &&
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
  if (!retailer || !id || !area || !validSource(product.sourceUrl, retailer, id)) return separate;
  if (isWeightProduct(product)) {
    const key = produceComparisonKey(product);
    return key ? {key,method:'reported-produce',canonicalId:null,manufacturerBrand:readManufacturerBrand(product)} : separate;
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
  // Manufacturer barcode plus brand and exact package (including pack count).
  // Different postal areas never share a comparison group.
  const reported = readReportedBarcode(product);
  const manufacturer = readManufacturerBrand(product);
  const packageKey = normalizePackage(product.size);
  if (['invalid', 'conflicting'].includes(reported.barcodeStatus)) return separate;
  if (reported.reportedBarcode && manufacturer && packageKey &&
      validSource(product.sourceUrl, retailer, id)) {
    return {
      key: JSON.stringify(['reported-gtin-v1', area, reported.reportedBarcode,
        normalizeBrand(manufacturer), packageKey]),
      method: 'reported-barcode', canonicalId: reported.reportedBarcode,
      manufacturerBrand: manufacturer,
    };
  }
  // Keep the previously checked No Frills / Superstore catalog rule.
  // Names, package, shared ID and the actual catalog image must agree.
  if (!sharedCatalogRetailers.has(retailer)) return separate;
  const name = normalizeText(product.name);
  const size = normalizePackage(product.size);
  if (!name || !size) return separate;
  try {
    const image = new URL(product.imageUrl);
    if (image.protocol !== 'https:' || image.hostname !== 'digital.loblaws.ca' ||
        image.username || image.password || !image.pathname.startsWith(`/PCX/${id}/`)) return separate;
    return {
      key: JSON.stringify(['shared-catalog-v2', area, id, name, size,
        image.origin + image.pathname, normalizeBrand(readManufacturerBrand(product)), barcode.reportedBarcode]),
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

// Explain a candidate without ever converting name similarity into a confirmed match.
export function explainIdentity(left,right) {
  if(left.id===right.id)return {matched:true,reasonCodes:[]};
  if (isWeightProduct(left) || isWeightProduct(right)) {
    const codes = [];
    if (normalizeArea(left.postalCode)!==normalizeArea(right.postalCode)) codes.push('different_area');
    if (isWeightProduct(left)!==isWeightProduct(right)) codes.push('purchase_unit_mismatch');
    if (variantConflicts(left,right).length) codes.push('variant_conflict');
    const same=getComparisonKey(left)===getComparisonKey(right);
    if (!same) codes.push('produce_identity_unconfirmed');
    return {matched:same&&codes.length===0,reasonCodes:codes};
  }
  const codes=[];
  if(normalizeArea(left.postalCode)!==normalizeArea(right.postalCode))codes.push('different_area');
  if(variantConflicts(left,right).length)codes.push('variant_conflict');
  const a=readReportedBarcode(left), b=readReportedBarcode(right);
  if(a.barcodeStatus==='invalid'||b.barcodeStatus==='invalid')codes.push('barcode_invalid');
  if(a.barcodeStatus==='conflicting'||b.barcodeStatus==='conflicting')codes.push('barcode_conflicting');
  if(!validSource(left.sourceUrl,normalizeText(left.retailer),left.retailerProductId)||
     !validSource(right.sourceUrl,normalizeText(right.retailer),right.retailerProductId))codes.push('source_invalid');
  const same=getComparisonKey(left)===getComparisonKey(right);
  if(!same){
    if(a.reportedBarcode&&b.reportedBarcode&&a.reportedBarcode!==b.reportedBarcode)codes.push('barcode_different');
    if(a.barcodeStatus==='missing'||b.barcodeStatus==='missing')codes.push('barcode_missing');
    const ab=readManufacturerBrand(left),bb=readManufacturerBrand(right);
    if(!ab||!bb)codes.push('brand_missing');
    else if(normalizeBrand(ab)!==normalizeBrand(bb))codes.push('brand_mismatch');
    const as=normalizePackage(left.size),bs=normalizePackage(right.size);
    if(!as||!bs)codes.push('package_unknown');
    else if(as!==bs)codes.push('package_mismatch');
    codes.push('review_needed');
  }
  return {matched:same&&codes.length===0,reasonCodes:[...new Set(codes)]};
}

export function validateReviewedMatches(entries) {
  const ids=new Set(), members=new Set(), barcodes=new Map();
  for(const entry of entries){
    if(entry.reviewed!==true)continue;
    if(!entry.id||ids.has(entry.id)||!entry.reviewedBy?.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewedAt??'')||
       !entry.notes?.trim()||!entry.name?.trim()||!Array.isArray(entry.names)||!entry.names.length||!entry.names.every(n=>typeof n==='string'&&n.trim())||!normalizePackage(entry.packageSize)||!normalizeBrand(entry.manufacturerBrand)||
       !Array.isArray(entry.members)||!entry.members.length||!Array.isArray(entry.barcodes)||!entry.barcodes.length)throw new Error('Invalid reviewed product mapping.');
    ids.add(entry.id);
    for(const item of entry.barcodes){
      const barcode=normalizeGtin(item.value);
      if(!barcode||!safeEvidenceUrl(item.sourceUrl)||!item.notes?.trim()||barcodes.has(barcode)&&barcodes.get(barcode)!==entry.id)throw new Error('Invalid or ambiguous mapping barcode evidence.');
      barcodes.set(barcode,entry.id);
    }
    for(const item of entry.members){
      const key=`${item.retailer}:${item.productId}`;
      if(members.has(key)||!validSource(item.sourceUrl,item.retailer,item.productId)||!Array.isArray(item.names)||!item.names.length||!item.names.every(n=>typeof n==='string'&&n.trim()))throw new Error('Invalid or ambiguous retailer mapping evidence.');
      members.add(key);
    }
  }
  return true;
}
validateReviewedMatches(reviewedProductMatches);
