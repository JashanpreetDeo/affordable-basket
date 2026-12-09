import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {adaptActorResults} from '../server/actor-results.js';
import {normalizeGroceries} from '../server/grocery-catalog.js';
import {compareCatalogBasket,validateBasket} from '../shared/compare.js';
import {evaluateRowPrice,packageTotal,allocatePackageTotals,priceReasons} from '../shared/offer-eligibility.js';
import {readWeightPrice,weightTotal,gramsFromKg,amountFitsProduct} from '../shared/weight-pricing.js';
import {getComparisonKey,explainIdentity} from '../shared/product-matching.js';
import {readProducePlu} from '../shared/produce-identity.js';
import {eligibleAlternatives,replacementPlan,compareWithAlternatives} from '../shared/basket-alternatives.js';
import {cleanBasketItems} from '../src/cloud-basket-service.js';
import {resolveSavedBasketItems,planSavedBasketRefresh,savedItemNeedsPrices} from '../src/saved-basket-refresh.js';

const now=Date.parse('2026-12-09T15:25:00Z');
const providers=await Promise.all(['loblaws','saveon'].map(async key=>({key,status:'SUCCEEDED',finished:true,
  startedAt:'2026-12-09T15:23:00Z',records:JSON.parse(await readFile(new URL(`./fixtures/apples-${key}.json`,import.meta.url)))})));
const records=adaptActorResults(providers,'apples');
const make=(rows=records)=>normalizeGroceries(rows,now,['apples']);
const catalog=make();
const honey=retailer=>catalog.products.find(p=>p.retailer===retailer&&p.purchaseUnit==='weight'&&p.reportedPlu==='3283');
const selected=honey('saveonfoods');
const item={productId:selected.id,quantity:1,weightGrams:500};
const rateRow=records.find(r=>r.retailer==='saveonfoods'&&r.product_id==='3283');

test('real apple exports preserve loose products and fixed bags at all three branches',()=>{
 assert.equal(catalog.products.length,60);
 assert.equal(catalog.prices.length,56);
 for(const retailer of ['nofrills','superstore','saveonfoods']) {
  assert.equal(catalog.products.filter(p=>p.retailer===retailer).length,20);
  assert.ok(honey(retailer));
 }
 assert.equal(catalog.products.filter(p=>p.purchaseUnit==='weight').length,31);
 assert.equal(catalog.products.find(p=>p.name==='Apples - Gala, Organic, 3lb').size,'3 lb');
 assert.ok(catalog.products.filter(p=>p.purchaseUnit==='weight').every(p=>p.size==='Sold by weight'));
});
test('average per-apple price is not a per-kg price, and average weights are not fixed packages',()=>{
 const nf=catalog.prices.find(p=>p.productId===honey('nofrills').id);
 const so=catalog.prices.find(p=>p.productId===selected.id);
 assert.equal(nf.cents,836);assert.equal(so.cents,1100);
 assert.deepEqual(so.weightRate,{cents:499,grams:453.59237,quantity:1,unit:'lb'});
 assert.equal(packageTotal(so,1,500),550);assert.notEqual(packageTotal(so,1,500),223);
 const altered=records.map(r=>r===rateRow?{...r,price:9.99,package_size:'909.9 g'}:r);
 const changed=make(altered).products.find(p=>p.retailer==='saveonfoods'&&p.retailerProductId==='3283');
 assert.equal(changed.id,selected.id);assert.equal(changed.comparisonKey,selected.comparisonKey);
});
test('500 g of the same Honeycrisp produce compares across all three stores',()=>{
 const comparison=compareCatalogBasket([item],catalog,{now});
 assert.deepEqual(comparison.stores.map(s=>s.totalCents),[418,440,550]);
 assert.ok(comparison.stores.every(s=>s.complete&&s.estimated&&s.lines[0].weightGrams===500));
 assert.deepEqual(comparison.bestSingleStoreIds,[honey('nofrills').storeId]);
 assert.equal(comparison.split.totalCents,418);
});
test('a mixed basket keeps package quantities and weight targets separate',()=>{
 const bag=catalog.products.find(p=>p.retailer==='nofrills'&&p.retailerProductId==='20868985001_EA');
 const items=[item,{productId:bag.id,quantity:2}];
 const result=compareCatalogBasket(items,catalog,{now});
 const nf=result.stores.find(s=>s.storeId===honey('nofrills').storeId);
 assert.equal(nf.complete,true);assert.equal(nf.totalCents,2018);
 assert.equal(nf.lines[0].weightGrams,500);assert.equal(nf.lines[1].weightGrams,undefined);
 assert.equal(nf.lines[1].quantity,2);assert.equal(nf.lines[1].subtotalCents,1600);
});
test('same structured rate rules apply to other weight-priced groceries',()=>{
 for(const name of ['Bananas','Red Potatoes','Beef Mince','Loose Carrots']) {
  const value=evaluateRowPrice({...rateRow,name,matched_product:name,product_id:'unrelated',pricing_unit_price:3.49,pricing_unit:'kg',parsed_unit_price:{price:0.35,quantity:100,unit:'g'},price:1.11},now);
  assert.equal(value.eligible,true,name);assert.equal(packageTotal(value,1,1500),524,name);
 }
});
test('lb, kg, g and oz rates round only after the requested weight is priced',()=>{
 assert.equal(weightTotal({cents:499,grams:453.59237},10000),11001);
 assert.equal(weightTotal({cents:836,grams:1000},500),418);
 assert.equal(weightTotal({cents:110,grams:100},500),550);
 assert.equal(weightTotal({cents:100,grams:28.349523125},100),353);
 assert.equal(weightTotal({cents:100,grams:0},1000),null);
 assert.equal(weightTotal({cents:100.5,grams:1000},1000),null);
});
test('rounded secondary unit prices agree within their precision, conflicting rates fail closed',()=>{
 assert.deepEqual(readWeightPrice(rateRow).reasonCodes,[]);
 const conflict=evaluateRowPrice({...rateRow,parsed_unit_price:{price:2,quantity:100,unit:'g'}},now);
 assert.equal(conflict.eligible,false);assert.ok(conflict.reasonCodes.includes('weight_price_conflicting'));
 const invalid=evaluateRowPrice({...rateRow,parsed_unit_price:{price:-1,quantity:100,unit:'g'}},now);
 assert.equal(invalid.eligible,false);assert.ok(invalid.reasonCodes.includes('weight_price_invalid'));
});
test('missing weight rates never fall back to average price divided by average size',()=>{
 const result=evaluateRowPrice({...rateRow,pricing_unit_price:null,parsed_unit_price:null,comparable_unit_price:1.1},now);
 assert.equal(result.eligible,false);assert.ok(result.reasonCodes.includes('weight_price_missing'));
 assert.equal(result.cents,null);
 const c=make(records.map(r=>r===rateRow?{...r,pricing_unit_price:null,parsed_unit_price:null}:r));
 assert.ok(c.products.some(p=>p.id===selected.id));assert.ok(!c.prices.some(p=>p.productId===selected.id));
});
test('weight offers keep availability, expiry, loyalty and unknown promotion checks',()=>{
 for(const [expected,change] of [
  ['unavailable',{availability:'unavailable'}],['membership_offer',{has_loyalty_discount:true}],
  ['price_expired',{scraped_at:'2026-12-07T15:25:00Z'}],
  ['quantity_condition',{multi_buy_deal:'2 for $3',sale_ends:'2026-12-10'}],
  ['promotion_unconfirmed',{promotions:['Mix and match 2 for $3']}],
 ])assert.ok(evaluateRowPrice({...rateRow,...change},now).reasonCodes.includes(expected),expected);
 const c=compareCatalogBasket([item],catalog,{now:now+86400001});
 assert.ok(c.stores.every(s=>!s.complete));
});
test('plain weighted sales retain only a regular price with a known weight basis',()=>{
 const result=evaluateRowPrice({...rateRow,is_on_sale:true,was_price:2.9,sale_price:rateRow.price,was_pricing_unit_price:5.99,sale_ends_at:'2026-12-10T23:59:59-08:00'},now);
 assert.equal(result.eligible,true);assert.equal(result.cents,1100);assert.equal(result.regularCents,1321);
 const noRate=evaluateRowPrice({...rateRow,is_on_sale:true,was_price:2.9,sale_price:rateRow.price,sale_ends_at:'2026-12-10T23:59:59-08:00'},now);
 assert.equal(noRate.eligible,true);assert.equal(noRate.regularCents,null);
 assert.ok(priceReasons(result,null,{now:Date.parse('2026-12-11T08:00:00Z')}).includes('offer_expired'));
});
test('whole-gram targets have distinct validation from package counts',()=>{
 assert.equal(gramsFromKg('0.5'),500);assert.equal(gramsFromKg('1.234'),1234);
 for(const value of ['0','-1','1.0001','101','foo','1e2'])assert.equal(gramsFromKg(value),null,value);
 assert.doesNotThrow(()=>validateBasket([item]));
 for(const fields of [{weightGrams:0},{weightGrams:0.5},{weightGrams:100001},{weightGrams:NaN},{quantity:2}])assert.throws(()=>validateBasket([{...item,...fields}]));
 assert.equal(amountFitsProduct({productId:selected.id,quantity:1},selected),false);
 assert.throws(()=>compareCatalogBasket([{productId:selected.id,quantity:1}],catalog,{now}),/weight/);
 const bag=catalog.products.find(p=>p.purchaseUnit==='package');
 assert.throws(()=>compareCatalogBasket([{productId:bag.id,quantity:1,weightGrams:500}],catalog,{now}),/weight/);
 assert.equal(packageTotal(catalog.prices.find(p=>p.productId===selected.id),1),null);
});
test('PLUs remain separate from package barcodes; conflicting produce evidence does not join',()=>{
 assert.equal(selected.reportedBarcode,null);assert.equal(selected.reportedPlu,'3283');
 assert.equal(getComparisonKey(selected),getComparisonKey(honey('nofrills')));
 assert.notEqual(getComparisonKey({...selected,id:90,name:'Apples - Granny Smith, Large'}),getComparisonKey(selected));
 assert.notEqual(getComparisonKey({...selected,id:91,name:'Apples - Honeycrisp, Organic'}),getComparisonKey(selected));
 const bag=catalog.products.find(p=>p.retailer==='nofrills'&&/Honeycrisp/.test(p.name)&&p.purchaseUnit==='package');
 assert.notEqual(getComparisonKey(bag),getComparisonKey(selected));
 assert.equal(explainIdentity(bag,selected).matched,false);
 assert.deepEqual(readProducePlu({...rateRow,plu:'3283',upc:'4017'}),{reportedPlu:null,pluStatus:'conflicting'});
 assert.deepEqual(readProducePlu({...rateRow,plu:null,upc:null,product_id:'3283',gtin:'00000000032834'}),{reportedPlu:null,pluStatus:'missing'});
});
test('an explicit conflicting produce size blocks a reused PLU',()=>{
 const c=structuredClone(catalog);c.products.find(p=>p.id===honey('nofrills').id).name='Small Honeycrisp Apples';
 const result=compareCatalogBasket([item],c,{now});
 assert.equal(result.stores.find(s=>s.storeId===honey('nofrills').storeId).complete,false);
});
test('a listing with no size label cannot bridge conflicting size evidence at other branches',()=>{
 const c=structuredClone(catalog);
 c.products.find(p=>p.id===selected.id).name='Large Honeycrisp Apples';
 c.products.find(p=>p.id===honey('nofrills').id).name='Small Honeycrisp Apples';
 const neutral=honey('superstore');
 const comparison=compareCatalogBasket([{productId:neutral.id,quantity:1,weightGrams:500}],c,{now});
 assert.equal(comparison.stores.filter(s=>s.complete).length,1);
 assert.equal(comparison.stores.find(s=>s.complete).storeId,neutral.storeId);
 assert.ok(comparison.stores.filter(s=>!s.complete).every(s=>s.lines[0].reasonCodes.includes('variant_conflict')));
});
test('identical weighed SKU quantities combine before cent rounding',()=>{
 const price={productId:1,storeId:2,cents:333,pricingBasis:'weight',weightRate:{cents:1,grams:3}};
 const totals=allocatePackageTotals([{key:'a',price,quantity:1,weightGrams:1},{key:'b',price,quantity:1,weightGrams:1}]);
 assert.equal([...totals.values()].reduce((a,b)=>a+b,0),1);
 assert.equal(allocatePackageTotals([{key:'a',price,quantity:2,weightGrams:1}]).get('a'),null);
 assert.ok(priceReasons(price,null,{now,weightGrams:0}).includes('weight_invalid'));
});
test('loose produce alternatives stay in the same commodity and calculate target weights',()=>{
 const choices=eligibleAlternatives({...item,weightGrams:1500},honey('nofrills').storeId,catalog,{now,allowPreferenceDifferences:true});
 assert.ok(choices.some(c=>c.product.purchaseUnit==='weight'));
 const bag=choices.find(c=>c.product.purchaseUnit==='package'&&/Honeycrisp/i.test(c.product.name));
 assert.ok(bag);assert.equal(bag.plan.packages,2);assert.equal(bag.plan.wanted,1500);
 assert.ok(choices.every(c=>/\bapples?\b/i.test(c.product.name)&&!/slices|dip/i.test(c.product.name)));
 const loose=choices.find(c=>c.product.purchaseUnit==='weight');assert.equal(loose.plan.weightGrams,1500);
 assert.equal(replacementPlan(selected,selected,{quantity:1,weightGrams:500},750).supplied,750);
});
test('a selected weighted replacement uses its own target weight and price',()=>{
 const c=structuredClone(catalog);c.prices=c.prices.filter(p=>p.productId!==honey('nofrills').id);
 const replacement=eligibleAlternatives(item,honey('nofrills').storeId,c,{now,allowPreferenceDifferences:true}).find(x=>x.product.purchaseUnit==='weight');
 assert.ok(replacement);
 const result=compareWithAlternatives([item],c,{[`${honey('nofrills').storeId}:${selected.id}`]:replacement.product.id},{now,allowPreferenceDifferences:true});
 const store=result.stores.find(s=>s.storeId===honey('nofrills').storeId);
 assert.equal(store.complete,true);assert.equal(store.lines[0].weightGrams,500);assert.equal(store.estimated,true);
 assert.equal(store.totalCents,replacement.line.subtotalCents);
});
test('cloud payload preserves weight, excludes prices and rejects a conflicting purchase mode',()=>{
 const clean=cleanBasketItems([item],catalog.products)[0];
 assert.equal(clean.weightGrams,500);assert.equal(clean.snapshot.purchaseUnit,'weight');
 assert.equal(clean.snapshot.weightRate,undefined);assert.equal(clean.snapshot.cents,undefined);
 assert.deepEqual(cleanBasketItems([clean]),[clean]);
 assert.throws(()=>cleanBasketItems([{...item,quantity:2}],catalog.products));
 const bag=catalog.products.find(p=>p.purchaseUnit==='package');
 assert.throws(()=>cleanBasketItems([{productId:bag.id,quantity:1,weightGrams:500}],catalog.products));
});
test('saved weight restores and refreshes the same SKU without treating its average size as a package',()=>{
 const snap=cleanBasketItems([item],catalog.products)[0];
 const legacy={...snap,productId:987654,snapshot:{...snap.snapshot,size:'202.5 g'}};
 assert.deepEqual(resolveSavedBasketItems([legacy],catalog).map(i=>[i.productId,i.weightGrams]),[[selected.id,500]]);
 assert.equal(savedItemNeedsPrices(item,catalog,now),false);
 const plan=planSavedBasketRefresh([snap],catalog,now+86400001);
 assert.equal(plan.items[0].weightGrams,500);assert.ok(plan.queries.length===1);
 assert.ok(!/Sold by weight|202\.5|kg/i.test(plan.queries[0]));
 const merged=resolveSavedBasketItems([legacy,{...snap,weightGrams:750}],catalog);
 assert.equal(merged.length,1);assert.equal(merged[0].quantity,1);assert.equal(merged[0].weightGrams,1250);
});
