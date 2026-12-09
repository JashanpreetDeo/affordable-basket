// Real App + cloud controls with fake Supabase and grocery responses. No live calls.
import {JSDOM} from 'jsdom';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import path from 'node:path';
const require=createRequire(import.meta.url);
const now=Date.parse('2026-12-09T16:00:00Z'),userId='11111111-1111-4111-8111-111111111111';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:4173/#/basket',pretendToBeVisual:true});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,localStorage:dom.window.localStorage,sessionStorage:dom.window.sessionStorage,requestAnimationFrame:dom.window.requestAnimationFrame.bind(dom.window),cancelAnimationFrame:dom.window.cancelAnimationFrame.bind(dom.window),IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});window.scrollTo=()=>{};window.confirm=()=>true;
const products=[{id:1,name:'Milk',manufacturerBrand:'Example',retailer:'nofrills',retailerProductId:'milk',storeId:1,size:'2 L',postalCode:'V3S 0C3',sourceUrl:'https://www.nofrills.ca/p/milk'},{id:2,name:'Eggs',manufacturerBrand:'Example',retailer:'nofrills',retailerProductId:'eggs',storeId:1,size:'12 ea',postalCode:'V3S 0C3',sourceUrl:'https://www.nofrills.ca/p/eggs'}];
let catalog={mode:'apify',version:'old',postalCode:'V3S 0C3',products,stores:[{id:1,name:'No Frills'}],prices:products.map(p=>({productId:p.id,storeId:1,postalCode:'V3S 0C3',cents:400,updatedAt:new Date(now-26*3600000).toISOString()}))};
const savedItems=[{productId:1,quantity:2,snapshot:products[0]},{productId:2,quantity:1,snapshot:products[1]}];
let loads=0;
globalThis.cloudClient={auth:{getUser:async()=>({data:{user:{id:userId}},error:null}),getSession:async()=>({data:{session:{user:{id:userId,email:'test@example.com'}}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>{loads++;return {data:{items:savedItems,revision:1,updated_at:'2026-12-01T00:00:00Z'},error:null};}};return q;}};
const oldNow=Date.now,oldTimeout=globalThis.setTimeout;Date.now=()=>now;
globalThis.setTimeout=(callback,ms,...args)=>oldTimeout(callback,ms===4000?0:ms,...args);
let posts=0,gets=0,query='',blockProgress=false;
globalThis.fetch=async(url,options={})=>{
 if(String(url).startsWith('/api/catalog?')){gets++;return {ok:true,json:async()=>catalog};}
 if(options.method==='POST'){
  posts++;assert.equal(url,'/api/groceries/search');query=JSON.parse(options.body).query;
  return {ok:true,json:async()=>({jobId:'refresh-1',query,postalCode:'V3S 0C3',finished:false})};
 }
 assert.ok(String(url).startsWith('/api/groceries/search/refresh-1'));
 if(blockProgress)return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>{const error=new Error('Aborted');error.name='AbortError';reject(error);},{once:true}));
 catalog={...catalog,version:'fresh',prices:catalog.prices.map(p=>({...p,cents:p.productId===1?700:400,updatedAt:new Date(now).toISOString()}))};
 return {ok:true,json:async()=>({jobId:'refresh-1',query,postalCode:'V3S 0C3',finished:true,catalog})};
};
await require('esbuild').build({entryPoints:['src/App.jsx'],outfile:'.saved-basket-ui.cjs',bundle:true,platform:'node',format:'cjs',jsx:'automatic',external:['react','react-dom','react-dom/client','lucide-react','@supabase/supabase-js'],loader:{'.css':'empty'},plugins:[{name:'mock',setup(b){
 b.onResolve({filter:/supabase-client\.js$/},()=>({path:'client',namespace:'mock'}));
 b.onResolve({filter:/account-session\.js$/},()=>({path:'session',namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='session'?`export function useAccountSession(){return {loading:false,userId:${JSON.stringify(userId)}};}`:'export const supabase=globalThis.cloudClient; export const accountSetupError=null; export const recoveryLink=false; export const accountLinkError=null;',loader:'js'}));
}}]});
const React=await import('react'),{act}=React,{createRoot}=await import('react-dom/client');const {App}=require('../.saved-basket-ui.cjs');const root=createRoot(document.getElementById('root'));
const clickLoad=async()=>act(async()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='Load saved basket');assert.ok(button);assert.equal(button.disabled,false);button.click();await new Promise(r=>oldTimeout(r,40));});
try{
 await act(async()=>{root.render(React.createElement(App));await new Promise(r=>oldTimeout(r,20));});
 assert.equal(posts,0,'Opening the page/metadata check must not start a paid search');
 await clickLoad();
 assert.equal(posts,1,'One search updated both items; no second paid query was needed');
 assert.equal(document.querySelectorAll('.basket-item').length,2);
 assert.ok(document.querySelector('.ab-basket-subtotal').textContent.includes('$18.00'));
 assert.ok(document.body.textContent.includes('updated prices'));
 await clickLoad();assert.equal(posts,1,'Reloading fresh prices must not start a new paid search');
 assert.ok(document.body.textContent.includes('prices are up to date'));
 assert.equal(loads,3,'Metadata read plus two user loads');
 // A user can stop the remaining automatic searches without losing the list.
 catalog={...catalog,prices:catalog.prices.map(p=>({...p,updatedAt:new Date(now-26*3600000).toISOString()}))};
 localStorage.clear();blockProgress=true;
 await clickLoad();assert.equal(posts,2);
 await act(async()=>{const stop=[...document.querySelectorAll('button')].find(b=>b.textContent==='Stop price updates');assert.ok(stop);stop.click();await new Promise(r=>oldTimeout(r,10));});
 assert.equal(posts,2);assert.equal(document.querySelectorAll('.basket-item').length,2);
 assert.ok(document.body.textContent.includes('Price updates stopped'));
 console.log('Saved-basket UI passed: no start on mount, automatic refresh on load, quantity preservation, updated subtotal and no paid search on fresh reload.');
}finally{await act(async()=>root.unmount());Date.now=oldNow;globalThis.setTimeout=oldTimeout;dom.window.close();}
