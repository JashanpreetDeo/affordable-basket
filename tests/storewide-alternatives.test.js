import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {adaptActorResults} from '../server/actor-results.js';
import {normalizeGroceries} from '../server/grocery-catalog.js';
import {classifyProduct,compareProductTypes,parseCountPackage} from '../shared/product-classification.js';
import {alternativeFit,alternativeAvailabilityMessage,eligibleAlternatives,packagePlan,prepareAlternativeComparison,alternativeQuantityKey} from '../shared/basket-alternatives.js';
import {compareCatalogBasket} from '../shared/compare.js';

// Offline replay of the user's two exports; the clock supplies the Loblaws run
// start time. These checks do not claim that the December prices are live now.
export const now=Date.parse('2026-12-09T16:47:00Z');
const providers=await Promise.all(['loblaws','saveon'].map(async key=>({key,status:'SUCCEEDED',finished:true,
  startedAt:'2026-12-09T16:45:00Z',records:JSON.parse(await readFile(new URL(`./fixtures/shampoo-${key}.json`,import.meta.url)))})));
export const catalog=normalizeGroceries(adaptActorResults(providers,'dove shampoo'),now,['dove shampoo']);
export const original=catalog.products.find(p=>p.retailer==='superstore'&&p.name==='Daily Moisture Hair Shampoo'&&p.size==='530 ml');
export const item={productId:original.id,quantity:1};
export const nofrills=catalog.stores.find(s=>s.retailer==='nofrills');
const p=(name,size='500 ml',extra={})=>({name,size,...extra});

test('both real exports retain shampoo products, categories and all three branches',()=>{
 assert.equal(catalog.products.length,60);assert.equal(catalog.stores.length,3);assert.ok(original);
 assert.match(original.categoryPath,/Makeup/);assert.equal(classifyProduct(original).type,'shampoo');
 const wrongCategory=catalog.products.find(p=>p.name==='Dove - Men+Care Shampoo Charcoal+Clay');
 assert.equal(wrongCategory.categoryName,'Conditioner');assert.equal(classifyProduct(wrongCategory).type,'shampoo');
 const categoryOnly=catalog.products.find(p=>p.name==='Dove - Damage Therapy Lavender & Volume');
 assert.equal(classifyProduct(categoryOnly).type,'shampoo');
});
test('Dove 530 ml now offers current No Frills shampoos of other package sizes',()=>{
 const choices=eligibleAlternatives(item,nofrills.id,catalog,{now});
 const daily=choices.find(c=>c.product.name==='Daily Moisture Dry Hair Shampoo'&&c.product.size==='355 ml');
 assert.ok(daily);assert.equal(daily.plan.packages,2);assert.equal(daily.plan.supplied,710);assert.equal(daily.line.subtotalCents,1398);
 assert.ok(choices.some(c=>c.product.size==='828 ml'));
 assert.ok(choices.every(c=>classifyProduct(c.product).type==='shampoo'));
 assert.ok(choices.every(c=>!c.product.priceEligibility.reasonCodes.includes('unavailable')));
});
test('ordinary shampoo never uses conditioner, combo wash, kits or dry shampoo',()=>{
 for(const name of ['Hair Conditioner','Shampoo & Conditioner','2IN1 Hydration Fuel Shampoo','Refreshing 2-in-1 with Menthol','Active & Fresh 3-in-1 with Citrus','Dry Shampoo','Shampoo and Body Wash','Gift Set Shampoo and Deodorant']){
   const candidate=p(name,'500 ml',{categoryPath:'Personal Care > Hair Care > Shampoo'});
   assert.equal(alternativeFit(p('Daily Shampoo'),candidate,{allowPreferenceDifferences:true}),null,name);
 }
 const choices=eligibleAlternatives(item,nofrills.id,catalog,{now,allowPreferenceDifferences:true});
 assert.ok(!choices.some(c=>/2.?in.?1|3.?in.?1|conditioner|body wash|gift set/i.test(c.product.name)));
});
test('new specific categories work without adding product names to a whitelist',()=>{
 for(const [category,a,b,size] of [
  ['Foot Care > Shoe Insoles','Everyday Comfort','Daily Support','2 ea'],
  ['Pantry > Cake Decorations','Rainbow Sparkles','Baking Confetti','100 g'],
  ['Household > Dishwasher Rinse Aid','Crystal Clear','Spotless Finish','500 ml'],
  ['Home > Food Storage Containers','Kitchen Keepers','Fresh Boxes','4 ea'],
 ]){
   assert.ok(alternativeFit(p(a,size,{categoryPath:category}),p(b,size,{categoryPath:category})),category);
 }
 assert.equal(alternativeFit(p('Mystery Food','500 g'),p('Mystery Food','500 g')),null);
 for(const category of ['Groceries','Personal Care > Hair Care','Makeup & Accessories','Food > Snacks','Household > Cleaning Supplies'])
  assert.equal(alternativeFit(p('Daily Care','500 ml',{categoryPath:category}),p('Something Else','500 ml',{categoryPath:category})),null,category);
});
test('specific category evidence wins over an ingredient word in an ambiguous food title',()=>{
 const pizza=p('Four Cheese Frozen Pizza','500 g',{categoryPath:'Food > Frozen Pizza'});
 assert.equal(classifyProduct(pizza).type,'category:frozen pizza');
 assert.ok(alternativeFit(pizza,p('Vegetable Pizza','450 g',{categoryPath:'Food > Frozen Pizza'})));
 assert.equal(alternativeFit(pizza,p('Cheese','500 g')),null);
});
test('personal care and household uses are distinct even with matching quantities',()=>{
 for(const [a,b] of [
  ['Body Wash','Hand Soap'],['Toothpaste','Mouthwash'],['Dish Soap','Laundry Detergent'],
  ['Dishwasher Detergent','Dish Soap'],['Fabric Conditioner','Hair Conditioner'],
  ['Baby Wipes','Disinfecting Wipes'],['Toilet Paper','Paper Towels'],
  ['Coconut Milk Shampoo','Coconut Milk'],['Butter Cookies','Butter'],['Egg Noodles','Eggs'],
  ['Electric Toothbrush Replacement Heads','Electric Toothbrush'],
 ])assert.equal(alternativeFit(p(a),p(b),{allowPreferenceDifferences:true}),null,`${a} vs ${b}`);
});
test('a pharmacy parent category does not turn ordinary cosmetics into medication',()=>{
 assert.ok(alternativeFit(p('Daily Shampoo','500 ml',{categoryPath:'Pharmacy > Hair Care > Shampoo'}),p('Moisture Shampoo')));
});
test('brands and package sizes are flexible, ingredient and sensitive-care needs remain required',()=>{
 assert.ok(alternativeFit(p('Daily Moisture Shampoo','530 ml',{reportedManufacturerBrand:'Dove'}),p('Moisture Shampoo','355 ml',{reportedManufacturerBrand:'Other Brand'})));
 for(const [a,b] of [['Fragrance Free Shampoo','Daily Shampoo'],['Hypoallergenic Body Wash','Body Wash'],['Sensitive Hand Soap','Hand Soap'],['Sulfate Free Shampoo','Shampoo'],['Vegan Shampoo','Shampoo'],['Gluten Free Bread','Bread']])
  assert.equal(alternativeFit(p(a),p(b),{allowPreferenceDifferences:true}),null,`${a} vs ${b}`);
 assert.ok(alternativeFit(p('Fragrance Free Shampoo'),p('Unscented Shampoo')));
 assert.equal(alternativeFit(p('Lavender Shampoo'),p('Daily Shampoo')),null);
 assert.ok(alternativeFit(p('Lavender Shampoo'),p('Daily Shampoo'),{allowPreferenceDifferences:true}));
});
test('pets, babies and physically compatible goods retain their important requirements',()=>{
 for(const [a,b,size] of [
  ['Dry Dog Food','Dry Cat Food','1 kg'],['Puppy Dry Dog Food','Adult Dry Dog Food','1 kg'],
  ['Wet Dog Food','Dry Dog Food','1 kg'],['Dog Food with Rice','Rice','1 kg'],
  ['Dog Shampoo','Cat Shampoo','500 ml'],['Baby Shampoo','Daily Shampoo','500 ml'],
  ['Diapers Size 3','Diapers Size 5','30 ea'],['Diapers','Diapers','30 ea'],
  ['AA Batteries','AAA Batteries','4 ea'],['AA Rechargeable Batteries','AA Batteries','4 ea'],
  ['Batteries','Batteries','4 ea'],['LED Light Bulbs E26 120V','LED Light Bulbs E12 120V','2 ea'],
  ['iPhone 14 Pro Case','iPhone 14 Case','1 ea'],['Medicated Shampoo','Shampoo','500 ml'],
  ['Vitamin Tablets','Vitamin Tablets','60 ea'],['Infant Formula','Infant Formula','500 g'],
 ])assert.equal(alternativeFit(p(a,size),p(b,size),{allowPreferenceDifferences:true}),null,`${a} vs ${b}`);
 for(const [a,b,size] of [['AA Batteries','AA Batteries','4 ea'],['Diapers Size 3','Diapers Size 3','30 ea'],['Dry Dog Food','Dry Dog Food','1 kg']])
  assert.ok(alternativeFit(p(a,size),p(b,size)),`${a} vs ${b}`);
});
test('count-based household packages preserve count units and cover the requested amount',()=>{
 assert.deepEqual(parseCountPackage('2 × 6 rolls'),{dimension:'count',amount:12,unit:'rolls'});
 for(const [a,b,count,extra,unit] of [['6 rolls','4 rolls',2,2,'rolls'],['100 wipes','60 wipes',2,20,'wipes'],['20 pods','12 pods',2,4,'pods'],['80 diapers','30 diapers',3,10,'diapers']]){
   const plan=packagePlan(a,b);assert.equal(plan.packages,count);assert.equal(plan.extra,extra);assert.equal(plan.unit,unit);
 }
 for(const [a,b] of [['6 rolls','100 sheets'],['20 pods','1 L'],['6 rolls','6 ea'],['6 rolls / 200 sheets','6 rolls']])assert.equal(packagePlan(a,b),null);
});
test('new category and household count packages reach priced alternatives, not just classification',()=>{
 const target=catalog.products.find(p=>p.retailer==='nofrills'&&p.name==='Daily Moisture Dry Hair Shampoo');
 for(const [nameA,nameB,category,sizeA,sizeB,expectedCount] of [
  ['Everyday Comfort','Daily Support','Foot Care > Shoe Insoles','2 ea','2 ea',1],
  ['Toilet Paper','Toilet Paper','Household > Toilet Paper','6 rolls','4 rolls',2],
 ]){
  // Synthetic product descriptions reuse only the offline quote infrastructure.
  const products=[{...original,name:nameA,size:sizeA,identitySize:sizeA,categoryPath:category,categoryName:null,reportedBarcode:null,barcodeStatus:'missing'},
   {...target,name:nameB,size:sizeB,identitySize:sizeB,categoryPath:category,categoryName:null,reportedBarcode:null,barcodeStatus:'missing'}];
  const choices=eligibleAlternatives(item,nofrills.id,{...catalog,products},{now});
  assert.equal(choices.length,1,nameA);assert.equal(choices[0].line.quantity,expectedCount);
  assert.equal(choices[0].line.subtotalCents,699*expectedCount);
 }
});
test('replacement suggestions still enforce postal code, own branch, prices and freshness',()=>{
 assert.equal(eligibleAlternatives(item,nofrills.id,catalog,{now:now+86400001}).length,0);
 assert.equal(eligibleAlternatives(item,999999,catalog,{now}).length,0);
 const normal=eligibleAlternatives(item,nofrills.id,catalog,{now});assert.ok(normal.length);
 const ids=new Set(normal.map(c=>c.product.id));
 const wrongArea={...catalog,products:catalog.products.map(p=>ids.has(p.id)?{...p,postalCode:'V6B 1A1'}:p)};
 assert.equal(eligibleAlternatives(item,nofrills.id,wrongArea,{now}).length,0);
 const noPrices={...catalog,prices:catalog.prices.filter(p=>p.storeId!==nofrills.id)};
 assert.equal(eligibleAlternatives(item,nofrills.id,noPrices,{now}).length,0);
 const provisional={...catalog,products:catalog.products.map(p=>ids.has(p.id)?{...p,provisional:true}:p)};
 assert.equal(eligibleAlternatives(item,nofrills.id,provisional,{now}).length,0);
});
test('manual plus quantity is used for shampoo totals; suggestions never silently replace exact matches',()=>{
 const exact=compareCatalogBasket([item],catalog,{now});
 const nf=exact.stores.find(s=>s.storeId===nofrills.id);assert.equal(nf.complete,false);
 const choice=eligibleAlternatives(item,nofrills.id,catalog,{now})[0];
 const key=alternativeQuantityKey(item,nofrills.id,choice.product.id);
 const approved={[`${nofrills.id}:${item.productId}`]:choice.product.id};
 const flow=prepareAlternativeComparison([item],catalog,approved,{now,quantityOverrides:{[key]:1}});
 assert.equal(flow.ready,true);const selected=flow.result.stores.find(s=>s.storeId===nofrills.id);
 assert.equal(selected.lines[0].quantity,1);assert.equal(selected.totalCents,choice.line.cents);assert.equal(selected.hasShortfall,true);
 assert.equal(compareCatalogBasket([item],catalog,{now}).stores.find(s=>s.storeId===nofrills.id).complete,false);
 assert.equal(flow.ranked[0].totalCents,Math.min(...flow.ranked.map(s=>s.totalCents)));
});
test('one unresolved line cannot hide another item or create a complete cheap basket',()=>{
 const unknown={...original,id:7777777,name:'Unidentified Item',categoryPath:'Groceries',categoryName:null,reportedBarcode:null,barcodeStatus:'missing',retailerProductId:'unknown',comparisonKey:null};
 const c={...catalog,products:[...catalog.products,unknown]};
 const items=[item,{productId:unknown.id,quantity:1}];
 const flow=prepareAlternativeComparison(items,c,{}, {now});
 assert.equal(flow.ready,false);assert.equal(flow.ranked.length,0);
 assert.ok(flow.unresolvedByStore[nofrills.id].some(l=>l.productId===unknown.id));
 assert.ok(!flow.unresolvedByStore[nofrills.id].some(l=>l.productId===item.productId));
 assert.ok(eligibleAlternatives(item,nofrills.id,c,{now}).length>0);
 assert.match(alternativeAvailabilityMessage(items[1],nofrills.id,c,{now}),/more product details/);
});
test('failure explanations distinguish missing details, preference opt-in and unconfirmed prices',()=>{
 const noPrices={...catalog,prices:catalog.prices.filter(p=>p.storeId!==nofrills.id)};
 assert.match(alternativeAvailabilityMessage(item,nofrills.id,noPrices,{now}),/current confirmed price/);
 const target=catalog.products.find(p=>p.retailer==='nofrills'&&/Daily Moisture/.test(p.name));
 const sensitive={...catalog,products:catalog.products.map(p=>p.id===original.id?{...p,name:'Lavender Shampoo'}:p.id===target.id?{...p,name:'Plain Shampoo'}:p).filter(p=>p.storeId!==nofrills.id||p.id===target.id)};
 assert.match(alternativeAvailabilityMessage(item,nofrills.id,sensitive,{now}),/allow differences/);
 assert.equal(compareProductTypes(p('Toothpaste'),p('Mouthwash')).reason,'different_type');
});
