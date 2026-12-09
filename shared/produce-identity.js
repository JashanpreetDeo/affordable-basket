import { normalizeArea, normalizeName, readManufacturerBrand } from './product-identity.js';
import { isWeightProduct, isWeightRow } from './weight-pricing.js';

export function isFreshProduce(product) {
  const path = normalizeName(product.categoryPath ?? product.category_path ?? product.category ?? '');
  return /\b(fruit|fruits|vegetable|vegetables|produce)\b/.test(path) &&
    !/\b(frozen|canned|dried|prepared|juice|salad|sauce|snack)\b/.test(path) &&
    !/\b(frozen|canned|dried|juice|sauce|salad|slices|sliced|dip|diced|chopped|puree)\b/.test(normalizeName(product.name));
}
export function readProducePlu(row) {
  if (!isWeightRow(row) || !isFreshProduce(row)) return {reportedPlu:null,pluStatus:'missing'};
  // A short reported UPC is a PLU here. A zero-padded/generated GTIN is not evidence.
  const values = [row.plu, row.upc, ...(Array.isArray(row.upcs)?row.upcs:[])]
    .filter(value => typeof value === 'string' && /^(?:[34]\d{3}|9[34]\d{3})$/.test(value.trim()))
    .map(value => value.trim());
  const unique = [...new Set(values)];
  return {reportedPlu:unique.length===1?unique[0]:null,pluStatus:unique.length>1?'conflicting':unique.length?'reported':'missing'};
}
export function produceDescriptor(product) {
  if (!isFreshProduce(product)) return null;
  const category = normalizeName(product.produceCategory ?? product.categoryName ?? product.category_name ??
    String(product.categoryPath ?? product.category_path ?? product.category ?? '').split(/>|\//).at(-1)).replace(/s$/,'');
  if (!category || category.length > 80 || /^(?:fresh )?(?:fruit|vegetable|produce|grocerie|food)$/.test(category)) return null;
  const remove = new Set([...category.split(' '),'fresh','each','loose','large','medium','small','organic','organics']);
  const words = normalizeName(product.name).split(' ').map(word=>word.replace(/s$/,''))
    .filter(word=>!remove.has(word)&&!remove.has(`${word}s`));
  const descriptor = [...new Set(words)].sort().join(' ');
  const brand = normalizeName(readManufacturerBrand(product));
  const genericBrand = !brand || brand.replace(/s$/,'') === category;
  return {category,descriptor,brand:genericBrand?'':brand,
    organic:/\borganics?\b/.test(normalizeName(product.name)) || /^9/.test(product.reportedPlu ?? '')};
}
export function produceComparisonKey(product) {
  if (!isWeightProduct(product) || product.pluStatus !== 'reported' ||
      !/^(?:[34]\d{3}|9[34]\d{3})$/.test(product.reportedPlu ?? '')) return null;
  const details = produceDescriptor(product);
  if (!details || (details.organic && !product.reportedPlu.startsWith('9'))) return null;
  return JSON.stringify(['reported-produce-v1',normalizeArea(product.postalCode),product.reportedPlu,
    details.category,details.descriptor,details.organic,details.brand]);
}
