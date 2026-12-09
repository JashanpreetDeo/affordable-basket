// Render the real React pages against exported grocery data. No paid or cloud calls.
import {JSDOM} from 'jsdom';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {adaptActorResults} from '../server/actor-results.js';
import {normalizeGroceries} from '../server/grocery-catalog.js';
const require=createRequire(import.meta.url);
const now=Date.parse('2026-12-09T15:25:00Z');
const providers=await Promise.all(['loblaws','saveon'].map(async key=>({key,status:'SUCCEEDED',finished:true,startedAt:'2026-12-09T15:23:00Z',records:JSON.parse(await readFile(new URL(`./fixtures/apples-${key}.json`,import.meta.url)))})));
const catalog=normalizeGroceries(adaptActorResults(providers,'apples'),now,['apples']);
const original=catalog.products.find(p=>p.retailer==='saveonfoods'&&p.reportedPlu==='3283');
// An ineligible price must not hide its product when filtering by branch.
const unavailable=catalog.products.find(p=>p.retailer==='saveonfoods'&&p.reportedPlu==='3293');
catalog.prices=catalog.prices.filter(p=>p.productId!==unavailable.id);
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:4173/#/shop',pretendToBeVisual:true});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,localStorage:dom.window.localStorage,sessionStorage:dom.window.sessionStorage,requestAnimationFrame:dom.window.requestAnimationFrame.bind(dom.window),cancelAnimationFrame:dom.window.cancelAnimationFrame.bind(dom.window),IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
window.scrollTo=()=>{};window.HTMLElement.prototype.scrollIntoView=()=>{};
const oldNow=Date.now;Date.now=()=>now;
const calls=[];
globalThis.fetch=async(url,options={})=>{calls.push([String(url),options.method??'GET']);assert.ok(String(url).startsWith('/api/catalog?'),'UI must not start a search during this test');return {ok:true,json:async()=>catalog};};
await require('esbuild').build({entryPoints:['src/App.jsx'],outfile:'.weighted-produce-ui-check.cjs',bundle:true,platform:'node',format:'cjs',jsx:'automatic',external:['react','react-dom','react-dom/client','lucide-react','@supabase/supabase-js'],loader:{'.css':'empty'},plugins:[{name:'mock',setup(b){b.onResolve({filter:/supabase-client\.js$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=null; export const accountSetupError="Test only"; export const recoveryLink=false; export const accountLinkError=null;',loader:'js'}));}}]});
const {App,basketKey,selectedBasketSubtotal}=require('../.weighted-produce-ui-check.cjs');
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act}=React;
let root=createRoot(document.getElementById('root'));
const findButton=(container,label)=>[...container.querySelectorAll('button')].find(button=>button.textContent.trim()===label);
async function enter(input,value) {
 assert.ok(input);
 await act(async()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new window.Event('input',{bubbles:true}));input.dispatchEvent(new window.Event('change',{bubbles:true}));});
}
async function navigate(hash) {await act(async()=>{window.location.hash=hash;window.dispatchEvent(new window.HashChangeEvent('hashchange'));});}
try {
 await act(async()=>root.render(React.createElement(App)));
 const saveFilter=[...document.querySelectorAll('.filters button')].find(button=>button.textContent.includes('Save-On-Foods'));
 await act(async()=>saveFilter.click());
 let cards=[...document.querySelectorAll('article.product')];
 assert.equal(cards.length,20);
 const jazz=cards.find(card=>card.textContent.includes(unavailable.name));
 assert.ok(jazz);assert.ok(jazz.querySelector('button.add').disabled);
 assert.ok(jazz.textContent.includes('price unavailable'));
 const honey=cards.find(card=>card.textContent.includes(original.name));
 assert.ok(honey.textContent.includes('$11.00'));assert.ok(honey.textContent.includes('per kg'));
 await enter(honey.querySelector('input[type=number]'),'0.5');
 assert.ok(honey.querySelector('button.add').getAttribute('aria-label').includes('0.5 kg'));
 await act(async()=>honey.querySelector('button.add').click());
 await navigate('#/basket');
 assert.ok(document.querySelector('.ab-basket-subtotal').textContent.includes('$5.50'));
 assert.ok(document.querySelector('.ab-basket-subtotal').textContent.includes('Estimated subtotal'));
 await enter(document.querySelector('.basket-item input[type=number]'),'0.75');
 assert.ok(document.querySelector('.ab-basket-subtotal').textContent.includes('$8.25'));
 assert.equal(JSON.parse(localStorage.getItem(basketKey('apify')))[0].weightGrams,750);
 await act(async()=>root.unmount());root=createRoot(document.getElementById('root'));
 await act(async()=>root.render(React.createElement(App)));
 assert.equal(document.querySelector('.basket-item input[type=number]').value,'0.75');
 assert.ok(document.querySelector('.ab-basket-subtotal').textContent.includes('$8.25'));
 await navigate('#/compare');
 const compare=findButton(document.querySelector('.ab-alternatives'),'Compare prices');
 assert.ok(compare&&!compare.disabled);
 await act(async()=>compare.click());
 assert.ok(document.querySelector('.ab-final-winner').textContent.includes('No Frills'));
 assert.ok(document.querySelector('.ab-final-winner').textContent.includes('$6.27'));
 assert.ok(document.querySelector('.ab-final-winner').textContent.includes('ESTIMATED'));
 assert.ok(document.querySelector('.ab-alternatives details').textContent.includes('0.75 kg'));
 const invalid=selectedBasketSubtotal([{productId:original.id,quantity:1}],catalog,now);
 assert.equal(invalid.complete,false);
 assert.ok(calls.every(([,method])=>method==='GET'));
 console.log('Weighted UI passed: branch filter, unavailable product, /kg price, weight input, basket subtotal, local restore and all-store comparison. No paid requests.');
}finally{await act(async()=>root.unmount());Date.now=oldNow;dom.window.close();}
