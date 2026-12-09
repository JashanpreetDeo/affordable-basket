import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_PRICE_AGE_MS} from '../shared/offer-eligibility.js';
import {createRefreshLedger,planSavedBasketRefresh,refreshLoadedBasketPrices,resolveSavedBasketItems} from '../src/saved-basket-refresh.js';
const now=Date.parse('2026-12-09T16:00:00Z'),postalCode='V3S 0C3',accountId='test-user';
const products=[
 {id:1,name:'Milk',manufacturerBrand:'Example',retailer:'nofrills',retailerProductId:'milk',storeId:1,size:'2 L',postalCode,sourceUrl:'https://www.nofrills.ca/p/milk'},
 {id:2,name:'Eggs',manufacturerBrand:'Example',retailer:'nofrills',retailerProductId:'eggs',storeId:1,size:'12 ea',postalCode,sourceUrl:'https://www.nofrills.ca/p/eggs'},
];
function catalog(age=0){return {mode:'apify',postalCode,products,stores:[{id:1,name:'No Frills'}],prices:products.map(p=>({productId:p.id,storeId:1,postalCode,cents:400,updatedAt:new Date(now-age).toISOString()}))};}
const items=products.map(p=>({productId:p.id,quantity:1,snapshot:p}));
function memory(){const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};}
const response=data=>({ok:true,json:async()=>data});
function api(start=catalog(MAX_PRICE_AGE_MS+1),{failPost=false,failGet=false,wrongArea=false}={}){
 const calls=[];let current=structuredClone(start),query='',job=0;
 return {calls,fetch:async(url,options={})=>{
  calls.push({url,method:options.method??'GET',body:options.body});
  if(url.startsWith('/api/catalog'))return response(current);
  if(options.method==='POST'){
   if(failPost)throw new Error('Uncertain paid start');
   query=JSON.parse(options.body).query;job++;
   return response({jobId:`job-${job}`,query,postalCode,finished:false});
  }
  if(failGet)throw new Error('Progress network failure');
  const id=query.toLowerCase().includes('milk')?1:2;
  current={...current,prices:current.prices.map(p=>p.productId===id?{...p,cents:450,updatedAt:new Date(now).toISOString()}:p)};
  return response({jobId:`job-${job}`,query,postalCode:wrongArea?'M5V 2T6':postalCode,finished:true,catalog:current});
 }};
}
function run(service,extra={}){return refreshLoadedBasketPrices({accountId,postalCode,items,ledger:createRefreshLedger(memory(),()=>now),clock:()=>now,fetchImpl:service.fetch,pause:async()=>{},...extra});}

test('fresh prices reuse saved server data with GET only',async()=>{
 const service=api(catalog(1000));const result=await run(service);
 assert.equal(result.started,0);assert.equal(result.missing,0);assert.equal(service.calls.length,1);assert.equal(service.calls[0].method,'GET');
});
test('24-hour boundary is checked from collection time, not when the basket was saved',()=>{
 assert.equal(planSavedBasketRefresh(items,catalog(MAX_PRICE_AGE_MS-1),now).queries.length,0);
 assert.equal(planSavedBasketRefresh(items,catalog(MAX_PRICE_AGE_MS),now).queries.length,2);
 assert.equal(planSavedBasketRefresh(items,{...catalog(MAX_PRICE_AGE_MS+1),basketSavedAt:new Date(now).toISOString()},now).queries.length,2);
});
test('stale items refresh sequentially, poll the same jobs with GET, and keep quantities',async()=>{
 const service=api();const pending=[];
 const result=await run(service,{items:[{...items[0],quantity:3},items[1]],onPending:id=>pending.push(id)});
 assert.equal(result.started,2);assert.equal(result.missing,0);assert.equal(result.items[0].quantity,3);
 assert.deepEqual(service.calls.map(c=>c.method),['GET','POST','GET','POST','GET']);
 assert.deepEqual(pending,['job-1',null,'job-2',null]);
 assert.ok(service.calls.filter(c=>c.method==='POST').every(c=>JSON.parse(c.body).postalCode===postalCode));
});
test('missing local catalogue products use saved name/brand/size; missing names are never guessed',()=>{
 const c={...catalog(),products:[],prices:[]};
 assert.equal(planSavedBasketRefresh(items,c,now).queries.length,2);
 assert.deepEqual(planSavedBasketRefresh([{productId:99,quantity:1}],c,now).unknown,[99]);
});
test('repeated copies of one product search are deduplicated',()=>{
 const c={...catalog(MAX_PRICE_AGE_MS+1),products:[...products,{...products[0],id:3}],prices:[]};
 const result=planSavedBasketRefresh([items[0],{productId:3,quantity:2}],c,now);
 assert.equal(result.queries.length,1);
});
test('a fresh shared server catalogue avoids paid refresh even when the browser had old data',async()=>{
 const service=api(catalog());const result=await run(service);
 assert.equal(result.started,0);assert.equal(result.missing,0);
});
test('reloading with stale prices does not repeat a paid attempt within 24 hours',async()=>{
 const ledger=createRefreshLedger(memory(),()=>now);
 await run(api(),{ledger});const service=api();const next=await run(service,{ledger});
 assert.equal(next.started,0);assert.equal(next.skipped,2);assert.equal(service.calls.length,1);
});
test('attempts are separate by account/postal code and expire after 24 hours',()=>{
 const storage=memory();let time=now;const ledger=createRefreshLedger(storage,()=>time);
 assert.equal(ledger.claim(accountId,postalCode,'Milk'),true);assert.equal(ledger.claim(accountId,postalCode,'milk'),false);
 assert.equal(ledger.claim('another',postalCode,'Milk'),true);assert.equal(ledger.claim(accountId,'M5V 2T6','Milk'),true);
 time+=MAX_PRICE_AGE_MS;assert.equal(ledger.claim(accountId,postalCode,'Milk'),true);
});
test('ambiguous POST is not retried automatically and the basket remains intact',async()=>{
 const ledger=createRefreshLedger(memory(),()=>now),service=api(undefined,{failPost:true});
 const result=await run(service,{ledger});assert.equal(result.failed,true);assert.equal(result.items.length,2);
 assert.equal(service.calls.filter(c=>c.method==='POST').length,1);
 const again=api(undefined,{failPost:true});await run(again,{ledger,items:[items[0]]});assert.equal(again.calls.filter(c=>c.method==='POST').length,0);
});
test('progress failures retry only GET and preserve the tracked job for resumption',async()=>{
 const service=api(undefined,{failGet:true});const result=await run(service);
 assert.equal(result.pendingJobId,'job-1');assert.equal(result.failed,true);
 assert.equal(service.calls.filter(c=>c.method==='POST').length,1);assert.equal(service.calls.filter(c=>c.url.includes('/search/job-1')).length,3);
});
test('wrong postal-area job data never replace the loaded catalogue',async()=>{
 const service=api(undefined,{wrongArea:true});const published=[];const result=await run(service,{onCatalog:c=>published.push(c)});
 assert.equal(result.failed,true);assert.ok(published.every(c=>c.postalCode===postalCode));
});
test('stopping/account change aborts subsequent checks and paid starts',async()=>{
 const controller=new AbortController(),service=api();
 await assert.rejects(()=>run(service,{signal:controller.signal,pause:async()=>controller.abort()}),{name:'AbortError'});
 assert.equal(service.calls.filter(c=>c.method==='POST').length,1);assert.equal(service.calls.filter(c=>c.url.includes('/search/job-1')).length,0);
});
test('a later catalogue ID can rebind only the same SKU, branch and exact normalized package',()=>{
 const saved={productId:99,quantity:2,snapshot:products[0]};
 assert.equal(resolveSavedBasketItems([saved],catalog())[0].productId,1);
 for(const fields of [{storeId:2},{retailer:'superstore'},{size:'1 L'},{retailerProductId:'other'}]){
  const result=resolveSavedBasketItems([{...saved,snapshot:{...saved.snapshot,...fields}}],catalog());assert.equal(result[0].productId,99);
 }
});
test('without usable browser storage, automatic paid starts stay disabled',async()=>{
 const ledger=createRefreshLedger({getItem:()=>{throw new Error('Blocked');}},()=>now),service=api();
 const result=await run(service,{ledger});assert.equal(result.started,0);assert.equal(result.missing,2);assert.equal(service.calls.length,1);
});
test('one search that refreshes several saved products avoids remaining duplicate work',async()=>{
 const service=api();const original=service.fetch;
 service.fetch=async(url,options)=>{const reply=await original(url,options);if(url.includes('/search/job-1'))return response({...await reply.json(),catalog:catalog()});return reply;};
 const result=await run(service);assert.equal(result.started,1);assert.equal(result.missing,0);
});

test('legacy SKU rebinding preserves the total requested quantity when IDs converge',()=>{
 const legacy={productId:99,quantity:2,snapshot:products[0]};
 const result=resolveSavedBasketItems([legacy,{...items[0],quantity:3}],catalog());
 assert.equal(result.length,1);assert.equal(result[0].productId,1);assert.equal(result[0].quantity,5);
 const tooMany=resolveSavedBasketItems([{...legacy,quantity:99},{...items[0],quantity:2}],catalog());
 assert.equal(tooMany.length,2);assert.equal(new Set(tooMany.map(i=>i.productId)).size,2);assert.equal(tooMany.reduce((sum,i)=>sum+i.quantity,0),101);
});
