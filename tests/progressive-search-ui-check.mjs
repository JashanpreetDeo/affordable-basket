// Real React + search manager + JSON catalog; network providers are mocked.
import {JSDOM} from 'jsdom';
import {createRequire} from 'node:module';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {setImmediate as tick} from 'node:timers/promises';
import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {adaptActorResults} from '../server/actor-results.js';
import {createGroceryCatalog} from '../server/grocery-catalog.js';
import {createGrocerySearch} from '../server/grocery-search.js';
const require=createRequire(import.meta.url);
let now=Date.parse('2026-12-09T15:25:00Z'),stage=0,starts=0;
const fixtures=await Promise.all(['loblaws','saveon'].map(async key=>[key,JSON.parse(await readFile(new URL(`./fixtures/apples-${key}.json`,import.meta.url)))]));
const dir=await mkdtemp(path.join(os.tmpdir(),'basket-progress-ui-'));
const catalog=createGroceryCatalog({cacheFile:path.join(dir,'catalog.json'),clock:()=>now});
const manager=createGrocerySearch({catalog,clock:()=>now,
 startRun:async()=>{starts++;return {runId:'RunA',datasetId:'DataA',status:'RUNNING'};},
 readRun:async()=>({runId:'RunA',datasetId:'DataA',postalCode:'V3S 0C3',finished:stage===2,succeeded:stage===2,status:stage===2?'SUCCEEDED':'RUNNING',
  records:adaptActorResults(fixtures.map(([key,rows])=>({key,status:stage===2||(stage===1&&key==='saveon')?'SUCCEEDED':'RUNNING',finished:stage===2||(stage===1&&key==='saveon'),startedAt:'2026-12-09T15:23:00Z',records:stage?rows:[]})),'apples')}),
});
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:4173/#/shop',pretendToBeVisual:true});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,localStorage:dom.window.localStorage,sessionStorage:dom.window.sessionStorage,requestAnimationFrame:dom.window.requestAnimationFrame.bind(dom.window),cancelAnimationFrame:dom.window.cancelAnimationFrame.bind(dom.window),IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
window.scrollTo=()=>{};window.HTMLElement.prototype.scrollIntoView=()=>{};
const oldNow=Date.now,oldTimeout=globalThis.setTimeout,oldClear=globalThis.clearTimeout,oldFetch=globalThis.fetch;
Date.now=()=>now;
const polls=[];
globalThis.setTimeout=(fn,delay,...args)=>{if(delay===4000||delay===10000){const entry={fn,active:true};polls.push(entry);return entry;}return oldTimeout(fn,delay,...args);};
globalThis.clearTimeout=timer=>{if(timer&&typeof timer==='object'&&'active' in timer)timer.active=false;else oldClear(timer);};
const calls=[];
globalThis.fetch=async(url,options={})=>{
 calls.push({url:String(url),method:options.method??'GET'});
 let data;
 if(String(url).startsWith('/api/catalog?'))data=await catalog.read();
 else if(options.method==='POST'){const body=JSON.parse(options.body);data=await manager.start(body.query,body.postalCode);}
 else data=await manager.progress(String(url).split('/').at(-1).split('?')[0]);
 return {ok:true,json:async()=>data};
};
await require('esbuild').build({entryPoints:['src/App.jsx'],outfile:'.progressive-search-ui.cjs',bundle:true,platform:'node',format:'cjs',jsx:'automatic',external:['react','react-dom','react-dom/client','lucide-react','@supabase/supabase-js'],loader:{'.css':'empty'},plugins:[{name:'mock',setup(b){b.onResolve({filter:/supabase-client\.js$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=null;export const accountSetupError="Offline test";export const recoveryLink=false;export const accountLinkError=null;',loader:'js'}));}}]});
const {App,basketKey}=require('../.progressive-search-ui.cjs');
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act}=React;
let root=createRoot(document.getElementById('root'));
async function input(element,value){await act(async()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(element,value);element.dispatchEvent(new window.Event('input',{bubbles:true}));});}
async function page(hash){await act(async()=>{window.location.hash=hash;window.dispatchEvent(new window.HashChangeEvent('hashchange'));});}
async function waitFor(predicate){for(let attempt=0;attempt<100;attempt++){if(predicate())return;await act(async()=>tick());}assert.ok(predicate(),'UI settled after asynchronous file reads');}
async function poll(){const next=polls.find(p=>p.active);assert.ok(next,'scheduled progress check');next.active=false;now+=4000;await act(async()=>next.fn());}
try {
 await act(async()=>root.render(React.createElement(App)));
 await input(document.querySelector('input[aria-label="Search groceries"]'),'apples');
 await act(async()=>document.querySelector('.ab-grocery-search').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
 assert.ok(document.querySelector('.ab-search-spinner'),'search has an animated spinner');
 assert.equal(document.querySelectorAll('.ab-search-skeleton').length,4);
 assert.equal(document.querySelector('.refresh-button').disabled,true);
 stage=1;await poll();
 assert.ok(document.querySelector('.ab-search-progress').textContent.includes('You can add products from ready stores'));
 const save=[...document.querySelectorAll('article.product')].find(card=>card.textContent.includes('Apples - Honeycrisp, Large'));
 const nofrills=[...document.querySelectorAll('article.product')].find(card=>card.textContent.includes('Honeycrisp Apples')&&card.textContent.includes('No Frills')&&!card.textContent.includes('Bag'));
 assert.ok(save);assert.equal(save.querySelector('button.add').disabled,false);
 assert.ok(nofrills);assert.equal(nofrills.querySelector('button.add').disabled,true,'running provider rows stay previews');
 assert.ok(!save.textContent.includes('preview price'));
 await act(async()=>save.querySelector('button.add').click());
 assert.equal(document.querySelector('.ab-nav-basket-count').textContent,'1');
 await page('#/basket');
 assert.ok(document.querySelector('.ab-basket-subtotal').textContent.includes('$11.00'));
 const weight=document.querySelector('.basket-item input[type=number]');assert.equal(weight.disabled,false);
 await input(weight,'0.75');
 assert.ok(document.querySelector('.ab-basket-subtotal').textContent.includes('$8.25'));
 assert.equal(document.querySelector('.ab-remove-item').disabled,false);
 await page('#/compare');
 assert.ok(document.querySelector('.ab-search-comparison-wait'));
 assert.equal(document.querySelector('.ab-final-winner'),null,'no premature winner');
 assert.equal(document.querySelector('.ab-alternatives'),null);
 // Reload mid-search: resume GET checks and preserve the selected grams.
 await act(async()=>root.unmount());root=createRoot(document.getElementById('root'));
 await act(async()=>root.render(React.createElement(App)));
 await waitFor(()=>document.querySelector('.ab-search-comparison-wait'));
 assert.ok(document.querySelector('.ab-search-comparison-wait'));
 stage=2;await poll();
 assert.equal(document.querySelector('.ab-search-progress'),null);
 assert.equal(document.querySelector('.ab-search-comparison-wait'),null);
 assert.ok(document.querySelector('.ab-alternatives'));
 const compare=[...document.querySelectorAll('.ab-alternatives button')].find(button=>button.textContent==='Compare prices');
 assert.ok(compare&&!compare.disabled);await act(async()=>compare.click());
 assert.ok(document.querySelector('.ab-final-winner').textContent.includes('No Frills'));
 assert.ok(document.querySelector('.ab-final-winner').textContent.includes('$6.27'));
 await page('#/basket');assert.equal(document.querySelector('.basket-item input[type=number]').value,'0.75');
 assert.equal(JSON.parse(localStorage.getItem(basketKey('apify')))[0].weightGrams,750);
 assert.equal(starts,1);assert.equal(calls.filter(call=>call.method==='POST').length,1);
 console.log('Progressive UI passed: loading animation/skeleton, early ready-store add, blocked running previews, editable basket weights, reload/resume, preserved basket and delayed comparison; one search POST.');
}finally{
 await act(async()=>root.unmount());Date.now=oldNow;globalThis.setTimeout=oldTimeout;globalThis.clearTimeout=oldClear;globalThis.fetch=oldFetch;dom.window.close();await rm(dir,{recursive:true,force:true});
}
