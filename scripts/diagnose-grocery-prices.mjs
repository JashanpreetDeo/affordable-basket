// Read-only, local diagnostic. No fetch, Apify run, cache write or token read.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {normalizeName} from '../shared/product-identity.js';
import {priceReasons, PRICING_RULES_VERSION} from '../shared/offer-eligibility.js';
import {getActiveStores} from '../shared/catalog-view.js';
const terms=normalizeName(process.argv[2]??'').split(' ').filter(Boolean);
const compact=String(process.argv[3]??'V3S0C3').toUpperCase().replace(/\s/g,'');
if(!/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(compact)) throw new Error('Supply a valid Canadian postal code.');
const filename=path.resolve('.cache',compact==='V3S0C3'?'apify-catalog.json':`apify-catalog-${compact}.json`);
try {
  const catalog=JSON.parse(await readFile(filename,'utf8'));
  const products=new Map((catalog.products??[]).map(p=>[p.id,p]));
  const activeIds=new Set(getActiveStores(catalog).map(s=>s.id));
  const latestSearchIds=Array.isArray(catalog.lastSearch?.productIds)?new Set(catalog.lastSearch.productIds):null;
  const all=new Map();
  for(const value of [...(catalog.products??[]),...(catalog.observations??[])]) {
    const text=normalizeName(`${value.name} ${value.manufacturerBrand??value.reportedManufacturerBrand??''} ${value.size}`);
    if(!terms.every(term=>text.includes(term)))continue;
    const key=`${value.storeId}:${value.id}`;
    const old=all.get(key);
    const at=Date.parse(value.recordedAt??value.observedAt??value.fetchedAt);
    if(!old||!Number.isFinite(Date.parse(old.recordedAt??old.observedAt??old.fetchedAt))||at>=Date.parse(old.recordedAt??old.observedAt??old.fetchedAt))all.set(key,value);
  }
  const output={
    loadedPricingRules:PRICING_RULES_VERSION,savedPricingRules:catalog.pricingRulesVersion??'older version',
    cacheFile:filename,postalCode:catalog.postalCode,lastQueries:catalog.lastQueries,
    rows:[...all.values()].map(value=>{
      const product=products.get(value.id);
      const price=(catalog.prices??[]).filter(p=>p.productId===value.id&&p.storeId===value.storeId).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))[0];
      return {
        retailer:value.retailer,branch:value.storeName,name:value.name,size:value.size,retailerProductId:value.retailerProductId,
        productSaved:Boolean(product),inLatestShoppingResults:Boolean(product&&(!latestSearchIds||latestSearchIds.has(value.id))&&activeIds.has(value.storeId)),
        branchActive:activeIds.has(value.storeId),singlePriceCents:price?.cents??null,savedMultibuy:price?.multibuy??null,
        updatedAt:price?.updatedAt??value.observedAt??value.fetchedAt,
        lastRecordedRejections:value.priceEligibility?.reasonCodes??product?.priceEligibility?.reasonCodes??[],
        currentPriceRejections:priceReasons(price,product??value,{postalCode:catalog.postalCode,storeId:value.storeId}),
      };
    }),
  };
  console.log(JSON.stringify(output,null,2));
} catch(error) {
  console.error(error.code==='ENOENT'?`No saved catalogue at ${filename}. Check the project folder and postal code.`:error.message);
  process.exitCode=1;
}
