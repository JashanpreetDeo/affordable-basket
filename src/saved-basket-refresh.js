import {MAX_PRICE_AGE_MS, priceReasons} from '../shared/offer-eligibility.js';
import {normalizeArea, normalizeName, normalizePackage, readManufacturerBrand} from '../shared/product-identity.js';
import {getComparisonKey} from '../shared/product-matching.js';
import {getActiveStores} from '../shared/catalog-view.js';
import {isWeightProduct, MAX_WEIGHT_GRAMS, amountFitsProduct} from '../shared/weight-pricing.js';

export function resolveSavedBasketItems(items, catalog) {
  const mapped = items.map(item => {
    if (catalog.products.some(p => p.id === item.productId)) return item;
    const original = item.snapshot;
    const size = isWeightProduct(original)?'weight':normalizePackage(original?.size);
    if (!original?.retailer || !original.retailerProductId || !Number.isSafeInteger(original.storeId) || !size) return item;
    // Restore only the same retailer SKU, branch and package. Never substitute by name.
    const candidates = catalog.products.filter(p => p.retailer === original.retailer && p.retailerProductId === original.retailerProductId &&
      p.storeId === original.storeId && (isWeightProduct(p)?'weight':normalizePackage(p.size)) === size && normalizeArea(p.postalCode) === normalizeArea(catalog.postalCode));
    return candidates.length === 1 ? {...item, productId:candidates[0].id} : item;
  });
  // A legacy ID can converge with an already-saved ID for the same SKU.
  // Combine quantities only within the basket's existing per-line limit.
  const totals = new Map();
  for (const item of mapped) totals.set(item.productId,(totals.get(item.productId)??0)+(item.weightGrams??item.quantity));
  const result = new Map();
  for (let index=0; index<mapped.length; index++) {
    const item = totals.get(mapped[index].productId)>(mapped[index].weightGrams!==undefined?MAX_WEIGHT_GRAMS:99) ? items[index] : mapped[index];
    const previous = result.get(item.productId);
    result.set(item.productId,previous?(item.weightGrams!==undefined&&previous.weightGrams!==undefined?{...previous,weightGrams:previous.weightGrams+item.weightGrams}:{...previous,quantity:previous.quantity+item.quantity}):item);
  }
  return [...result.values()];
}
export function savedItemNeedsPrices(item, catalog, now = Date.now()) {
  const product = catalog.products.find(p => p.id === item.productId);
  if (!product || !amountFitsProduct(item,product)) return true;
  const prices = catalog.prices.filter(p => p.productId === product.id && p.storeId === product.storeId)
    .sort((a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const price = prices[0];
  if (!price || priceReasons(price,product,{now,postalCode:catalog.postalCode,storeId:product.storeId,quantity:item.quantity,weightGrams:item.weightGrams}).length ||
      now-Date.parse(price.updatedAt) >= MAX_PRICE_AGE_MS) return true;
  // Also renew known equivalent packages whose prices are older at other branches.
  const key = getComparisonKey(product);
  const activeIds = new Set(getActiveStores(catalog).map(store => store.id));
  const equivalentIds = new Set(catalog.products.filter(p => activeIds.has(p.storeId) && getComparisonKey(p) === key).map(p => p.id));
  return catalog.prices.some(p => equivalentIds.has(p.productId) && now-Date.parse(p.updatedAt) >= MAX_PRICE_AGE_MS);
}
function searchFor(product) {
  if (typeof product?.name !== 'string' || !product.name.trim()) return null;
  const name = product.name.normalize('NFKC').trim().replace(/\s+/g,' ');
  const brand = readManufacturerBrand(product);
  const prefix = brand && !normalizeName(name).includes(normalizeName(brand)) ? `${brand} ` : '';
  const size = !isWeightProduct(product)&&typeof product.size === 'string' ? product.size.trim() : '';
  for (const query of [`${prefix}${name}${size?` ${size}`:''}`, `${prefix}${name}`, name]) {
    if (query.length >= 2 && query.length <= 100 && !/[\u0000-\u001F\u007F]/.test(query)) return query;
  }
  return null;
}
export function planSavedBasketRefresh(items, catalog, now = Date.now()) {
  const resolved = resolveSavedBasketItems(items,catalog);
  const queries = new Map();
  const unknown = [];
  const groups = new Set();
  for (const item of resolved) {
    if (!savedItemNeedsPrices(item,catalog,now)) continue;
    const product = catalog.products.find(p => p.id === item.productId);
    const query = searchFor(product ?? item.snapshot);
    if (!query) { unknown.push(item.productId); continue; }
    const match = product?.matchMethod && product.matchMethod !== 'unconfirmed' ? getComparisonKey(product) : null;
    if (match && groups.has(match)) continue;
    if (match) groups.add(match);
    queries.set(normalizeName(query),query);
  }
  return {items:resolved,queries:[...queries.values()],unknown};
}

// Record attempts before POST. Failed or ambiguous POSTs are never automatically retried.
// The existing backend also serializes/reuses searches and has its own cooldown.
export function createRefreshLedger(storage, clock = Date.now) {
  return {
    claim(accountId,postalCode,query) {
      const key = `affordableBasketPriceAttempt:${accountId}:${normalizeArea(postalCode)}:${normalizeName(query)}`;
      try {
        const previous = storage.getItem(key);
        const now = clock();
        if (!Number.isFinite(now)) return false;
        if (previous !== null && (!Number.isFinite(Number(previous)) || now-Number(previous) < MAX_PRICE_AGE_MS)) return false;
        storage.setItem(key,String(now));
        return storage.getItem(key) === String(now);
      } catch { return false; }
    },
  };
}
function checkAbort(signal) {
  if (signal?.aborted) { const error = new Error('Basket price update stopped.'); error.name='AbortError'; throw error; }
}
async function wait(ms,signal) {
  checkAbort(signal);
  await new Promise((resolve,reject) => {
    const timer=setTimeout(() => {signal?.removeEventListener('abort',abort);resolve();},ms);
    function abort() {clearTimeout(timer);const error=new Error('Basket price update stopped.');error.name='AbortError';reject(error);}
    signal?.addEventListener('abort',abort,{once:true});
  });
}
function validCatalog(catalog,postalCode) {
  return catalog?.mode==='apify' && Array.isArray(catalog.products) && Array.isArray(catalog.prices) && Array.isArray(catalog.stores) &&
    !catalog.provisional && normalizeArea(catalog.postalCode)===normalizeArea(postalCode);
}
async function jsonRequest(fetchImpl,url,options) {
  const response=await fetchImpl(url,options);
  let data;
  try {data=await response.json();} catch {throw new Error('The price update response could not be read.');}
  if(!response.ok) throw new Error('The price update request did not complete.');
  return data;
}
export async function refreshLoadedBasketPrices({
  accountId,postalCode,items,ledger,fetchImpl=fetch,clock=Date.now,signal,
  onCatalog=()=>{},onPending=()=>{},onStatus=()=>{},pause=wait,
}) {
  if (!accountId) throw new Error('Load a basket from your signed-in account first.');
  checkAbort(signal);
  // Re-read shared server data first: another device may already have refreshed it.
  let catalog=await jsonRequest(fetchImpl,`/api/catalog?source=apify&postalCode=${encodeURIComponent(postalCode)}`,{cache:'no-store',signal});
  checkAbort(signal);
  if(!validCatalog(catalog,postalCode))throw new Error('The updated catalogue belongs to another location.');
  onCatalog(catalog);
  let resolved=resolveSavedBasketItems(items,catalog);
  const plan=planSavedBasketRefresh(resolved,catalog,clock());
  let started=0,skipped=0,failed=false,pendingJobId=null;
  for(const query of plan.queries) {
    checkAbort(signal);
    // Earlier searches can also update another basket item. Do not search it twice.
    const remaining=planSavedBasketRefresh(resolved,catalog,clock()).queries;
    if(!remaining.some(value=>normalizeName(value)===normalizeName(query)))continue;
    if(!ledger.claim(accountId,postalCode,query)){skipped++;continue;}
    onStatus(`Updating saved basket prices (${started+1} of ${plan.queries.length})…`);
    try {
      // Exactly one POST per claimed query. Progress checks only use GET.
      started++;
      let job=await jsonRequest(fetchImpl,'/api/groceries/search',{
        method:'POST',headers:{'Content-Type':'application/json','X-Grocery-Refresh':'1'},
        body:JSON.stringify({query,postalCode}),signal,
      });
      checkAbort(signal);
      const jobId=job?.jobId;
      const validJob=value=>value&&typeof value.finished==='boolean'&&value.jobId===jobId&&normalizeArea(value.postalCode)===normalizeArea(postalCode)&&normalizeName(value.query)===normalizeName(query);
      if(typeof jobId!=='string'||!validJob(job))throw new Error('Unexpected price update job.');
      if(!job.finished){pendingJobId=jobId;onPending(jobId);}
      let failures=0,checks=0;
      while(!job.finished) {
        if(checks++>=180)throw new Error('Price updates are still running.');
        await pause(4000,signal);
        checkAbort(signal);
        let next;
        try {
          next=await jsonRequest(fetchImpl,`/api/groceries/search/${encodeURIComponent(jobId)}?postalCode=${encodeURIComponent(postalCode)}`,{
            headers:{'X-Grocery-Refresh':'1'},cache:'no-store',signal,
          });
        } catch(error) {checkAbort(signal);if(++failures>=3)throw error;continue;}
        checkAbort(signal);
        if(!validJob(next))throw new Error('Unexpected price update progress.');
        failures=0;job=next;
      }
      pendingJobId=null;onPending(null);
      if(job.error||!validCatalog(job.catalog,postalCode))throw new Error('Some grocery prices could not be updated.');
      catalog=job.catalog;resolved=resolveSavedBasketItems(resolved,catalog);onCatalog(catalog);
    } catch(error) {
      checkAbort(signal);
      // Stop the queue on failure. Keep any tracked run for read-only monitoring.
      failed=true;break;
    }
  }
  resolved=resolveSavedBasketItems(resolved,catalog);
  const missing=resolved.filter(item=>savedItemNeedsPrices(item,catalog,clock())).length;
  return {items:resolved,catalog,started,skipped,failed,pendingJobId,missing,
    message:pendingJobId?'Your basket is loaded. Some prices are still updating.':
      missing?'Your basket is loaded. Some prices could not be updated and are unavailable for comparison.':
      started?'Your saved basket is loaded with updated prices.':'Your saved basket is loaded. Its prices are up to date.'};
}
