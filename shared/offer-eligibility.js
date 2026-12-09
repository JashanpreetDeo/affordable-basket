import { isWeightRow, isWeightProduct, readWeightPrice, validWeightRate, validWeight, weightTotal } from './weight-pricing.js';
// Product identity is independent of price and promotion eligibility.
export const MAX_PRICE_AGE_MS = 24 * 60 * 60 * 1000;
export const PRICING_RULES_VERSION = 3;
// Current service area. Adapters can supply each branch's IANA time zone.
export const DEFAULT_STORE_TIME_ZONE = 'America/Vancouver';
const MAX_PURCHASE_QUANTITY = 50 * 99;

export function toCents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && Math.abs(value * 100 - cents) < 0.000001 ? cents : null;
}
function validDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}
function localMidnight(day, timeZone, followingDay) {
  if (!validDate(day)) return NaN;
  const date = new Date(`${day}T00:00:00Z`);
  if (followingDay) date.setUTCDate(date.getUTCDate() + 1);
  const target = date.getTime();
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    let instant = target;
    for (let attempt = 0; attempt < 6; attempt++) {
      const fields = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(p => [p.type, p.value]));
      const local = Date.UTC(+fields.year, +fields.month - 1, +fields.day, +fields.hour, +fields.minute, +fields.second);
      const correction = target - local;
      instant += correction;
      if (correction === 0) return instant;
    }
  } catch { /* Unknown time zones do not become guessed deadlines. */ }
  return NaN;
}
function offerTime(value, timeZone, followingDay) {
  if (typeof value !== 'string') return NaN;
  if (validDate(value)) return localMidnight(value, timeZone, followingDay);
  if (!validDate(value.slice(0, 10)) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return NaN;
  return Date.parse(value);
}
// Date-only end dates include that whole local calendar day.
export function offerDeadline(value, timeZone = DEFAULT_STORE_TIME_ZONE) {
  return offerTime(value, timeZone, true);
}
export function offerStart(value, timeZone = DEFAULT_STORE_TIME_ZONE) {
  return offerTime(value, timeZone, false);
}

// Only an entire, unqualified N-for-$total expression is supported.
// Membership, mix-and-match, BOGO, weight pricing and extra conditions are not inferred.
export function parseMultibuy(value) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  const match = text.match(/^([1-9]\d?)\s+for\s+\$\s*(\d+(?:\.\d{1,2})?)$/i);
  if (!match) return null;
  const quantity = Number(match[1]);
  const totalCents = toCents(Number(match[2]));
  if (quantity < 2 || quantity > 99 || totalCents === null) return null;
  return { quantity, totalCents, label: `${quantity} for $${(totalCents / 100).toFixed(2)}`, repeat: true };
}
function validMultibuy(offer, unitCents) {
  return offer != null && Number.isSafeInteger(offer.quantity) && offer.quantity >= 2 && offer.quantity <= 99 &&
    Number.isSafeInteger(offer.totalCents) && offer.totalCents > 0 &&
    Number.isSafeInteger(unitCents * offer.quantity) && offer.totalCents < unitCents * offer.quantity &&
    (offer.repeat === true || offer.maxBundles === 1);
}

export function priceReasons(price, product, {
  now = Date.now(), postalCode = null, storeId = null, quantity = 1, weightGrams,
} = {}) {
  if (!price) return ['price_missing'];
  const reasons = [];
  const area = value => String(value ?? '').replace(/\s/g, '').toUpperCase();
  if (product?.provisional || price.provisional) reasons.push('search_in_progress');
  if (postalCode && (area(product?.postalCode) !== area(postalCode) || area(price.postalCode) !== area(postalCode))) reasons.push('different_area');
  if (storeId != null && (price.storeId !== storeId || product?.storeId !== storeId)) reasons.push('different_branch');
  if (!Number.isSafeInteger(price.cents) || price.cents <= 0) reasons.push('price_invalid');
  const weighted = price.pricingBasis === 'weight';
  if (weighted && (!validWeightRate(price.weightRate) || price.cents !== weightTotal(price.weightRate,1000))) reasons.push('weight_price_invalid');
  if (product && isWeightProduct(product) !== weighted) reasons.push('purchase_unit_mismatch');
  if (weightGrams !== undefined && (!weighted || !Number.isSafeInteger(weightGrams) || weightGrams < 1 || weightGrams > 50*100_000)) reasons.push('weight_invalid');
  if (weighted && (price.multibuy != null || price.maxQuantity != null)) reasons.push('quantity_condition');
  const timestamp = typeof price.updatedAt === 'string' ? Date.parse(price.updatedAt) : NaN;
  if (!Number.isFinite(timestamp)) reasons.push('timestamp_invalid');
  else if (timestamp > now + 300000) reasons.push('timestamp_future');
  else if (now - timestamp > MAX_PRICE_AGE_MS) reasons.push('price_expired');
  if (price.validUntil != null) {
    const until = offerDeadline(price.validUntil, price.timeZone);
    if (!Number.isFinite(until) || until <= now) reasons.push('offer_expired');
  }
  if (price.validFrom != null) {
    const starts = offerStart(price.validFrom, price.timeZone);
    if (!Number.isFinite(starts) || starts > now) reasons.push('offer_not_started');
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_PURCHASE_QUANTITY) reasons.push('quantity_condition');
  if (price.maxQuantity != null && (!Number.isSafeInteger(price.maxQuantity) || price.maxQuantity < 1 || quantity > price.maxQuantity)) reasons.push('quantity_condition');
  if (price.multibuy != null && !validMultibuy(price.multibuy, price.cents)) reasons.push('promotion_unconfirmed');
  if (price.eligible === false) reasons.push(...(price.reasonCodes ?? ['price_unconfirmed']));
  return [...new Set(reasons)];
}

function purchaseLimit(value) {
  if (value == null || value === '') return null;
  if (Number.isSafeInteger(value) && value > 0 && value <= MAX_PURCHASE_QUANTITY) return value;
  if (typeof value !== 'string') return NaN;
  const match = value.trim().match(/^(?:limit\s+)?([1-9]\d{0,3})$/i);
  return match && Number(match[1]) <= MAX_PURCHASE_QUANTITY ? Number(match[1]) : NaN;
}
function plainDiscount(text, unitCents, regularCents) {
  if (typeof text !== 'string' || regularCents == null || unitCents == null) return false;
  const match = text.trim().match(/^SAVE\s+\$(\d+(?:\.\d{1,2})?)$/i);
  return Boolean(match && regularCents - unitCents === toCents(Number(match[1])));
}
export function evaluateRowPrice(row, now = Date.now()) {
  const reasons = [];
  const cents = toCents(row.price);
  const regular = toCents(row.was_price);
  const type = String(row.deal_type ?? '').trim().toUpperCase();
  const sale = row.is_on_sale === true;
  const timeZone = row.timeZone ?? row.location_time_zone ?? row.location_timezone ?? DEFAULT_STORE_TIME_ZONE;
  const currentModel = row.pricingModel === 'retailer-current-price-v1';
  const separateLoyaltyPrice = currentModel && row.pricingProvider === 'loblaws';
  const weighted = isWeightRow(row);
  const weight = weighted ? readWeightPrice(row) : null;
  if (weighted) reasons.push(...weight.reasonCodes);
  else if (row.selling_type !== 'by_unit') reasons.push('selling_type_unknown');
  if (row.availability !== 'in_stock') reasons.push('unavailable');
  if (!weighted && cents === null) reasons.push('price_invalid');
  if (row.has_loyalty_discount === true || /member|loyalty/i.test(row.price_source ?? '') ||
      (row.member_price != null && !separateLoyaltyPrice)) reasons.push('membership_offer');
  if (row.has_loyalty_discount != null && typeof row.has_loyalty_discount !== 'boolean') reasons.push('promotion_unconfirmed');
  if (row.pc_optimum_offer != null && row.pc_optimum_offer !== 'PC Optimum Points' && !separateLoyaltyPrice) reasons.push('membership_offer');
  const maxQuantity = purchaseLimit(row.purchase_limit);
  if (Number.isNaN(maxQuantity) || (type === 'LIMIT' && maxQuantity === null)) reasons.push('quantity_condition');

  const texts = [];
  for (const value of [row.multi_buy_deal, row.deal_text]) {
    if (value == null || value === '') continue;
    if (typeof value !== 'string') reasons.push('promotion_unconfirmed');
    else texts.push(value);
  }
  if (row.promotions != null) {
    if (!Array.isArray(row.promotions)) reasons.push('promotion_unconfirmed');
    else for (const value of row.promotions) {
      if (typeof value !== 'string') reasons.push('promotion_unconfirmed');
      else if (value.trim()) texts.push(value);
    }
  }
  const parsed = [];
  let unknownText = false;
  for (const text of texts) {
    const bundle = parseMultibuy(text);
    if (bundle) parsed.push(bundle);
    else if (!plainDiscount(text, cents, regular) && !(type === 'LIMIT' && purchaseLimit(text) === maxQuantity)) unknownText = true;
  }
  if (unknownText) reasons.push('promotion_unconfirmed');
  const identities = new Set(parsed.map(offer => `${offer.quantity}:${offer.totalCents}`));
  if (identities.size > 1) reasons.push('price_conflicting');
  const multibuy = parsed[0] ?? null;
  if (type && !['SALE', 'REGULAR', 'MULTI', 'LIMIT'].includes(type)) reasons.push('promotion_unconfirmed');
  if ((type === 'MULTI' || (row.multi_buy_deal != null && row.multi_buy_deal !== '' && !plainDiscount(row.multi_buy_deal, cents, regular))) && !multibuy) reasons.push('multibuy_offer');
  if (multibuy && (!currentModel || !validMultibuy(multibuy, cents))) reasons.push('promotion_unconfirmed');
  // Package-count deals and limits cannot be applied to kilograms without their own terms.
  if (weighted && (multibuy || maxQuantity != null || type === 'MULTI' || type === 'LIMIT')) reasons.push('quantity_condition');
  if (row.is_on_sale !== true && row.is_on_sale !== false) reasons.push('price_unconfirmed');
  if (sale) {
    if (!currentModel && (toCents(row.sale_price) !== cents || regular === null)) reasons.push('price_unconfirmed');
    if (row.sale_price != null && toCents(row.sale_price) !== cents) reasons.push('price_conflicting');
    if (row.was_price != null && (regular === null || regular <= cents)) reasons.push('price_conflicting');
  } else if (row.sale_price != null) reasons.push('price_conflicting');

  let validUntil = null;
  let validFrom = null;
  // Convert deadlines once on the server, preserving exact instants in the cache.
  if (sale || multibuy) {
    const ends = [row.sale_ends_at, row.sale_ends, row.deal_ends].filter(value => value != null && value !== '');
    const instants = ends.map(value => offerDeadline(value, timeZone));
    if (instants.some(value => !Number.isFinite(value))) reasons.push('offer_expired');
    else if (instants.length) validUntil = new Date(Math.min(...instants)).toISOString();
    // A multibuy needs a known end date; do not invent an indefinitely valid deal.
    else if (multibuy) reasons.push('promotion_unconfirmed');
    if (row.sale_starts_at != null) {
      const start = offerStart(row.sale_starts_at, timeZone);
      if (!Number.isFinite(start)) reasons.push('offer_not_started');
      else validFrom = new Date(start).toISOString();
    }
  }
  const weightCents = weighted ? weightTotal(weight.weightRate,1000) : null;
  const value = { cents:weighted ? weightCents : cents, updatedAt: row.scraped_at, validUntil, validFrom, timeZone, maxQuantity, multibuy,
    ...(weighted ? {pricingBasis:'weight',weightRate:weight.weightRate,estimated:true} : {}) };
  reasons.push(...priceReasons(value, null, { now }));
  return {
    ...value, eligible: reasons.length === 0, reasonCodes: [...new Set(reasons)],
    regularCents: weighted ? (sale && weight.regularWeightRate && weightTotal(weight.regularWeightRate,1000)>weightCents ? weightTotal(weight.regularWeightRate,1000) : null) : sale && regular > cents ? regular : null,
    isOnSale: sale, pricingRulesVersion: PRICING_RULES_VERSION,
  };
}

// All totals use integer cents. Bundles are only made from the SAME package at ONE branch.
export function packageTotal(price, quantity, weightGrams) {
  if (price?.pricingBasis === 'weight') {
    if (quantity !== 1 || !Number.isSafeInteger(weightGrams) || weightGrams < 1 || weightGrams > 50*100_000 ||
        price.multibuy != null || price.maxQuantity != null) return null;
    return weightTotal(price.weightRate,weightGrams);
  }
  if (weightGrams !== undefined) return null;
  if (!price || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_PURCHASE_QUANTITY ||
      !Number.isSafeInteger(price.cents) || price.cents <= 0) return null;
  if (price.maxQuantity != null && (!Number.isSafeInteger(price.maxQuantity) || quantity > price.maxQuantity)) return null;
  const base = price.cents * quantity;
  if (!Number.isSafeInteger(base)) return null;
  if (price.multibuy == null) return base;
  if (!validMultibuy(price.multibuy, price.cents)) return null;
  const offer = price.multibuy;
  const bundles = offer.repeat === true ? Math.floor(quantity / offer.quantity) : Math.min(1, Math.floor(quantity / offer.quantity));
  return bundles * offer.totalCents + (quantity - bundles * offer.quantity) * price.cents;
}

// Allocate a combined SKU purchase back to basket rows without duplicating its discount.
export function allocatePackageTotals(entries) {
  const result = new Map();
  const groups = new Map();
  for (const entry of entries) {
    const key = JSON.stringify([entry.price.storeId, entry.price.productId]);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const weighted = group[0].price.pricingBasis === 'weight';
    const invalid = group.some(entry => weighted ? entry.quantity!==1 || !validWeight(entry.weightGrams) : entry.weightGrams!==undefined);
    const quantity = group.reduce((sum, entry) => sum + (weighted ? entry.weightGrams : entry.quantity), 0);
    const total = invalid ? null : packageTotal(group[0].price, weighted ? 1 : quantity, weighted ? quantity : undefined);
    if (total === null) { for (const entry of group) result.set(entry.key, null); continue; }
    const parts = group.map(entry => {
      const scaled = BigInt(total) * BigInt(weighted ? entry.weightGrams : entry.quantity);
      return { entry, cents: Number(scaled / BigInt(quantity)), remainder: scaled % BigInt(quantity) };
    });
    let leftover = total - parts.reduce((sum, part) => sum + part.cents, 0);
    parts.sort((a, b) => a.remainder === b.remainder ? String(a.entry.key).localeCompare(String(b.entry.key)) : a.remainder > b.remainder ? -1 : 1);
    for (const part of parts) {
      result.set(part.entry.key, part.cents + (leftover-- > 0 ? 1 : 0));
    }
  }
  return result;
}
