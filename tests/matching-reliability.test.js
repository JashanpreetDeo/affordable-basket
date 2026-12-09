import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {normalizeName,normalizeBrand,normalizePackage,normalizeGtin,readReportedBarcode,createBrandNormalizer,variantConflicts} from '../shared/product-identity.js';
import {getComparisonKey,explainIdentity,validateReviewedMatches} from '../shared/product-matching.js';
import {reviewedProductMatches} from '../shared/reviewed-product-matches.js';
import {evaluateRowPrice} from '../shared/offer-eligibility.js';
import {adaptActorResults} from '../server/actor-results.js';
import {normalizeGroceries,createGroceryCatalog} from '../server/grocery-catalog.js';
import {compareCatalogBasket} from '../shared/compare.js';
const NOW=Date.parse('2026-12-05T20:00:00Z');
const fixtures=await Promise.all(['jam-loblaws.json','jam-saveon.json'].map(name=>readFile(new URL(`./fixtures/${name}`,import.meta.url),'utf8').then(JSON.parse)));
// The exports have no run metadata. This is an explicit synthetic run-start
// fixture for offline timestamp tests; it is not a claim about the live runs.
const providers=fixtures.map((records,i)=>({key:i?'saveon':'loblaws',status:'SUCCEEDED',finished:true,startedAt:'2026-12-05T19:55:00Z',records}));
const records=()=>adaptActorResults(providers,"smucker's jam");
const make=rows=>normalizeGroceries(rows,NOW,["smucker's jam"]);
const catalog=make(records());
const selected=catalog.products.find(p=>p.retailer==='nofrills'&&p.reportedBarcode==='00051500090022');
const compare=(c=catalog,id=selected.id)=>compareCatalogBasket([{productId:id,quantity:1}],c,{now:NOW});
const saveStore=catalog.stores.find(s=>s.retailer==='saveonfoods');
function changeSave(transform){return records().map(row=>row._type==='comparison'&&row.retailer==='saveonfoods'&&row.gtin==='00051500090022'?transform({...row}):row);}
function line(c){return compare(c).stores.find(s=>s.storeId===saveStore.id).lines[0];}

test('jam regression: same GTIN brand and 250ml match all three stores',()=>{
 const result=compare();
 assert.equal(result.stores.filter(s=>s.complete).length,3);
 assert.deepEqual(result.stores.map(s=>s.totalCents).sort((a,b)=>a-b),[549,599,599]);
});
test('all punctuation/case apostrophe variants normalize consistently',()=>{
 for(const name of ['Smuckers',"SMUCKER'S",' Smucker’s  ','Smuckerʼs'])assert.equal(normalizeBrand(name),'smuckers');
 assert.equal(normalizeBrand('Brand-Name'),normalizeBrand('Brand   Name'));
});
test('checked alias support; unreviewed/conflicting aliases rejected',()=>{
 const entry={canonical:'Example Brand',aliases:['EB'],reviewed:true,reviewedBy:'Test reviewer',reviewedAt:'2026-12-05',evidence:[{url:'https://example.test/brand',notes:'Synthetic evidence for this test only'}]};
 const normalize=createBrandNormalizer([entry]);assert.equal(normalize('EB'),normalize('Example Brand'));
 assert.throws(()=>createBrandNormalizer([{...entry,reviewed:false}]));
 assert.throws(()=>createBrandNormalizer([entry,{...entry,canonical:'Other Brand'}]));
 assert.notEqual(normalizeBrand('EB'),normalizeBrand('Example Brand')); // no unverified real-world alias enabled
});
test('equivalent volume/weight/count formats and container labels',()=>{
 for(const size of ['1 L','1000 ml','1 litre','1000 millilitres','1 l bottle'])assert.equal(normalizePackage(size),'volume:1:1000');
 assert.equal(normalizePackage('1 kg'),normalizePackage('1000 g'));
 assert.equal(normalizePackage('12 pack'),normalizePackage('1 dozen'));
});
test('pack structure never flattened; ambiguous package stays unknown',()=>{
 assert.notEqual(normalizePackage('2 x 250 ml'),normalizePackage('500 ml'));
 assert.equal(normalizePackage('250 ml x 2'),normalizePackage('2 × 250 ml'));
 for(const value of ['1 L (2 x 500 ml)','about a jar','500 g / 17.6 oz','1,000 g'])assert.equal(normalizePackage(value),null);
});
test('leading zero GTIN equivalence and strict checksum/type validation',()=>{
 assert.equal(normalizeGtin('051500090022'),normalizeGtin('00051500090022'));
 assert.equal(normalizeGtin('00051500090023'),null);
 assert.equal(normalizeGtin(51500090022),null);
 assert.equal(normalizeGtin('4011'),null);
 assert.equal(readReportedBarcode({product_id:'00051500090022'}).barcodeStatus,'missing');
});
test('Loblaws incomplete UPC body accepted only with agreeing valid GTIN',()=>{
 assert.equal(readReportedBarcode(fixtures[0].find(r=>r.gtin==='00051500090022')).reportedBarcode,'00051500090022');
 assert.equal(readReportedBarcode({banner:'nofrills',gtin:'00051500090022',upc:'05150009003'}).barcodeStatus,'invalid');
 assert.equal(readReportedBarcode({banner:'saveonfoods',gtin:'00051500090022',upc:'05150009002'}).barcodeStatus,'invalid');
});
test('conflicting scalar and array barcodes are not silently ignored',()=>{
 assert.equal(readReportedBarcode({gtin:'00051500090022',upcs:['051500025802']}).barcodeStatus,'conflicting');
 assert.equal(readReportedBarcode({reportedBarcode:'00051500090022',upc:'051500025802'}).barcodeStatus,'conflicting');
});
test('missing, invalid, conflicting barcode reasons are distinguishable',()=>{
 for(const [expected,fields] of [
  ['barcode_missing',{gtin:null,upc:null,upcs:null}],
  ['barcode_invalid',{gtin:'00051500090023',upc:null}],
  ['barcode_conflicting',{upc:'051500025802'}]]){
   const c=make(changeSave(row=>({...row,...fields})));
   assert.ok(line(c).reasonCodes.includes(expected),JSON.stringify(line(c)));
   assert.equal(line(c).cents,null);
 }
});
test('brand and size disagreements stay separate with reasons',()=>{
 assert.ok(line(make(changeSave(row=>({...row,brand:'Other brand'})))).reasonCodes.includes('brand_mismatch'));
 assert.ok(line(make(changeSave(row=>({...row,package_size:'500 ml'})))).reasonCodes.includes('package_mismatch'));
 assert.ok(line(make(changeSave(row=>({...row,package_size:'jar'})))).reasonCodes.includes('package_unknown'));
});
test('same GTIN with contradictory variety is blocked, including unknown intermediary',()=>{
 assert.deepEqual(variantConflicts({name:'Smooth Peanut Butter'},{name:'Crunchy Peanut Butter'}),['texture']);
 assert.ok(variantConflicts({name:'Seedless Strawberry'},{name:'Seeded Raspberry'}).length>=2);
 assert.ok(line(make(changeSave(row=>({...row,matched_product:'Seeded Raspberry Jam'})))).reasonCodes.includes('variant_conflict'));
});
test('ordinary and seedless jam are not matched just because the names look alike',()=>{
 const ordinary=catalog.products.find(p=>p.retailer==='saveonfoods'&&p.reportedBarcode==='00051500025802');
 assert.equal(explainIdentity(selected,ordinary).matched,false);
 assert.notEqual(getComparisonKey(selected),getComparisonKey(ordinary));
});
test('unconditional sale accepted; missing regular price never invented',()=>{
 const c=make(changeSave(row=>({...row,is_on_sale:true,sale_price:4.99,price:4.99,was_price:null,deal_type:'SALE'})));
 const l=line(c);assert.equal(l.cents,499);
 assert.equal(c.prices.find(p=>p.productId===l.matchedProductId).regularCents,null);
});
test('membership multibuy and quantity conditions preserved as excluded observations',()=>{
 for(const [expected,fields] of [['membership_offer',{has_loyalty_discount:true}],['multibuy_offer',{multi_buy_deal:'Mix and match 2 for $8'}],['quantity_condition',{deal_type:'LIMIT',purchase_limit:'Limit 4, after limit $6.79'}]]){
  const c=make(changeSave(row=>({...row,...fields})));
  assert.ok(c.observations.some(p=>p.priceEligibility.reasonCodes.includes(expected)));
  assert.ok(line(c).reasonCodes.includes(expected));assert.equal(line(c).cents,null);
 }
});
test('sale field conflicts, unknown promotions, variable weights and missing price explained',()=>{
 for(const [expected,fields] of [['price_conflicting',{is_on_sale:true,sale_price:4.99,price:5.99}],['promotion_unconfirmed',{promotions:[{name:'Unverified deal'}]}],['variable_weight',{selling_type:'by_weight'}],['price_invalid',{price:null}]]){
  assert.ok(line(make(changeSave(row=>({...row,...fields})))).reasonCodes.includes(expected));
 }
});
test('expired/future/invalid timestamps and ended/future offers rejected',()=>{
 for(const [expected,fields] of [['price_expired',{scraped_at:'2026-12-03T19:00:00Z'}],['timestamp_future',{scraped_at:'2026-12-06T19:00:00Z'}],['timestamp_invalid',{scraped_at:'bad'}],['offer_expired',{is_on_sale:true,sale_price:5.99,sale_ends_at:'2026-12-04T19:00:00Z'}],['offer_not_started',{is_on_sale:true,sale_price:5.99,sale_starts_at:'2026-12-06T19:00:00Z'}]]){
  assert.ok(line(make(changeSave(row=>({...row,...fields})))).reasonCodes.includes(expected),expected);
 }
});
test('old cached prices expire during comparison without re-fetching',()=>{
 const result=compareCatalogBasket([{productId:selected.id,quantity:1}],catalog,{now:NOW+25*60*60*1000});
 assert.equal(result.bestSingleStoreId,null);assert.ok(result.stores.every(s=>s.lines[0].reasonCodes.includes('price_expired')));
});
test('limited results and no-returned-match are separate from confirmed mismatch',()=>{
 const c=make(records().filter(row=>!(row._type==='comparison'&&row.retailer==='saveonfoods'&&row.gtin==='00051500090022')));
 // Remove other variants from candidates: unrelated products should not count as the target.
 const bare={...c,observations:c.observations.filter(p=>p.retailer!=='saveonfoods'),products:c.products.filter(p=>p.retailer!=='saveonfoods'),prices:c.prices.filter(p=>p.storeId!==saveStore.id)};
 assert.equal(line(bare).reasonCode,'result_limit_possible');
 bare.searchCoverage=bare.searchCoverage.map(row=>({...row,possiblyTruncated:false}));
 assert.equal(line(bare).reasonCode,'not_returned_in_results');
 bare.searchCoverage=[];assert.equal(line(bare).reasonCode,'coverage_unknown');
});
test('different branch/area and unavailable listing do not become fake missing identity',()=>{
 const moved=make(changeSave(row=>({...row,store_id:'999'})));
 const withCurrent={...moved,stores:[...moved.stores.filter(s=>s.id!==saveStore.id),saveStore]};
 assert.equal(line(withCurrent).reasonCode,'different_branch');
 const wrong={...catalog,products:catalog.products.map(p=>p.retailer==='saveonfoods'?{...p,postalCode:'M5V 2T6'}:p),observations:[]};
 assert.ok(line(wrong).reasonCodes.includes('different_area'));
 assert.ok(line(make(changeSave(row=>({...row,availability:'unavailable'})))).reasonCodes.includes('unavailable'));
});
test('a failed retailer is preserved as coverage failure, not absence of stock',()=>{
 const failed=adaptActorResults([{...providers[0]},{...providers[1],status:'FAILED',records:[]}],"smucker's jam");
 const c=make(failed);c.stores.push(saveStore);
 assert.equal(line(c).reasonCode,'search_failed');
});
test('checked mapping can join missing barcode to barcode-backed member',()=>{
 const entry=reviewedProductMatches[0];
 const ps=entry.members.map((m,i)=>({id:100+i,retailer:m.retailer,retailerProductId:m.productId,name:m.names[0],size:entry.packageSize,sourceUrl:m.sourceUrl,postalCode:'V3S 0C3',reportedManufacturerBrand:entry.manufacturerBrand,...(i?{reportedBarcode:entry.barcodes[0].value}:{})}));
 assert.equal(new Set(ps.map(getComparisonKey)).size,1);
 assert.equal(validateReviewedMatches(reviewedProductMatches),true);
 assert.throws(()=>validateReviewedMatches([...reviewedProductMatches,{...entry,id:'duplicate'}]));
});
test('newly observed conditional price invalidates an earlier unconditional cached price',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'reliable-cache-'));
 let clock=NOW;
 try {
  const store=createGroceryCatalog({cacheFile:path.join(dir,'catalog.json'),clock:()=>clock});
  await store.saveCompleted(records(),["smucker's jam"]);
  clock+=1000;
  const updated=changeSave(row=>({...row,has_loyalty_discount:true,scraped_at:new Date(NOW+500).toISOString()}));
  const saved=await store.saveCompleted(updated,["smucker's jam"]);
  const result=compareCatalogBasket([{productId:selected.id,quantity:1}],saved,{now:clock});
  const l=result.stores.find(s=>s.storeId===saveStore.id).lines[0];
  assert.equal(l.cents,null);assert.ok(l.reasonCodes.includes('membership_offer'));
  assert.ok((await store.read()).observations.length);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('accented brand forms normalize while genuinely different names remain different',()=>{
 assert.equal(normalizeBrand('L’Oréal'),normalizeBrand('Loreal'));
 assert.notEqual(normalizeBrand('Brand One'),normalizeBrand('Brand Two'));
});
test('a similar returned product with a different barcode is an alternative, not a confirmed match',()=>{
 const c=make(records().filter(row=>!(row._type==='comparison'&&row.retailer==='saveonfoods'&&row.gtin==='00051500090022')));
 const missing=line(c);
 assert.equal(missing.reasonCode,'result_limit_possible');
 assert.ok(missing.candidates.some(c=>c.reasonCodes.includes('barcode_different')));
 assert.equal(missing.cents,null);
});
test('malformed retailer source path cannot match through the shared-catalog fallback',()=>{
 const p={...selected,sourceUrl:'https://www.nofrills.ca/en/unrelated',reportedBarcode:null,barcodeStatus:'missing'};
 assert.notEqual(getComparisonKey(p),getComparisonKey({...p,id:1234,retailer:'superstore',sourceUrl:'https://www.realcanadiansuperstore.ca/en/unrelated'}));
});
test('a sale expires after saving and is rejected without changing its stored timestamp',()=>{
 const rows=changeSave(row=>({...row,is_on_sale:true,price:4.99,sale_price:4.99,sale_ends_at:'2026-12-05T20:01:00Z'}));
 const c=make(rows);assert.equal(line(c).cents,499);
 const result=compareCatalogBasket([{productId:selected.id,quantity:1}],c,{now:NOW+120000});
 assert.ok(result.stores.find(s=>s.storeId===saveStore.id).lines[0].reasonCodes.includes('offer_expired'));
});
test('partial and failed runs never generate confirmed prices',()=>{
 const partial=normalizeGroceries(adaptActorResults([{...providers[0],status:'RUNNING',finished:false}],"smucker's jam"),NOW,["smucker's jam"],{partial:true});
 assert.ok(partial.products.every(p=>p.provisional));
 const result=compareCatalogBasket([{productId:partial.products[0].id,quantity:1}],partial,{now:NOW});
 assert.equal(result.bestSingleStoreId,null);
 assert.ok(result.stores[0].lines[0].reasonCodes.includes('search_in_progress'));
});
test('positive sale retains the actual regular price, points never lower cash totals',()=>{
 const rows=changeSave(row=>({...row,is_on_sale:true,price:4.99,sale_price:4.99,was_price:5.99,deal_type:'SALE',pc_optimum_offer:'PC Optimum Points'}));
 const c=make(rows),matched=line(c);
 assert.equal(matched.cents,499);
 assert.equal(c.prices.find(p=>p.productId===matched.matchedProductId).regularCents,599);
});
test('new completed-run evidence with invalid item time cannot keep an older cached price',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'reliable-invalid-time-'));
 try {
  const store=createGroceryCatalog({cacheFile:path.join(dir,'catalog.json'),clock:()=>NOW+2000});
  await store.saveCompleted(records(),["smucker's jam"]);
  const changed=providers.map(provider=>({...provider,finishedAt:new Date(NOW+1000).toISOString(),records:provider.records.map(row=>row.banner==='saveonfoods'&&row.gtin==='00051500090022'?{...row,scraped_at:'bad'}:row)}));
  const saved=await store.saveCompleted(adaptActorResults(changed,"smucker's jam"),["smucker's jam"]);
  const result=compareCatalogBasket([{productId:selected.id,quantity:1}],saved,{now:NOW+2000});
  assert.ok(result.stores.find(s=>s.storeId===saveStore.id).lines[0].reasonCodes.includes('timestamp_invalid'));
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('an expired contradictory observation does not poison fresh matches',()=>{
 const contradictory={...selected,id:98765,name:'Seeded Raspberry Spread',fetchedAt:'2026-12-03T19:00:00Z'};
 const result=compare({...catalog,products:[...catalog.products,contradictory]});
 assert.equal(result.stores.filter(s=>s.complete).length,3);
});
test('diagnostics remain available after a cache round trip and unknown old caches fail honestly',()=>{
 const c=JSON.parse(JSON.stringify(make(changeSave(row=>({...row,has_loyalty_discount:true})))));
 assert.ok(line(c).reasonCodes.includes('membership_offer'));
 const old={...catalog,observations:[],searchCoverage:[],products:catalog.products.filter(p=>p.storeId!==saveStore.id),prices:catalog.prices.filter(p=>p.storeId!==saveStore.id)};
 assert.equal(line(old).reasonCode,'coverage_unknown');
});
test('progress reuses existing runs with GET only and preserves result-limit metadata',async()=>{
 const {readGroceryRun}=await import('../server/apify-progress.js');
 const originalFetch=globalThis.fetch,originalToken=process.env.APIFY_TOKEN;
 process.env.APIFY_TOKEN='test-token';const methods=[];
 globalThis.fetch=async(url,options)=>{
  methods.push(options.method);
  const save=String(url).includes('RunSave')||String(url).includes('DataSave');
  const payload=String(url).includes('/actor-runs/')?{data:{id:save?'RunSave':'RunLob',defaultDatasetId:save?'DataSave':'DataLob',status:'SUCCEEDED',startedAt:'2026-12-05T19:55:00Z',finishedAt:'2026-12-05T19:57:00Z'}}:fixtures[save?1:0];
  return {ok:true,json:async()=>payload};
 };
 try {
  const job={query:"smucker's jam",postalCode:'V3S 0C3',runId:'RunLob',datasetId:'DataLob',runs:[{key:'loblaws',runId:'RunLob',datasetId:'DataLob',maxItemsPerStore:20,maxItems:40},{key:'saveon',runId:'RunSave',datasetId:'DataSave',maxItemsPerStore:20,maxItems:20}]};
  const result=await readGroceryRun(job);
  assert.equal(result.succeeded,true);assert.ok(methods.every(m=>m==='GET'));
  const coverage=result.records.at(-1).searchCoverage;
  assert.equal(coverage.length,3);assert.ok(coverage.every(c=>c.possiblyTruncated));
 }finally{globalThis.fetch=originalFetch;if(originalToken===undefined)delete process.env.APIFY_TOKEN;else process.env.APIFY_TOKEN=originalToken;}
});
test('unsafe search limits fail before any paid start request',async()=>{
 const {startGroceryRun}=await import('../server/apify-progress.js');
 const token=process.env.APIFY_TOKEN,limit=process.env.APIFY_MAX_ITEMS_PER_STORE;
 process.env.APIFY_TOKEN='test-token';process.env.APIFY_MAX_ITEMS_PER_STORE='10000';
 try{await assert.rejects(startGroceryRun('jam','V3S 0C3'),/from 1 to 100/);}
 finally{if(token===undefined)delete process.env.APIFY_TOKEN;else process.env.APIFY_TOKEN=token;if(limit===undefined)delete process.env.APIFY_MAX_ITEMS_PER_STORE;else process.env.APIFY_MAX_ITEMS_PER_STORE=limit;}
});
test('unexpected promotion field types fail closed instead of dropping conditions',()=>{
 assert.ok(line(make(changeSave(row=>({...row,promotions:{type:'member deal'}})))).reasonCodes.includes('promotion_unconfirmed'));
 assert.ok(line(make(changeSave(row=>({...row,has_loyalty_discount:'true'})))).reasonCodes.includes('promotion_unconfirmed'));
});
