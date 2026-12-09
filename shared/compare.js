import { diagnoseMissing } from './match-diagnostics.js';
import { priceReasons, packageTotal, allocatePackageTotals } from './offer-eligibility.js';
import { readReportedBarcode, variantConflicts } from './product-identity.js';
// Shared by the browser and server. No API requests are made here.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
import { getComparisonKey } from './product-matching.js';
import { normalizeText as text } from './product-identity.js';
export { getComparisonKey } from './product-matching.js';

export function validateBasket(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) {
    throw new Error('Add between 1 and 50 products.');
  }
  const seen = new Set();
  for (const item of items) {
    if (!item || !Number.isSafeInteger(item.productId) ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 ||
        item.quantity > 99 || seen.has(item.productId)) {
      throw new Error('Each product needs a unique ID and a quantity from 1 to 99.');
    }
    seen.add(item.productId);
  }
  return items;
}

export function compareBasket(items, products, stores, prices, {
  now = Date.now(), postalCode = null, observations = [], searchCoverage = [],
} = {}) {
  validateBasket(items);
  const isReal = products.some(product => product.retailer);
  if (isReal) stores = stores.filter(store => store.active !== false);
  const productMap = new Map(products.map(product => [product.id, product]));
  const storeMap = new Map(stores.map(store => [store.id, store]));
  if (items.some(item => !productMap.has(item.productId))) {
    throw new Error('The basket contains an unknown product. Remove it or search for it again.');
  }
  const area = value => text(value).replace(/\s/g, '');
  const selectedAreas = new Set(items.map(item => area(productMap.get(item.productId).postalCode)));
  if (isReal && (selectedAreas.size !== 1 || selectedAreas.has('') ||
      (postalCode && !selectedAreas.has(area(postalCode))))) {
    throw new Error('The basket contains products from a different or unknown postal code.');
  }
  const selectedArea = isReal ? [...selectedAreas][0] : null;
  const conflictedBarcodes=new Set();
  const byBarcode=new Map();
  for(const product of [...products,...observations]){
    if(area(product.postalCode)!==selectedArea)continue;
    const collected=Date.parse(product.fetchedAt??product.observedAt);
    if(Number.isFinite(collected)&&(now-collected>MAX_AGE_MS||collected>now+300000))continue;
    const barcode=readReportedBarcode(product).reportedBarcode;
    if(!barcode)continue;
    const group=byBarcode.get(barcode)??[];
    if(group.some(p=>variantConflicts(p,product).length))conflictedBarcodes.add(barcode);
    group.push(product);byBarcode.set(barcode,group);
  }
  const newest = new Map();
  for (const price of prices) {
    const product = productMap.get(price.productId);
    if (!product || !storeMap.has(price.storeId) ||
        !Number.isSafeInteger(price.cents) || price.cents <= 0 ||
        product.provisional || price.provisional) continue;
    if (isReal) {
      if(priceReasons(price,product,{now,postalCode:selectedArea,storeId:price.storeId}).length)continue;
      const latest=observations.filter(row=>row.id===product.id&&row.storeId===price.storeId).sort((a,b)=>Date.parse(b.recordedAt??b.observedAt)-Date.parse(a.recordedAt??a.observedAt))[0];
      if(latest&&Date.parse(latest.recordedAt??latest.observedAt)>=Date.parse(price.updatedAt)&&latest.priceEligibility?.eligible===false)continue;
      const date = Date.parse(price.updatedAt);
      if (product.storeId !== price.storeId || area(product.postalCode) !== selectedArea ||
          area(price.postalCode) !== selectedArea || !Number.isFinite(date) ||
          now - date > MAX_AGE_MS || date > now + 300000) continue;
    }
    const id = `${price.productId}:${price.storeId}`;
    const previous = newest.get(id);
    if (!previous || Date.parse(price.updatedAt) > Date.parse(previous.updatedAt)) {
      newest.set(id, price);
    }
  }
  const offerGroups = new Map();
  for (const price of newest.values()) {
    const product = productMap.get(price.productId);
    // Recompute from evidence, including for old caches. Never trust a supplied key.
    const key = getComparisonKey(product);
    if (!offerGroups.has(key)) offerGroups.set(key, []);
    offerGroups.get(key).push({ ...price, matchedProductId: product.id,
      matchedName: product.name, size: product.size });
  }
  const groupQuantities = new Map();
  for (const item of items) {
    const key = getComparisonKey(productMap.get(item.productId));
    groupQuantities.set(key, (groupQuantities.get(key) ?? 0) + item.quantity);
  }
  const purchaseQuantity = item => groupQuantities.get(getComparisonKey(productMap.get(item.productId)));
  function offersFor(item) {
    const selected=productMap.get(item.productId);
    return (offerGroups.get(getComparisonKey(selected))??[]).filter(offer=>{
      const candidate=productMap.get(offer.matchedProductId);
      const barcode=readReportedBarcode(candidate).reportedBarcode;
      return candidate.id===selected.id || (!variantConflicts(selected,candidate).length&&!conflictedBarcodes.has(barcode));
    }).filter(offer=>!isReal||!priceReasons(offer,productMap.get(offer.matchedProductId),{now,postalCode:selectedArea,storeId:offer.storeId,quantity:purchaseQuantity(item)}).length);
  }
  function lineFor(item, offer, store=null) {
    const product = productMap.get(item.productId);
    const subtotalCents = offer ? packageTotal(offer, item.quantity) : null;
    if (subtotalCents !== null && !Number.isSafeInteger(subtotalCents)) {
      throw new Error('The basket total is too large.');
    }
    const reason=!offer&&store&&isReal?diagnoseMissing(product,store,{products,prices,observations,searchCoverage,now,quantity:purchaseQuantity(item),conflictedBarcodes}):null;
    return { ...(reason??{}), productId: item.productId, name: product.name, size: product.size,
      quantity: item.quantity, matchedProductId: offer?.matchedProductId ?? null,
      matchedName: offer?.matchedName ?? null, cents: offer?.cents ?? null,
      subtotalCents, promotionLabel: offer?.multibuy?.label ?? null, source: offer?.source ?? null, updatedAt: offer?.updatedAt ?? null };
  }
  function sum(lines) {
    const total = lines.reduce((value, line) => value + (line.subtotalCents ?? 0), 0);
    if (!Number.isSafeInteger(total)) throw new Error('The basket total is too large.');
    return total;
  }
  function reprice(lines, storeId = null) {
    const entries = lines.flatMap((line, index) => {
      const price = newest.get(`${line.matchedProductId}:${line.storeId ?? storeId}`);
      return line.cents != null && price ? [{key:index, price, quantity:line.quantity}] : [];
    });
    const totals = allocatePackageTotals(entries);
    return lines.map((line,index) => {
      if (!totals.has(index)) return line;
      const subtotalCents = totals.get(index);
      return subtotalCents === null
        ? {...line, cents:null, subtotalCents:null, reasonCode:'quantity_condition', reasonText:'The combined package quantity exceeds this offer’s conditions.'}
        : {...line, subtotalCents};
    });
  }
  const sortOffers = quantity => (a, b) => packageTotal(a, quantity) - packageTotal(b, quantity) ||
    a.storeId - b.storeId || a.matchedProductId - b.matchedProductId;
  const storeResults = stores.map(store => {
    const lines = reprice(items.map(item => lineFor(item,
      offersFor(item).filter(offer => offer.storeId === store.id).sort(sortOffers(purchaseQuantity(item)))[0],store)), store.id);
    const missing = lines.filter(line => line.cents === null).map(line => `${line.name} (${line.size ?? 'package'})`);
    const complete = missing.length === 0;
    const subtotalCents = sum(lines);
    return { storeId: store.id, name: store.name,
      chainName: store.chainName ?? store.name.split(' · ')[0],
      branchName: store.branchName ?? store.name.split(' · ').slice(1).join(' · '),
      address: store.address ?? null, distanceKm: store.distanceKm ?? null,
      complete, missing, lines,
      subtotalCents, totalCents: complete ? subtotalCents : null };
  });
  const complete = storeResults.filter(store => store.complete)
    .sort((a, b) => a.subtotalCents - b.subtotalCents || a.name.localeCompare(b.name));
  const best = complete[0] ?? null;
  const bestSingleStoreIds = best ? complete.filter(store =>
    store.subtotalCents === best.subtotalCents).map(store => store.storeId) : [];
  const splitLines = reprice(items.map(item => {
    const offers = [...offersFor(item)].sort(sortOffers(purchaseQuantity(item)));
    const offer = offers[0];
    return { ...lineFor(item, offer), storeId: offer?.storeId ?? null,
      storeName: storeMap.get(offer?.storeId)?.name ?? null,
      tiedStoreIds: offer ? [...new Set(offers.filter(candidate => packageTotal(candidate,purchaseQuantity(item)) === packageTotal(offer,purchaseQuantity(item)))
        .map(candidate => candidate.storeId))] : [] };
  }));
  const splitComplete = splitLines.every(line => line.cents !== null);
  const splitCents = splitComplete ? sum(splitLines) : null;
  return { stores: storeResults, bestSingleStoreId: best?.storeId ?? null,
    bestSingleStoreIds, tied: bestSingleStoreIds.length > 1,
    split: { complete: splitComplete, lines: splitLines, totalCents: splitCents,
      savingsCents: best && splitComplete ? best.subtotalCents - splitCents : null,
      storeCount: new Set(splitLines.filter(line => line.storeId !== null).map(line => line.storeId)).size } };
}

// Use this entry point when the complete catalog (including diagnostics) is available.
export function compareCatalogBasket(items,catalog,options={}) {
  return compareBasket(items,catalog.products,catalog.stores,catalog.prices,{
    postalCode:catalog.postalCode,observations:catalog.observations??[],searchCoverage:catalog.searchCoverage??[],...options,
  });
}
