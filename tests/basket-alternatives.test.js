import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {adaptActorResults} from '../server/actor-results.js';
import {normalizeGroceries} from '../server/grocery-catalog.js';
import {compareCatalogBasket} from '../shared/compare.js';
import {eligibleAlternatives,compareWithAlternatives,isSuggestedAlternative} from '../shared/basket-alternatives.js';
const now=Date.parse('2026-12-05T21:00:00Z');
const query='Dempster’s Ancient Grains Bread';
const providers=await Promise.all(['loblaws','saveon'].map(async key=>({key,status:'SUCCEEDED',finished:true,startedAt:'2026-12-05T20:50:00Z',records:JSON.parse(await readFile(new URL(`./fixtures/bread-${key}.json`,import.meta.url)))})));
const catalog=normalizeGroceries(adaptActorResults(providers,query),now,[query]);
const original=catalog.products.find(p=>p.reportedBarcode==='00068721712619');
const items=[{productId:original.id,quantity:2}];
const exact=compareCatalogBasket(items,catalog,{now});
const target=exact.stores.find(s=>!s.complete);
test('real bread exports: absence is not another brands invalid barcode',()=>{
 assert.ok(original);assert.equal(exact.stores.filter(s=>s.complete).length,1);
 for(const s of exact.stores.filter(s=>!s.complete))assert.notEqual(s.lines[0].reasonCode,'barcode_invalid');
});
test('alternatives require explicit approval; approved branch total includes quantity',()=>{
 const choices=eligibleAlternatives(items[0],target.storeId,catalog,{now});
 const choice=choices.find(c=>c.suggested);assert.ok(choice);
 assert.equal(compareWithAlternatives(items,catalog,{}, {now}).stores.find(s=>s.storeId===target.storeId).complete,false);
 const result=compareWithAlternatives(items,catalog,{[`${target.storeId}:${original.id}`]:choice.product.id},{now});
 const store=result.stores.find(s=>s.storeId===target.storeId);
 assert.equal(store.complete,true);assert.equal(store.totalCents,choice.line.cents*2);assert.equal(store.substitutionCount,1);
 assert.equal(compareCatalogBasket(items,catalog,{now}).stores.find(s=>s.storeId===target.storeId).complete,false);
});
test('wrong branch and expired approvals cannot create a completed basket',()=>{
 assert.equal(compareWithAlternatives(items,catalog,{[`${target.storeId}:${original.id}`]:original.id},{now}).stores.find(s=>s.storeId===target.storeId).complete,false);
 assert.equal(eligibleAlternatives(items[0],target.storeId,catalog,{now:now+86400001}).length,0);
});
test('suggestions keep size, bread type and explicit variants distinct',()=>{
 assert.equal(isSuggestedAlternative({name:'Ancient Grains Bread',size:'600 g'},{name:'White Bread',size:'600 g'}),false);
 assert.equal(isSuggestedAlternative({name:'Ancient Grains Bread',size:'600 g'},{name:'Ancient Grains Bread',size:'400 g'}),false);
});
test('unrelated grocery products and unsupported types never become alternatives',()=>{
 const bread={name:'Ancient Grains Bread',size:'600 g'};
 for(const name of ['Strawberry Jam','Peanut Butter','Bread Crumbs','Chicken Soup','Chocolate Eggs'])assert.equal(isSuggestedAlternative(bread,{name,size:'600 g'}),false);
 assert.equal(isSuggestedAlternative({name:'Butter',size:'454 g'},{name:'Butter Cookies',size:'454 g'}),false);
 assert.equal(isSuggestedAlternative({name:'Eggs',size:'12 pack'},{name:'Egg Noodles',size:'12 pack'}),false);
 assert.equal(isSuggestedAlternative({name:'Mystery Food',size:'500 g'},{name:'Mystery Food',size:'500 g'}),false);
});
test('dietary, flavour, structure and type restrictions survive ranking',()=>{
 for(const [a,b,size] of [['Seedless Strawberry Jam','Strawberry Jam','250 ml'],['Gluten Free Bread','Bread','600 g'],['Oat Milk','Almond Milk','1 L'],['Potato Chips','Tortilla Chips','200 g'],['Strawberry Yogurt','Vanilla Yogurt','500 g']])assert.equal(isSuggestedAlternative({name:a,size},{name:b,size}),false,`${a} vs ${b}`);
});
test('best bread suggestion ranks matching ancient-grain style before cheap unrelated bread',()=>{
 const candidates=eligibleAlternatives(items[0],target.storeId,catalog,{now});
 assert.ok(candidates.length);assert.match(candidates[0].product.name,/ancient/i);
 assert.ok(candidates.every(c=>/bread/i.test(c.product.name)));
 assert.ok(candidates.every(c=>c.product.size==='600 g'));
 for(let i=1;i<candidates.length;i++)assert.ok(candidates[i-1].score>=candidates[i].score);
 const excluded=candidates[0].product.id;
 assert.ok(!eligibleAlternatives(items[0],target.storeId,catalog,{now,excludedProductIds:[excluded]}).some(c=>c.product.id===excluded));
});

test('comparison waits for every eligible branch; final winner uses approved basket price',async()=>{
 const {prepareAlternativeComparison}=await import('../shared/basket-alternatives.js');
 const first=prepareAlternativeComparison(items,catalog,{}, {now});
 assert.equal(first.ready,false);assert.equal(first.pending,2);
 const approved={};
 for(const s of first.validStores){
   if(!s.complete){const c=eligibleAlternatives(items[0],s.storeId,catalog,{now})[0];approved[`${s.storeId}:${original.id}`]=c.product.id;}
 }
 const done=prepareAlternativeComparison(items,catalog,approved,{now});
 assert.equal(done.ready,true);assert.equal(done.pending,0);
 assert.equal(done.ranked.length,3);
 assert.ok(done.ranked[0].totalCents<done.ranked.find(s=>s.lines[0].substitution!==true).totalCents);
 delete approved[Object.keys(approved)[0]];
 assert.equal(prepareAlternativeComparison(items,catalog,approved,{now}).ready,false);
});
test('branches with no suitable alternative are explicitly excluded',async()=>{
 const {prepareAlternativeComparison}=await import('../shared/basket-alternatives.js');
 const saveOnly={...catalog,products:catalog.products.filter(p=>p.storeId===original.storeId)};
 const flow=prepareAlternativeComparison(items,saveOnly,{}, {now});
 assert.equal(flow.excludedStoreIds.length,2);assert.equal(flow.validStores.length,1);assert.equal(flow.ready,true);
});
