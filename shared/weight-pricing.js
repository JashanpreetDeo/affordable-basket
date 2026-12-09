// Purchase targets are whole grams. Never derive a charge from an average piece weight.
export const MAX_WEIGHT_GRAMS = 100_000;
export const DEFAULT_WEIGHT_GRAMS = 1_000;
export const WEIGHT_STEP_GRAMS = 250;
const massUnits = {g:1, kg:1000, lb:453.59237, oz:28.349523125};
const unitAliases = {gram:'g',grams:'g',kilogram:'kg',kilograms:'kg',lbs:'lb',pound:'lb',pounds:'lb',ounce:'oz',ounces:'oz'};
const normalizedUnit = value => {
  const unit = typeof value === 'string' ? value.toLowerCase().trim() : '';
  return unitAliases[unit] ?? unit;
};
function cents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const amount = Math.round(value*100);
  return Number.isSafeInteger(amount) && Math.abs(amount-value*100)<0.000001 ? amount : null;
}
export const isWeightRow = row => ['by_weight','by_unit_average_weight'].includes(row?.selling_type);
export const isWeightProduct = product => product?.purchaseUnit === 'weight';
export const validWeight = grams => Number.isSafeInteger(grams) && grams >= 1 && grams <= MAX_WEIGHT_GRAMS;
export function validBasketAmount(item) {
  return Boolean(item && Number.isSafeInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 99 &&
    (item.weightGrams === undefined || (item.quantity === 1 && validWeight(item.weightGrams))));
}
export function amountFitsProduct(item, product) {
  return validBasketAmount(item) && (isWeightProduct(product) ? validWeight(item.weightGrams) : item.weightGrams === undefined);
}
function mass(quantity, unit) {
  const normalized = normalizedUnit(unit);
  if (!(normalized in massUnits) || typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return null;
  const grams = quantity*massUnits[normalized];
  return Number.isFinite(grams) && grams > 0 && grams <= 1_000_000 ? Number(grams.toFixed(9)) : null;
}
function rate(value, quantity, unit) {
  const amount = cents(value), grams = mass(quantity,unit);
  return amount !== null && grams !== null ? {cents:amount, grams, quantity, unit:normalizedUnit(unit)} : null;
}
export function validWeightRate(value) {
  return Boolean(value && Number.isSafeInteger(value.cents) && value.cents > 0 && value.cents <= 100_000_000 &&
    Number.isFinite(value.grams) && value.grams > 0 && value.grams <= 1_000_000 &&
    Math.abs(value.grams*1e9-Math.round(value.grams*1e9)) < 0.01);
}
// Exact rational calculation, rounded to cents once after summing the requested weight.
export function weightTotal(value, grams) {
  if (!validWeightRate(value) || !Number.isSafeInteger(grams) || grams < 1 || grams > MAX_WEIGHT_GRAMS*50) return null;
  const denominator = BigInt(Math.round(value.grams*1e9));
  if (denominator < 1n) return null;
  const numerator = BigInt(value.cents)*BigInt(grams)*1_000_000_000n;
  const total = Number((numerator+denominator/2n)/denominator);
  return Number.isSafeInteger(total) ? total : null;
}
export function readWeightPrice(row) {
  if (!isWeightRow(row)) return {weightRate:null, reasonCodes:[]};
  const candidates = [];
  const failures = [];
  const add = (present, value, quantity, unit) => {
    if (!present) return;
    const parsed = rate(value,quantity,unit);
    if (parsed) candidates.push(parsed); else failures.push('weight_price_invalid');
  };
  // Save-On-Foods' billing rate is more precise than its rounded /100g display.
  const pricingUnit = String(row.pricing_unit ?? '').trim().match(/^(?:(\d+(?:\.\d+)?)\s*)?(g|kg|lb|lbs|oz)$/i);
  if (row.pricing_unit_price != null && pricingUnit) add(true,row.pricing_unit_price,Number(pricingUnit[1]??1),pricingUnit[2]);
  const parsed = row.parsed_unit_price;
  if (parsed != null) add(true,parsed.value ?? parsed.price,parsed.quantity,parsed.unit);
  // price may be an average /ea even when selling_type says by_weight.
  // Only interpret it as a rate if its own unit explicitly names a mass.
  const priceUnit = String(row.price_unit ?? '').trim().match(/^(?:(\d+(?:\.\d+)?)\s*)?(g|kg|lb|lbs|oz)$/i);
  if (priceUnit) add(true,row.price,Number(priceUnit[1]??1),priceUnit[2]);
  if (Array.isArray(row.comparison_prices)) for (const other of row.comparison_prices) add(true,other.value ?? other.price,other.quantity,other.unit);
  if (!candidates.length) failures.push('weight_price_missing');
  const primary = candidates[0] ?? null;
  if (primary) for (const other of candidates.slice(1)) {
    // Both quoted rates may be rounded to the nearest cent in their native units.
    const difference = Math.abs(primary.cents/primary.grams-other.cents/other.grams);
    const rounding = 0.500001/primary.grams+0.500001/other.grams;
    if (difference > rounding) failures.push('weight_price_conflicting');
  }
  const regular = pricingUnit && row.was_pricing_unit_price != null
    ? rate(row.was_pricing_unit_price,Number(pricingUnit[1]??1),pricingUnit[2]) : null;
  return {weightRate:primary, regularWeightRate:regular, reasonCodes:[...new Set(failures)]};
}
export function formatWeight(grams) {
  return `${Number((grams/1000).toFixed(3))} kg`;
}
export function quantityText(item) {
  return item.weightGrams !== undefined ? formatWeight(item.weightGrams) : `Quantity ${item.quantity}`;
}
export function gramsFromKg(value) {
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,3})?$/.test(text)) return null;
  const grams = Math.round(Number(text)*1000);
  return validWeight(grams) ? grams : null;
}
