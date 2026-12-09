import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {adaptActorResults} from '../server/actor-results.js';
import {normalizeGroceries} from '../server/grocery-catalog.js';
import {compareCatalogBasket} from '../shared/compare.js';
import {eligibleAlternatives,compareWithAlternatives,isSuggestedAlternative} from '../shared/basket-alternatives.js';
import {classifyProduct} from '../shared/product-classification.js';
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
 assert.equal(isSuggestedAlternative({name:'Ancient Grains Bread',size:'600 g'},{name:'Ancient Grains Bread',size:'400 g'}),true);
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
 // The category can establish bread even when its name is "Multigrain Miche Sliced".
 assert.ok(candidates.every(c=>classifyProduct(c.product).type==='bread'));
 assert.ok(candidates.every(c=>c.plan.supplied>=c.plan.wanted));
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

test('flexible count mass and volume use whole packages and expose surplus',async()=>{
 const {packagePlan}=await import('../shared/basket-alternatives.js');
 assert.deepEqual(packagePlan('30 ea','12 ea'),{packages:3,wanted:30,supplied:36,extra:6,unit:'items'});
 assert.equal(packagePlan('30 ea','12 ea',2).packages,5);
 assert.equal(packagePlan('1 L','250 ml').packages,4);
 assert.equal(packagePlan('600 g','400 g').extra,200);
 assert.equal(packagePlan('30 ea','500 g'),null);
 assert.equal(packagePlan('unknown','12 ea'),null);
 assert.equal(packagePlan('1000 ea','1 ea'),null);
});
test('organics and free range require explicit preference opt-in; diet cannot be relaxed',async()=>{
 const {alternativeFit}=await import('../shared/basket-alternatives.js');
 const egg={name:'Organics Free-Range Large Brown Eggs',size:'30 ea'};
 assert.ok(alternativeFit(egg,{name:'Organic Free Range Large Brown Eggs',size:'12 ea'}));
 assert.equal(alternativeFit(egg,{name:'Large Brown Eggs',size:'12 ea'}),null);
 const relaxed=alternativeFit(egg,{name:'Large Brown Eggs',size:'12 ea'},{allowPreferenceDifferences:true});
 assert.ok(relaxed.differences.some(d=>d.includes('organic')));assert.ok(relaxed.differences.some(d=>d.includes('free-range')));
 assert.equal(alternativeFit({name:'Gluten Free Bread',size:'600 g'},{name:'Bread',size:'400 g'},{allowPreferenceDifferences:true}),null);
});
test('replacement totals use purchased cartons, not original basket quantity',()=>{
 const candidate=catalog.products.find(p=>p.storeId===target.storeId);
 const transformed={...catalog,products:catalog.products.map(p=>p.id===original.id?{...p,name:'Organic Free Range Large Brown Eggs',size:'30 ea',categoryPath:'Food > Eggs',categoryName:'Eggs'}:p.id===candidate.id?{...p,name:'Organic Free Range Large Brown Eggs',size:'12 ea',categoryPath:'Food > Eggs',categoryName:'Eggs'}:p)};
 const choice=eligibleAlternatives([{productId:original.id,quantity:1}][0],target.storeId,transformed,{now}).find(c=>c.product.id===candidate.id);
 assert.ok(choice);assert.equal(choice.line.quantity,3);
 const result=compareWithAlternatives([{productId:original.id,quantity:1}],transformed,{[`${target.storeId}:${original.id}`]:candidate.id},{now});
 const store=result.stores.find(s=>s.storeId===target.storeId);
 assert.equal(store.totalCents,choice.line.cents*3);assert.equal(store.lines[0].packagePlan.extra,6);
});
test('manual replacement counts update costs, shortfall and final quantity',async()=>{
 const {alternativeQuantityKey}=await import('../shared/basket-alternatives.js');
 const item={productId:original.id,quantity:1};
 const candidate=catalog.products.find(p=>p.storeId===target.storeId);
 const c={...catalog,products:catalog.products.map(p=>p.id===original.id?{...p,name:'Large Brown Eggs',size:'30 ea',categoryPath:'Food > Eggs',categoryName:'Eggs'}:p.id===candidate.id?{...p,name:'Large Brown Eggs',size:'12 ea',categoryPath:'Food > Eggs',categoryName:'Eggs'}:p)};
 const key=alternativeQuantityKey(item,target.storeId,candidate.id);
 for(const count of [1,2,3,4]){
  const opts={now,quantityOverrides:{[key]:count}};
  const choice=eligibleAlternatives(item,target.storeId,c,opts).find(p=>p.product.id===candidate.id);
  assert.equal(choice.line.quantity,count);assert.equal(choice.plan.supplied,count*12);
  assert.equal(choice.plan.shortfall,Math.max(0,30-count*12));
  const result=compareWithAlternatives([item],c,{[`${target.storeId}:${original.id}`]:candidate.id},opts).stores.find(s=>s.storeId===target.storeId);
  assert.equal(result.totalCents,choice.line.cents*count);assert.equal(result.hasShortfall,count<3);assert.equal(result.lines[0].quantity,count);
 }
 for(const count of [0,-1,100,1.5,'2'])assert.ok(!eligibleAlternatives(item,target.storeId,c,{now,quantityOverrides:{[key]:count}}).some(p=>p.product.id===candidate.id));
});
