import { evaluateRowPrice, priceReasons, PRICING_RULES_VERSION } from '../shared/offer-eligibility.js';
import { isWeightRow } from '../shared/weight-pricing.js';
import { isFreshProduce, readProducePlu } from '../shared/produce-identity.js';
import { getActiveStores } from '../shared/catalog-view.js';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import {
  fetchGroceryPrices,
  groceryQueries,
  groceryStores,
} from './apify-client.js';
import {
  DEFAULT_POSTAL_CODE,
  normalizePostalCode,
} from './apify-progress.js';
import { enrichProductIdentity } from '../shared/product-matching.js';
import { readManufacturerBrand, readReportedBarcode } from '../shared/product-identity.js';
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RETRY_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_FUTURE_TIME_MS = 5 * 60 * 1000;
const retailerHosts = {
  nofrills: ['www.nofrills.ca', 'nofrills.ca'],
  superstore: [
    'www.realcanadiansuperstore.ca',
    'realcanadiansuperstore.ca',
  ],
  saveonfoods: ['www.saveonfoods.com', 'saveonfoods.com'],
};
const colors = ['#e3ae24', '#277b75', '#7484b4'];
const storeDefinitions = groceryStores.map((store, index) => ({
  ...store,
  storeId: String(store.storeId),
  id: index + 1,
  color: colors[index % colors.length],
  allowedHosts: retailerHosts[store.retailer] ?? [],
}));
function stableId(value) {
  return parseInt(
    createHash('sha256')
      .update(value)
      .digest('hex')
      .slice(0, 12),
    16
  );
}
// Accept branches returned by the Actor for supported retailers.
function returnedStore(row) {
  const chain = storeDefinitions.find(
    candidate => candidate.retailer === row.retailer
  );
  if (!chain) return null;
  if (
    typeof row.store_id !== 'string' &&
    !(
      Number.isSafeInteger(row.store_id) &&
      row.store_id >= 0
    )
  ) {
    return null;
  }
  const retailerStoreId = String(row.store_id).trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(retailerStoreId)) {
    return null;
  }
  const location =
    typeof row.store === 'string'
      ? row.store
          .trim()
          .replace(/[\u0000-\u001F\u007F]/g, '')
          .slice(0, 160)
      : '';
  return {
    ...chain,
    // Preserve the original IDs used by existing baskets.
    id:
      retailerStoreId === chain.storeId
        ? chain.id
        : 1000 +
          stableId(
            JSON.stringify([
              'store',
              chain.retailer,
              retailerStoreId,
            ])
          ),
    storeId: retailerStoreId,
    chainName: chain.name,
    name: `${chain.name} · ${
      location || `Store ${retailerStoreId}`
    }`,
  };
}
function cleanQuery(value) {
  if (
    typeof value !== 'string' ||
    value.length > 200 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    throw new Error('Enter a valid grocery search term.');
  }
  const query = value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ');
  if (query.length < 2 || query.length > 100) {
    throw new Error(
      'Use between 2 and 100 characters for your search.'
    );
  }
  return query;
}
function queryKey(value) {
  return cleanQuery(value).toLowerCase();
}
function emptyCatalog(postalCode = DEFAULT_POSTAL_CODE) {
  return {
    mode: 'apify',
    products: [],
    prices: [],
    stores: [],
    storeStatuses: [],
    warnings: [],
    missingQueries: [],
    searchHistory: [],
    lastSearch: null,
    lastQueries: [],
    version: null,
    fetchedAt: null,
    excludedCount: 0,
    observations: [],
    searchCoverage: [],
    diagnosticVersion: 1,
    pricingRulesVersion: PRICING_RULES_VERSION,
    postalCode,
    provisional: false,
    stale: true,
  };
}
export function priceIsStale(price, now = Date.now()) {
  return priceReasons(price,null,{now}).some(code => ['timestamp_invalid','timestamp_future','price_expired','offer_expired','offer_not_started'].includes(code));
}
export function catalogIsStale(catalog, now = Date.now()) {
  return (
    !Array.isArray(catalog?.prices) ||
    !catalog.prices.length ||
    catalog.prices.some(price => priceIsStale(price, now))
  );
}
function withFreshness(catalog, now) {
  const activeIds = new Set(getActiveStores(catalog).map(store => store.id));
  const prices = catalog.prices.map(price => ({
    ...price,
    stale: priceIsStale(price, now),
  }));
  const freshIds = new Set(
    prices
      .filter(price => !price.stale && priceReasons(price,null,{now}).length===0)
      .map(price => price.productId)
  );
  return {
    ...catalog,
    stores: catalog.stores.map(store => ({ ...store, active: activeIds.has(store.id) })),
    prices,
    products: catalog.products.map(product => ({
      ...enrichProductIdentity(product),
      stale: !freshIds.has(product.id),
    })),
    stale: catalogIsStale({ prices }, now),
    hasFreshPrices: freshIds.size > 0,
  };
}
function toCents(value) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return null;
  }
  const cents = Math.round(value * 100);
  if (
    !Number.isSafeInteger(cents) ||
    Math.abs(value * 100 - cents) >= 0.000001
  ) {
    return null;
  }
  return cents;
}
function readPackagePrice(row, now) {
  const result=evaluateRowPrice(row,now);
  return result.eligible?result:null;
}
function observedProduct(row, store, postalCode, partial, source) {
  const purchase=purchaseDetails(row);
  const size=purchase.size;
  const productId=String(row.product_id??'').trim();
  const id=stableId(`${store.retailer}:${store.storeId}:${productId}:${purchase.identitySize.toLowerCase()}`);
  return {id,name:typeof row.matched_product==='string'?row.matched_product.trim():'',
    brand:store.chainName,reportedManufacturerBrand:readManufacturerBrand(row),...rowBarcode(row),...purchase,
    retailer:store.retailer,retailerProductId:productId,retailerStoreId:store.storeId,storeId:store.id,
    storeName:store.name,postalCode,size,sourceUrl:source?.href??row.source_url??'',
    fetchedAt:row.scraped_at,searchTerm:row.query,searchTerms:[row.query],imageUrl:row.image_url??null,provisional:partial};
}
function rowBarcode(row) {
  return isWeightRow(row)&&isFreshProduce(row) ? {reportedBarcode:null,barcodeStatus:'not_applicable'} : readReportedBarcode(row);
}
function purchaseDetails(row) {
  const weighted=isWeightRow(row);
  let size=typeof row.package_size==='string'?row.package_size.trim():'';
  if (!weighted&&!size) {
    const parsed=row.parsed_package_size??row.normalized_package_size;
    if (parsed&&typeof parsed.size==='number'&&Number.isFinite(parsed.size)&&parsed.size>0&&
      /^(g|kg|ml|l|lb|oz|ea|ct)$/i.test(parsed.unit??'')&&(parsed.count==null||parsed.count===1)) size=`${parsed.size} ${parsed.unit}`;
    // Recover only an explicit, single fixed package from the name; never infer weight from price.
    if (!size&&!/\d\s*[x×]\s*\d/i.test(row.matched_product??'')) {
      const matches=[...String(row.matched_product??'').matchAll(/\b(\d+(?:\.\d+)?)\s*(kg|g|lbs?|oz|ml|l)(?:\s+(?:bag|box|pack)\b|\s*$)/gi)];
      if(matches.length===1&&Number(matches[0][1])>0)size=`${Number(matches[0][1])} ${matches[0][2].toLowerCase().replace('lbs','lb')}`;
    }
  }
  return {size:weighted?'Sold by weight':size,identitySize:weighted?'by_weight':size,
    purchaseUnit:weighted?'weight':'package',sellingType:row.selling_type,
    categoryPath:typeof row.category_path==='string'?row.category_path:row.category??'',
    categoryName:row.category_name??null,produceCategory:row.category_name??String(row.category??'').split('/').at(-1),
    ...readProducePlu(row)};
}
function branchRecord(row,store){
  return {id:store.id,name:store.name,chainName:store.chainName,retailer:store.retailer,retailerStoreId:store.storeId,color:store.color,
    branchName:row.location_name??row.store??`Store ${store.storeId}`,address:row.location_address??null,
    city:row.location_city??null,distanceKm:typeof row.distance_km==='number'&&Number.isFinite(row.distance_km)&&row.distance_km>=0?row.distance_km:null};
}
// partial: true prepares temporary results from a running Actor.
// This function does not save anything to disk.
export function normalizeGroceries(
  records,
  now = Date.now(),
  requestedQueries = groceryQueries,
  {
    partial = false,
    postalCode = DEFAULT_POSTAL_CODE,
  } = {}
) {
  postalCode = normalizePostalCode(postalCode);
  if (!Array.isArray(records)) {
    throw new Error('Apify returned an invalid dataset.');
  }
  const queries = [
    ...new Set(requestedQueries.map(cleanQuery)),
  ];
  const requestedKeys = new Set(queries.map(queryKey));
  const meta = records.find(
    row => row?._type === 'run_meta'
  );
  // Completed results require final metadata.
  // That metadata may not exist while the Actor is running.
  if (!partial) {
    if (
      !meta?.retailer_status ||
      typeof meta.retailer_status !== 'object' ||
      Array.isArray(meta.retailer_status)
    ) {
      throw new Error('Store status information is missing.');
    }
    if (!Array.isArray(meta.warnings)) {
      throw new Error('Apify warning details are missing.');
    }
  }
  if (meta?.billing?.chargeLimitReached) {
    throw new Error(
      'The Apify spending limit was reached. Previous saved prices have been kept.'
    );
  }
  const catalog = {
    ...emptyCatalog(postalCode),
    version: randomUUID(),
    fetchedAt: new Date(now).toISOString(),
    lastQueries: queries,
    warnings: Array.isArray(meta?.warnings)
      ? [...meta.warnings]
      : [],
    provisional: partial,
    searchCoverage: Array.isArray(meta?.searchCoverage) ? meta.searchCoverage : [],
  };
  catalog.storeStatuses = storeDefinitions.map(store => ({
    storeId: store.id,
    retailer: store.retailer,
    name: store.name,
    status: partial
      ? 'loading'
      : (
          meta.retailer_status[store.retailer]?.status ??
          'unknown'
        ),
    usablePriceCount: 0,
    missingQueries: partial ? [] : [...queries],
  }));
  const completedStore = catalog.storeStatuses.some(store =>
    ['success', 'no_results'].includes(store.status)
  );
  if (!partial && !completedStore) {
    throw new Error(
      'No store completed the search. Check Apify Runs before retrying.'
    );
  }
  const selectedStores = new Map();
  const products = new Map();
  const prices = new Map();
  const foundQueries = new Map(
    storeDefinitions.map(store => [
      store.retailer,
      new Set(),
    ])
  );
  for (const row of records) {
    if (row?._type !== 'comparison') continue;
    const store = returnedStore(row);
    let rowQueryKey;
    try {
      rowQueryKey = queryKey(row.query);
    } catch {
      catalog.excludedCount++;
      continue;
    }
    if (
      !store ||
      (
        !partial &&
        meta.retailer_status[store.retailer]?.status !== 'success'
      ) ||
      !requestedKeys.has(rowQueryKey)
    ) {
      catalog.excludedCount++;
      continue;
    }
    let source;
    try {
      source = new URL(row.source_url);
    } catch {
      // Invalid source URLs are rejected below.
    }
    const observed=observedProduct(row,store,postalCode,partial,source);
    const evaluation=evaluateRowPrice(row,now);
    const identityReasons=[];
    if(typeof row.product_id!=='string'||!observed.retailerProductId||!observed.name)identityReasons.push('product_invalid');
    if(!observed.size)identityReasons.push('package_unknown');
    if(row.currency!=='CAD')identityReasons.push('currency_unsupported');
    if(source?.protocol!=='https:'||!store.allowedHosts.includes(source?.hostname)||source?.username||source?.password)identityReasons.push('source_invalid');
    catalog.observations.push({...observed,observedAt:row.scraped_at,recordedAt:row.observationRecordedAt??row.scraped_at,
      priceEligibility:{...evaluation,eligible:evaluation.eligible&&!identityReasons.length,
        reasonCodes:[...evaluation.reasonCodes,...identityReasons]},
      identityReasons});
    // A returned branch remains visible even when every offer is conditional.
    if(!identityReasons.includes('source_invalid'))selectedStores.set(store.id,branchRecord(row,store));
    const packagePrice = evaluation.eligible && identityReasons.length === 0 ? evaluation : null;
    const cents = packagePrice?.cents ?? null;
    // Keep valid product identities even when a price/promotion cannot be used.
    // Invalid or off-domain sources are still excluded completely.
    const validProduct =
      typeof row.product_id === 'string' && row.product_id.trim().length > 0 &&
      typeof row.matched_product === 'string' && row.matched_product.trim().length > 0 &&
      observed.size.length > 0 &&
      source?.protocol === 'https:' && store.allowedHosts.includes(source.hostname) &&
      !source.username && !source.password;
    if (!validProduct) {
      catalog.excludedCount++;
      continue;
    }
    if (packagePrice) foundQueries.get(store.retailer).add(rowQueryKey);
    else catalog.excludedCount++;
    selectedStores.set(store.id, {
      id: store.id,
      name: store.name,
      chainName: store.chainName,
      retailer: store.retailer,
      retailerStoreId: store.storeId,
      color: store.color,
      branchName: typeof row.location_name === 'string' ? row.location_name.trim() :
        (typeof row.store === 'string' ? row.store.trim() : `Store ${store.storeId}`),
      address: typeof row.location_address === 'string' ? row.location_address.trim() : null,
      city: typeof row.location_city === 'string' ? row.location_city.trim() : null,
      distanceKm: typeof row.distance_km === 'number' && Number.isFinite(row.distance_km) && row.distance_km >= 0 ? row.distance_km : null,
    });
    const purchase = purchaseDetails(row);
    const size = purchase.size;
    const identity =
      `${store.retailer}:${store.storeId}:` +
      `${row.product_id.trim()}:${purchase.identitySize.toLowerCase()}`;
    const id = parseInt(
      createHash('sha256')
        .update(identity)
        .digest('hex')
        .slice(0, 12),
      16
    );
    const previousProduct = products.get(id);
    const searchTerms = [
      ...new Set([
        ...(previousProduct?.searchTerms ?? []),
        cleanQuery(row.query),
      ]),
    ];
    const previousPrice = prices.get(id);
    if (
      previousPrice && packagePrice &&
      Date.parse(previousPrice.updatedAt) >=
        Date.parse(row.scraped_at)
    ) {
      products.set(id, {
        ...previousProduct,
        searchTerms,
      });
      continue;
    }
    let imageUrl = null;
    try {
      const image = new URL(row.image_url);
      if (
        image.protocol === 'https:' &&
        !image.username &&
        !image.password
      ) {
        imageUrl = image.href;
      }
    } catch {
      // The website can show its placeholder instead.
    }
    products.set(id, {
      id,
      name: row.matched_product.trim(),
      brand: store.chainName, // Existing display field: retailer, not manufacturer.
      reportedManufacturerBrand: readManufacturerBrand(row),
      ...rowBarcode(row),
      retailer: store.retailer,
      retailerProductId: row.product_id.trim(),
      retailerStoreId: store.storeId,
      postalCode,
      storeId: store.id,
      storeName: store.name,
      category: isFreshProduce(row)?'Produce':'Groceries',
      ...purchase,
      unit: isWeightRow(row)?'kg':'package',
      units: 1,
      icon: '🛒',
      imageUrl,
      sourceUrl: source.href,
      fetchedAt: row.scraped_at,
      searchTerm: cleanQuery(row.query),
      searchTerms,
      provisional: partial,
      priceConfirmed: packagePrice !== null,
      observedAt: row.scraped_at,
      recordedAt: row.observationRecordedAt ?? row.scraped_at,
      priceEligibility: {...evaluation, eligible:packagePrice !== null, reasonCodes:[...evaluation.reasonCodes,...identityReasons]},
    });
    if (!packagePrice) {
      prices.delete(id);
      continue;
    }
    prices.set(id, {
      productId: id,
      postalCode,
      storeId: store.id,
      cents,
      ...(packagePrice.pricingBasis==='weight'?{pricingBasis:'weight',weightRate:packagePrice.weightRate,estimated:true}:{}),
      regularCents: packagePrice.regularCents,
      multibuy: packagePrice.multibuy,
      maxQuantity: packagePrice.maxQuantity,
      validFrom: packagePrice.validFrom,
      timeZone: packagePrice.timeZone,
      pricingRulesVersion: packagePrice.pricingRulesVersion,
      validUntil: packagePrice.validUntil,
      isOnSale: packagePrice.isOnSale,
      source: source.href,
      updatedAt: row.scraped_at,
      match: 'Actual retailer package; query equivalence not assumed',
      provisional: partial,
    });
  }
  catalog.stores = [...selectedStores.values()];
  catalog.products = [...products.values()];
  catalog.prices = [...prices.values()];
  catalog.storeStatuses = catalog.storeStatuses.map(store => {
    const branchIds = new Set(catalog.stores.filter(branch => branch.retailer === store.retailer).map(branch => branch.id));
    const usablePriceCount = catalog.prices.filter(price => branchIds.has(price.storeId)).length;
    return {
      ...store,
      status: partial
        ? (
            usablePriceCount > 0
              ? 'results_received'
              : 'loading'
          )
        : store.status,
      usablePriceCount,
      storeIds: catalog.stores
        .filter(branch => branch.retailer === store.retailer)
        .map(branch => branch.id),
      missingQueries: partial
        ? []
        : queries.filter(query =>
            !foundQueries
              .get(store.retailer)
              .has(queryKey(query))
          ),
    };
  });
  // Only mark queries as missing after the run finishes.
  catalog.missingQueries = partial
    ? []
    : queries.filter(query =>
        ![...foundQueries.values()].some(found =>
          found.has(queryKey(query))
        )
      );
  return withFreshness(catalog, now);
}
function mergeCatalogs(previous, incoming, now) {
  if (previous.postalCode !== incoming.postalCode) {
    throw new Error(
      'Catalogs from different postal codes cannot be combined.'
    );
  }
  if (incoming.provisional) {
    throw new Error(
      'Temporary search results cannot replace the saved catalog.'
    );
  }
  const products = new Map(
    previous.products.map(product => [
      product.id,
      product,
    ])
  );
  const prices = new Map(
    previous.prices.map(price => [
      `${price.storeId}:${price.productId}`,
      price,
    ])
  );
  for (const product of incoming.products) {
    const old = products.get(product.id);
    const searchTerms = [
      ...new Set([
        ...(
          old?.searchTerms ??
          (old?.searchTerm ? [old.searchTerm] : [])
        ),
        ...product.searchTerms,
      ]),
    ];
    const keepOld =
      old &&
      Date.parse(old.fetchedAt) >
        Date.parse(product.fetchedAt);
    products.set(product.id, {
      ...(keepOld ? old : product),
      searchTerms,
    });
  }
  for (const price of incoming.prices) {
    const key = `${price.storeId}:${price.productId}`;
    const old = prices.get(key);
    if (
      !old ||
      Date.parse(price.updatedAt) >=
        Date.parse(old.updatedAt)
    ) {
      prices.set(key, price);
    }
  }
  const observations=new Map((previous.observations??[]).map(row=>[`${row.storeId}:${row.id}`,row]));
  for(const row of incoming.observations??[]){
    const key=`${row.storeId}:${row.id}`,old=observations.get(key);
    const incomingTime=Date.parse(row.recordedAt??row.observedAt),oldTime=Date.parse(old?.recordedAt??old?.observedAt);
    if(!old||!Number.isFinite(oldTime)||Number.isFinite(incomingTime)&&incomingTime>=oldTime){
      observations.set(key,row);
      const oldPrice=prices.get(key);
      if(!row.priceEligibility.eligible&&oldPrice&&(!Number.isFinite(incomingTime)||incomingTime>=Date.parse(oldPrice.updatedAt)))prices.delete(key);
    }
  }
  const coverage=new Map((previous.searchCoverage??[]).map(row=>[JSON.stringify([row.retailer,queryKey(row.query)]),row]));
  for(const row of incoming.searchCoverage??[])coverage.set(JSON.stringify([row.retailer,queryKey(row.query)]),row);
  const history = new Map(
    (previous.searchHistory ?? []).map(entry => [
      entry.key,
      entry,
    ])
  );
  const key = JSON.stringify([
    incoming.postalCode,
    incoming.lastQueries.map(queryKey),
  ]);
  const lastSearch = {
    key,
    postalCode: incoming.postalCode,
    queries: incoming.lastQueries,
    searchedAt: incoming.fetchedAt,
    productIds: incoming.products.map(product => product.id),
    storeStatuses: incoming.storeStatuses,
    warnings: incoming.warnings,
    excludedCount: incoming.excludedCount,
    missingQueries: incoming.missingQueries,
    searchCoverage: incoming.searchCoverage,
  };
  history.set(key, lastSearch);
  const stores = new Map(
    previous.stores.map(store => [store.id, store])
  );
  for (const store of incoming.stores) {
    stores.set(store.id, store);
  }
  return withFreshness(
    {
      ...incoming,
      activeStoreIds: incoming.stores.map(store => store.id),
      observations: [...observations.values()],
      searchCoverage: [...coverage.values()],
      products: [...products.values()],
      prices: [...prices.values()],
      stores: [...stores.values()],
      searchHistory: [...history.values()],
      lastSearch,
    },
    now
  );
}
export function createGroceryCatalog({
  fetchRecords = queries =>
    fetchGroceryPrices(undefined, undefined, queries),
  cacheFile = path.resolve('.cache/apify-catalog.json'),
  clock = Date.now,
} = {}) {
  let inFlight = null;
  const lastAttempts = new Map();
  // Preserve the original Surrey cache filename.
  // Other postal codes receive separate cache files.
  function cachePath(postalCode) {
    if (postalCode === DEFAULT_POSTAL_CODE) {
      return cacheFile;
    }
    const parsed = path.parse(cacheFile);
    return path.join(
      parsed.dir,
      `${parsed.name}-${postalCode.replace(' ', '')}${
        parsed.ext || '.json'
      }`
    );
  }
  async function read(
    requestedPostalCode = DEFAULT_POSTAL_CODE
  ) {
    const postalCode = normalizePostalCode(
      requestedPostalCode
    );
    const file = cachePath(postalCode);
    try {
      const data = JSON.parse(
        await readFile(file, 'utf8')
      );
      if (
        data?.mode !== 'apify' ||
        !Array.isArray(data.products) ||
        !Array.isArray(data.prices) ||
        !Array.isArray(data.stores) ||
        !data.version ||
        data.provisional === true ||
        normalizePostalCode(
          data.postalCode ?? DEFAULT_POSTAL_CODE
        ) !== postalCode
      ) {
        throw new Error('Invalid saved catalog.');
      }
      return withFreshness(
        {
          ...emptyCatalog(postalCode),
          ...data,
          postalCode,
          searchHistory: Array.isArray(data.searchHistory)
            ? data.searchHistory
            : [],
        },
        clock()
      );
    } catch (error) {
      if (error.code === 'ENOENT') {
        return emptyCatalog(postalCode);
      }
      throw new Error(
        `The saved catalog for ${postalCode} could not be read.`
      );
    }
  }
  async function writeCatalog(catalog) {
    const postalCode = normalizePostalCode(
      catalog.postalCode
    );
    const file = cachePath(postalCode);
    await mkdir(path.dirname(file), {
      recursive: true,
    });
    const temporary = `${file}.tmp`;
    await writeFile(
      temporary,
      JSON.stringify(catalog),
      { mode: 0o600 }
    );
    await rename(temporary, file);
  }
  // Retained for compatibility with the earlier synchronous client.
  // That client still uses the original fixed location.
  async function runSearch(requestedQueries) {
    const queries = [
      ...new Set(requestedQueries.map(cleanQuery)),
    ];
    if (!queries.length || queries.length > 3) {
      throw new Error(
        'Search for between one and three terms at a time.'
      );
    }
    const key = JSON.stringify(queries.map(queryKey));
    if (inFlight) {
      if (inFlight.key === key) {
        return inFlight.promise;
      }
      throw new Error(
        'Another grocery search is running. Wait for it to finish.'
      );
    }
    const lastAttempt = lastAttempts.get(key);
    if (
      lastAttempt !== undefined &&
      clock() - lastAttempt < RETRY_COOLDOWN_MS
    ) {
      throw new Error(
        'Wait five minutes before repeating this search. Your saved results remain available.'
      );
    }
    const promise = (async () => {
      const previous = await read();
      lastAttempts.set(key, clock());
      const records = await fetchRecords(queries);
      const incoming = normalizeGroceries(
        records,
        clock(),
        queries
      );
      const catalog = mergeCatalogs(
        previous,
        incoming,
        clock()
      );
      await writeCatalog(catalog);
      return catalog;
    })();
    inFlight = { key, promise };
    try {
      return await promise;
    } finally {
      inFlight = null;
    }
  }
  async function search(
    query,
    requestedPostalCode = DEFAULT_POSTAL_CODE
  ) {
    if (
      normalizePostalCode(requestedPostalCode) !==
      DEFAULT_POSTAL_CODE
    ) {
      throw new Error(
        'Use the background search for a different postal code.'
      );
    }
    return runSearch([cleanQuery(query)]);
  }
  async function refresh(
    requestedPostalCode = DEFAULT_POSTAL_CODE
  ) {
    if (
      normalizePostalCode(requestedPostalCode) !==
      DEFAULT_POSTAL_CODE
    ) {
      throw new Error(
        'Use the background search for a different postal code.'
      );
    }
    const catalog = await read();
    const queries = catalog.lastQueries?.length
      ? catalog.lastQueries
      : groceryQueries;
    return runSearch(queries);
  }
  // Save a completed background run into its postal-code catalog.
  async function saveCompleted(
    records,
    queries,
    requestedPostalCode = DEFAULT_POSTAL_CODE,
    {searchState=null} = {}
  ) {
    const postalCode = normalizePostalCode(
      requestedPostalCode
    );
    if (inFlight) {
      throw new Error(
        'Another catalog operation is running. Try checking progress again.'
      );
    }
    const promise = (async () => {
      const previous = await read(postalCode);
      const incoming = normalizeGroceries(
        records,
        clock(),
        queries,
        { postalCode }
      );
      const catalog = mergeCatalogs(
        previous,
        incoming,
        clock()
      );
      if(searchState)catalog.searchState={...searchState};
      await writeCatalog(catalog);
      return catalog;
    })();
    inFlight = {
      key: 'saving-completed-run',
      promise,
    };
    try {
      return await promise;
    } finally {
      inFlight = null;
    }
  }
  return {
    read,
    search,
    refresh,
    saveCompleted,
  };
}
export const groceryCatalog = createGroceryCatalog();
