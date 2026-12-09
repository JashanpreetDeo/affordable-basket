import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setImmediate as tick} from 'node:timers/promises';
import {createGrocerySearch} from '../server/grocery-search.js';
import {createGroceryCatalog,normalizeGroceries} from '../server/grocery-catalog.js';
import {adaptActorResults} from '../server/actor-results.js';
import {readGroceryRun} from '../server/apify-progress.js';
import {shoppingSearchView} from '../src/search-progress-view.js';

const now=Date.parse('2026-12-09T15:25:00Z');
const postalCode='V3S 0C3';
const raw=await Promise.all(['loblaws','saveon'].map(async key=>[key,JSON.parse(await readFile(new URL(`./fixtures/apples-${key}.json`,import.meta.url)))]));
const fixture=Object.fromEntries(raw);
function records(lob='RUNNING',save='SUCCEEDED') {
 return adaptActorResults(['loblaws','saveon'].map((key,i)=>({key,status:i?save:lob,
  finished:!['RUNNING','READY'].includes(i?save:lob),startedAt:'2026-12-09T15:23:00Z',records:fixture[key]})),'apples');
}
async function setup() {
 const dir=await mkdtemp(path.join(tmpdir(),'basket-progress-'));
 let time=now,starts=0,reads=0,saves=0,lob='RUNNING',save='SUCCEEDED',failSave=false;
 const catalog=createGroceryCatalog({cacheFile:path.join(dir,'catalog.json'),clock:()=>time});
 const persistence={...catalog,saveCompleted:async(...args)=>{saves++;if(failSave){failSave=false;throw Error('Synthetic save failure');}return catalog.saveCompleted(...args);}};
 const manager=createGrocerySearch({catalog:persistence,clock:()=>time,
  startRun:async query=>{starts++;return {runId:'RunLob',datasetId:'DataLob',query,postalCode,status:'RUNNING'};},
  readRun:async()=>{reads++;const finished=lob!=='RUNNING'&&save!=='RUNNING';return {runId:'RunLob',datasetId:'DataLob',postalCode,status:finished?'SUCCEEDED':'RUNNING',finished,succeeded:finished&&(lob==='SUCCEEDED'||save==='SUCCEEDED'),records:records(lob,save)};},
 });
 return {catalog,manager,advance:()=>{time+=4000;},finish:()=>{lob='SUCCEEDED';},failLob:()=>{lob='FAILED';},failAll:()=>{lob=save='FAILED';},failSave:()=>{failSave=true;},counts:()=>({starts,reads,saves}),close:()=>rm(dir,{recursive:true,force:true})};
}
test('a completed provider is saved, confirmed and available before the other finishes',async()=>{
 const env=await setup();try {
  const started=await env.manager.start('apples',postalCode);
  const first=await env.manager.progress(started.jobId);
  assert.equal(first.finished,false);assert.deepEqual(first.readyRetailers,['saveonfoods']);
  assert.equal(first.catalog.provisional,false);assert.ok(first.catalog.prices.length);
  assert.ok(first.catalog.products.every(p=>p.retailer==='saveonfoods'&&!p.provisional));
  assert.ok(first.preview.products.some(p=>p.retailer==='nofrills'&&p.provisional));
  assert.ok(first.catalog.searchState.inProgress);
  const disk=await env.catalog.read(postalCode);
  assert.equal(disk.searchState.jobId,started.jobId);assert.ok(disk.products.every(p=>!p.provisional));
  assert.ok(disk.prices.every(price=>disk.products.find(p=>p.id===price.productId).retailer==='saveonfoods'));
  env.advance();env.finish();
  const final=await env.manager.progress(started.jobId);
  assert.equal(final.finished,true);assert.equal(final.catalog.searchState.inProgress,false);
  assert.equal(final.catalog.products.length,60);assert.equal(final.catalog.prices.length,56);
  assert.equal(env.counts().starts,1);assert.equal(final.jobId,started.jobId);
 }finally{await env.close();}
});
test('the shopping view promotes only saved products; running provider rows stay previews',async()=>{
 const env=await setup();try {
  const start=await env.manager.start('apples');const job=await env.manager.progress(start.jobId);
  const view=shoppingSearchView(job.catalog,job);
  assert.ok(view.products.filter(p=>p.retailer==='saveonfoods').every(p=>!p.provisional));
  assert.ok(view.products.filter(p=>p.retailer!=='saveonfoods').every(p=>p.provisional));
  const ids=new Set(job.readyProductIds);
  assert.ok(view.prices.filter(p=>ids.has(p.productId)).every(p=>!p.provisional));
  assert.ok(view.prices.filter(p=>!ids.has(p.productId)).every(p=>p.provisional));
  const unready=shoppingSearchView(job.catalog,{...job,readyProductIds:[]});
  assert.ok(unready.products.every(p=>p.provisional));
 }finally{await env.close();}
});
test('repeat checks and clicks share the job and do not repeatedly save a completed provider',async()=>{
 const env=await setup();try {
  const first=await env.manager.start('apples');
  const [a,b]=await Promise.all([env.manager.progress(first.jobId),env.manager.progress(first.jobId)]);
  assert.equal(a.jobId,b.jobId);assert.equal(env.counts().reads,1);assert.equal(env.counts().saves,1);
  await env.manager.start('apples');await assert.rejects(env.manager.start('milk'),/Another grocery search/);
  env.advance();await env.manager.progress(first.jobId);
  assert.deepEqual(env.counts(),{starts:1,reads:2,saves:1});
 }finally{await env.close();}
});
test('a disk failure cannot make an uncommitted provider buyable; retry saves the same run',async()=>{
 const env=await setup();try {
  const first=await env.manager.start('apples');env.failSave();
  await assert.rejects(env.manager.progress(first.jobId),/save failure/);
  assert.equal((await env.catalog.read()).products.length,0);
  env.advance();const retry=await env.manager.progress(first.jobId);
  assert.deepEqual(retry.readyRetailers,['saveonfoods']);assert.equal(env.counts().starts,1);
 }finally{await env.close();}
});
test('a failed remaining provider keeps earlier confirmed products and closes the search',async()=>{
 const env=await setup();try {
  const first=await env.manager.start('apples');const early=await env.manager.progress(first.jobId);
  env.advance();env.failLob();const final=await env.manager.progress(first.jobId);
  assert.equal(final.finished,true);assert.equal(final.error,null);
  assert.equal(final.catalog.products.length,early.catalog.products.length);
  assert.equal(final.catalog.searchState.inProgress,false);
  assert.equal(final.storeStatuses.filter(s=>s.status==='failed').length,2);
  assert.ok(final.catalog.products.every(p=>p.retailer==='saveonfoods'));
 }finally{await env.close();}
});
test('all-provider failure preserves the prior saved catalogue',async()=>{
 const env=await setup();try {
  const previous=await env.catalog.saveCompleted(records('SUCCEEDED','SUCCEEDED'),['apples']);
  const first=await env.manager.start('apples');env.failAll();
  const final=await env.manager.progress(first.jobId);
  assert.equal(final.finished,true);assert.ok(final.error);
  assert.equal((await env.catalog.read()).version,previous.version);
 }finally{await env.close();}
});
test('wrong run or postal area is rejected before any provider is saved',async()=>{
 let saves=0;
 const manager=createGrocerySearch({catalog:{read:async()=>({}),saveCompleted:async()=>{saves++;}},
  startRun:async()=>({runId:'RunA',datasetId:'DataA'}),
  readRun:async()=>({runId:'Wrong',datasetId:'DataA',postalCode,finished:false,records:records()})});
 const job=await manager.start('apples');await assert.rejects(manager.progress(job.jobId),/does not match/);assert.equal(saves,0);
});
test('an unconfirmed missing provider is not shown as still searching after the known runs end',async()=>{
 const env=await setup();try {
  const manager=createGrocerySearch({catalog:env.catalog,clock:()=>now,
   startRun:async()=>({runId:'Known',datasetId:'KnownData'}),
   readRun:async()=>({runId:'Known',datasetId:'KnownData',postalCode,finished:true,succeeded:true,status:'SUCCEEDED',
    records:adaptActorResults([{key:'loblaws',status:'SUCCEEDED',finished:true,startedAt:'2026-12-09T15:23:00Z',records:fixture.loblaws}],'apples')})});
  const start=await manager.start('apples');const end=await manager.progress(start.jobId);
  assert.equal(end.finished,true);assert.equal(end.storeStatuses.find(s=>s.retailer==='saveonfoods').status,'failed');
  assert.ok(!end.readyRetailers.includes('saveonfoods'));
 }finally{await env.close();}
});
test('a slow provider cannot block a finished provider; completed datasets are cached and polling uses GET only',async()=>{
 const oldFetch=globalThis.fetch,oldToken=process.env.APIFY_TOKEN;
 process.env.APIFY_TOKEN='offline-test-token';let release;const pending=new Promise(resolve=>{release=resolve;});const calls=[];
 const reply=data=>({ok:true,json:async()=>data});
 const job={query:'apples',postalCode,runId:'LobRun',datasetId:'LobData',runs:[{key:'loblaws',runId:'LobRun',datasetId:'LobData'},{key:'saveon',runId:'SaveRun',datasetId:'SaveData'}]};
 globalThis.fetch=async(url,options={})=>{
  calls.push(String(url));assert.equal(options.method,'GET');
  if(String(url).includes('/actor-runs/LobRun'))return pending;
  if(String(url).includes('/actor-runs/SaveRun'))return reply({data:{id:'SaveRun',defaultDatasetId:'SaveData',status:'SUCCEEDED',startedAt:'2026-12-09T15:23:00Z'}});
  return reply(String(url).includes('SaveData')?fixture.saveon:fixture.loblaws);
 };
 try {
  const early=await readGroceryRun(job);assert.equal(early.finished,false);
  assert.equal(early.records.at(-1).retailer_status.saveonfoods.status,'success');
  assert.equal(early.records.at(-1).retailer_status.nofrills.status,'loading');
  release(reply({data:{id:'LobRun',defaultDatasetId:'LobData',status:'SUCCEEDED',startedAt:'2026-12-09T15:23:00Z'}}));
  await tick();const final=await readGroceryRun(job);assert.equal(final.finished,true);
  assert.equal(calls.filter(url=>url.includes('/actor-runs/SaveRun')).length,1);
  assert.equal(calls.filter(url=>url.includes('/datasets/SaveData/')).length,1);
  assert.equal(calls.length,4);
 }finally{globalThis.fetch=oldFetch;if(oldToken===undefined)delete process.env.APIFY_TOKEN;else process.env.APIFY_TOKEN=oldToken;}
});
test('repeated provider errors pause polling without discarding another provider or accepting a foreign dataset',async()=>{
 const oldFetch=globalThis.fetch,oldToken=process.env.APIFY_TOKEN;
 process.env.APIFY_TOKEN='offline-test-token';
 const job={query:'apples',postalCode,runId:'BadRun',datasetId:'BadData',runs:[{key:'loblaws',runId:'BadRun',datasetId:'BadData'},{key:'saveon',runId:'SaveRun2',datasetId:'SaveData2'}]};
 const reply=data=>({ok:true,json:async()=>data});
 let badDatasetReads=0;
 globalThis.fetch=async(url,options={})=>{
  assert.equal(options.method,'GET');
  if(String(url).includes('/actor-runs/BadRun'))return reply({data:{id:'BadRun',defaultDatasetId:'ForeignData',status:'SUCCEEDED'}});
  if(String(url).includes('/actor-runs/SaveRun2'))return reply({data:{id:'SaveRun2',defaultDatasetId:'SaveData2',status:'SUCCEEDED',startedAt:'2026-12-09T15:23:00Z'}});
  if(!String(url).includes('/datasets/SaveData2/'))badDatasetReads++;
  return reply(fixture.saveon);
 };
 try {
  let result;
  for(let i=0;i<3;i++){result=await readGroceryRun(job);await tick();}
  assert.equal(result.finished,false);assert.equal(result.progressPaused,true);
  assert.equal(result.records.at(-1).retailer_status.saveonfoods.status,'success');
  assert.ok(result.records.filter(r=>r._type==='comparison').every(r=>r.retailer==='saveonfoods'));
  assert.equal(badDatasetReads,0);
 }finally{globalThis.fetch=oldFetch;if(oldToken===undefined)delete process.env.APIFY_TOKEN;else process.env.APIFY_TOKEN=oldToken;}
});
