import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {adaptActorResults} from '../server/actor-results.js';
import {normalizeGroceries, createGroceryCatalog} from '../server/grocery-catalog.js';
import {evaluateRowPrice, parseMultibuy, packageTotal, allocatePackageTotals, offerDeadline, offerStart, priceReasons} from '../shared/offer-eligibility.js';
import {compareBasket, compareCatalogBasket} from '../shared/compare.js';
import {eligibleAlternatives, compareWithAlternatives} from '../shared/basket-alternatives.js';
const now = Date.parse('2026-12-09T08:27:00Z');
const query = 'country harvest ancient grains bread';
const raw = JSON.parse(await readFile(new URL('./fixtures/latest-loblaws.json', import.meta.url)));
// Synthetic run-start for offline tests only. Export filenames are NOT collection timestamps.
const run = {key:'loblaws', status:'SUCCEEDED', finished:true, startedAt:new Date(now-60000).toISOString(), records:raw};
const rows = () => adaptActorResults([run],query);
const catalog = normalizeGroceries(rows(),now,[query]);
const bread = catalog.products.find(p=>p.retailer==='superstore'&&p.retailerProductId==='21178640_EA');
const breadPrice = catalog.prices.find(p=>p.productId===bread.id);
const row = rows().find(r=>r.retailer==='superstore'&&r.product_id==='21178640_EA');
const basic = {price:4.49, was_price:null, is_on_sale:false, selling_type:'by_unit', availability:'in_stock', scraped_at:new Date(now).toISOString(), pricingModel:'retailer-current-price-v1', pricingProvider:'loblaws'};

test('latest real export keeps both Country Harvest branches and all valid simple bundles',()=>{
  const found=catalog.products.filter(p=>p.retailerProductId==='21178640_EA');
  assert.deepEqual(found.map(p=>p.retailer).sort(),['nofrills','superstore']);
  assert.equal(breadPrice.cents,349);
  assert.deepEqual([1,2,3,4,5,6].map(q=>packageTotal(breadPrice,q)),[349,600,949,1200,1549,1800]);
  assert.equal(catalog.products.length,40);
  assert.equal(catalog.prices.length,39);
  assert.equal(catalog.observations.filter(o=>!o.priceEligibility.eligible)[0].priceEligibility.reasonCodes[0],'unavailable');
});

test('no product, branch, brand, package size, sale date or fixed price exception',()=>{
  for(const [name,id,branch,size,price,deal] of [
    ['Eggs','random-eggs','abc','12 ea',5.49,'3 for $15'],
    ['Potato Chips','another-id','999','200 g',4.25,'2 FOR $7.00'],
    ['Milk','milk-id','new-branch','2 L',6.39,'2 for $12'],
    ['Butter','butter-id','001','454 g',7.49,'3 for $20'],
  ]) {
    const result=evaluateRowPrice({...basic,name,product_id:id,store_id:branch,package_size:size,price,deal_type:'MULTI',deal_text:deal,multi_buy_deal:deal,deal_ends:'2026-12-11'},now);
    assert.equal(result.eligible,true,name);
    assert.equal(packageTotal(result,result.multibuy.quantity),parseMultibuy(deal).totalCents,name);
  }
});

test('the same normalized simple-bundle rule applies to all three retailer adapters',()=>{
  for(const retailer of ['nofrills','superstore','saveonfoods']) {
    const result=evaluateRowPrice({...basic,retailer,pricingProvider:retailer==='saveonfoods'?'saveon':'loblaws',has_loyalty_discount:false,price:4.49,deal_type:'MULTI',deal_text:'2 for $8',multi_buy_deal:'2 for $8',sale_ends:'2026-12-10'},now);
    assert.equal(result.eligible,true,retailer);
    assert.equal(packageTotal(result,2),800);
  }
});

test('parser accepts formatting differences but never silently strips deal conditions',()=>{
  assert.deepEqual(parseMultibuy('  3  FoR   $ 10.50  '),{quantity:3,totalCents:1050,label:'3 for $10.50',repeat:true});
  for(const text of ['2 for $6 members only','Mix and match 2 for $6','Buy 2 get 1 free','2 for $6 limit 1','2 for $6/kg','2 for $6.001','1 for $6','0 for $6','100 for $6','2 for $0',{},null]) assert.equal(parseMultibuy(text),null,String(text));
});

test('unsupported, conflicting, missing-end and malformed promotions stay unconfirmed',()=>{
  for(const fields of [
    {multi_buy_deal:'Mix and match 2 for $6'},
    {multi_buy_deal:'2 for $6',deal_text:'3 for $8',deal_ends:'2026-12-10'},
    {multi_buy_deal:'2 for $6'},
    {promotions:[{text:'2 for $6'}]},
    {multi_buy_deal:'2 for $20',deal_ends:'2026-12-10'},
    {deal_type:'BOGO'},
    {multi_buy_deal:{quantity:2,total:6}},
  ]) assert.equal(evaluateRowPrice({...basic,...fields},now).eligible,false,JSON.stringify(fields));
});

test('a valid product with an unusable offer remains visible with no invented price',()=>{
  const changed=rows().map(r=>r===undefined?r:r.product_id===bread.retailerProductId&&r.retailer==='superstore'?{...r,multi_buy_deal:'Mix and match 2 for $6'}:r);
  const result=normalizeGroceries(changed,now,[query]);
  assert.ok(result.products.some(p=>p.id===bread.id));
  assert.ok(!result.prices.some(p=>p.productId===bread.id));
  const observation=result.observations.find(p=>p.id===bread.id);
  assert.equal(observation.priceEligibility.eligible,false);
  assert.ok(observation.priceEligibility.reasonCodes.includes('promotion_unconfirmed'));
});

test('product identities still reject missing details and unsafe source URLs',()=>{
  const result=normalizeGroceries(rows().map(r=>r.product_id===bread.retailerProductId&&r.retailer==='superstore'?{...r,source_url:'https://example.com/pretend'}:r),now,[query]);
  assert.ok(!result.products.some(p=>p.id===bread.id));
});

test('Canadian time zones and seasonal offsets use local calendar boundaries',()=>{
  for(const zone of ['America/Vancouver','America/Toronto','America/St_Johns','America/Regina','America/Edmonton']) {
    const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
    for(const day of ['2026-12-09','2026-07-09','2026-03-08','2026-11-01']) {
      const end=offerDeadline(day,zone);
      assert.equal(fmt.format(new Date(end-1)),day);
      assert.notEqual(fmt.format(new Date(end)),day);
      assert.equal(fmt.format(new Date(offerStart(day,zone))),day);
    }
  }
  for(const value of ['2026-02-30','2026-13-01','bad','2026-12-09T12:00:00']) assert.ok(Number.isNaN(offerDeadline(value)),value);
  assert.ok(Number.isNaN(offerDeadline('2026-12-09','Not/A_Timezone')));
  assert.equal(offerDeadline('2026-12-09T23:59:00-08:00'),Date.parse('2026-12-10T07:59:00Z'));
});

test('new cache stores precise ISO offer instants; deadline and start checks do not refresh collection time',()=>{
  assert.match(breadPrice.validUntil,/T.*Z$/);
  const end=Date.parse(breadPrice.validUntil);
  assert.ok(!priceReasons(breadPrice,bread,{now:end-1}).includes('offer_expired'));
  assert.ok(priceReasons(breadPrice,bread,{now:end}).includes('offer_expired'));
  const future=evaluateRowPrice({...row,sale_starts_at:'2026-12-10'},now);
  assert.ok(future.reasonCodes.includes('offer_not_started'));
  assert.equal(breadPrice.updatedAt,run.startedAt);
});

test('regular, plain sale and separately supplied loyalty prices keep their correct cash price',()=>{
  assert.equal(evaluateRowPrice(basic,now).cents,449);
  assert.equal(evaluateRowPrice({...basic,is_on_sale:true,was_price:5.49,price:4.49,deal_type:'SALE',deal_text:'SAVE $1.00',sale_ends:'2026-12-10'},now).eligible,true);
  const ordinary=evaluateRowPrice({...basic,member_price:2.99,pc_optimum_offer:'Member price available'},now);
  assert.equal(ordinary.eligible,true);assert.equal(ordinary.cents,449);
  assert.equal(evaluateRowPrice({...basic,has_loyalty_discount:true},now).eligible,false);
  assert.equal(evaluateRowPrice({...basic,pricingProvider:'saveon',member_price:2.99},now).eligible,false);
});

test('purchase limits are enforced for combined purchases, not individual basket rows',()=>{
  const price={productId:1,storeId:1,cents:349,multibuy:parseMultibuy('2 for $6'),maxQuantity:3};
  assert.equal(packageTotal(price,3),949);assert.equal(packageTotal(price,4),null);
  const totals=allocatePackageTotals([{key:'a',price,quantity:2},{key:'b',price,quantity:2}]);
  assert.equal(totals.get('a'),null);assert.equal(totals.get('b'),null);
  assert.equal(evaluateRowPrice({...basic,deal_type:'LIMIT',purchase_limit:'Limit 4',deal_text:'Limit 4'},now).eligible,true);
  assert.equal(evaluateRowPrice({...basic,deal_type:'LIMIT',purchase_limit:'Limit 4, after limit $6.99'},now).eligible,false);
});

test('all quantity arithmetic stays in integer cents and never buys extra packages',()=>{
  const price={cents:349,multibuy:parseMultibuy('3 for $10')};
  assert.deepEqual([1,2,3,4,5,6,7].map(q=>packageTotal(price,q)),[349,698,1000,1349,1698,2000,2349]);
  for(const q of [0,-1,0.5,NaN,'2',4951]) assert.equal(packageTotal(price,q),null);
  assert.equal(packageTotal({cents:Number.MAX_SAFE_INTEGER},2),null);
  assert.equal(packageTotal({cents:100,multibuy:{quantity:2,totalCents:50}},2),null);
});

test('offer allocation combines identical SKUs at one branch and never crosses products or branches',()=>{
  const price={productId:1,storeId:1,cents:349,multibuy:parseMultibuy('2 for $6')};
  const same=allocatePackageTotals([{key:'a',price,quantity:1},{key:'b',price,quantity:1}]);
  assert.equal(same.get('a')+same.get('b'),600);
  const different=allocatePackageTotals([{key:'a',price,quantity:1},{key:'b',price:{...price,productId:2},quantity:1},{key:'c',price:{...price,storeId:2},quantity:1}]);
  assert.deepEqual([...different.values()],[349,349,349]);
  const fractional=allocatePackageTotals([{key:'a',price:{...price,multibuy:parseMultibuy('3 for $10')},quantity:1},{key:'b',price:{...price,multibuy:parseMultibuy('3 for $10')},quantity:2}]);
  assert.equal(fractional.get('a')+fractional.get('b'),1000);
});

test('comparison and split select offers by total purchase cost, including ties',()=>{
  const original=catalog.products.find(p=>p.retailer==='nofrills'&&p.retailerProductId===bread.retailerProductId);
  for(const [quantity,total,winnerCount] of [[1,300,1],[2,600,2],[3,900,1],[4,1200,2]]) {
    const result=compareCatalogBasket([{productId:original.id,quantity}],catalog,{now});
    assert.equal(result.split.totalCents,total);
    assert.equal(result.bestSingleStoreIds.length,winnerCount);
    assert.equal(result.stores.find(s=>s.storeId===bread.storeId).totalCents,[349,600,949,1200][quantity-1]);
  }
});

test('two equivalent basket IDs are two units of one matched package, with a single combined discount',()=>{
  const original=catalog.products.find(p=>p.retailer==='nofrills'&&p.retailerProductId===bread.retailerProductId);
  const items=[{productId:original.id,quantity:1},{productId:bread.id,quantity:1}];
  const result=compareCatalogBasket(items,catalog,{now});
  const store=result.stores.find(s=>s.storeId===bread.storeId);
  assert.equal(store.totalCents,600);assert.equal(store.lines.reduce((sum,l)=>sum+l.subtotalCents,0),600);
  assert.equal(result.split.totalCents,600);
  const withAlternatives=compareWithAlternatives(items,catalog,{}, {now});
  assert.equal(withAlternatives.stores.find(s=>s.storeId===bread.storeId).complete,true);
});

test('alternatives charge for the replacement package quantity using the same bundle calculation',()=>{
  const original=catalog.products.find(p=>p.retailer==='nofrills'&&p.retailerProductId==='21666723_EA');
  const item={productId:original.id,quantity:2};
  const choice=eligibleAlternatives(item,bread.storeId,catalog,{now,allowPreferenceDifferences:true}).find(c=>c.product.id===bread.id);
  assert.ok(choice);assert.equal(choice.line.subtotalCents,600);
});

test('an unsupported new promotion removes an old cached price but preserves product visibility and diagnostics',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'general-pricing-'));
  try {
    let at=now;
    const store=createGroceryCatalog({cacheFile:path.join(dir,'catalog.json'),clock:()=>at});
    await store.saveCompleted(rows(),[query]);
    at+=1000;
    const changed=rows().map(r=>r.retailer==='superstore'&&r.product_id===bread.retailerProductId?{...r,multi_buy_deal:'Members only 2 for $6',scraped_at:new Date(at).toISOString(),observationRecordedAt:new Date(at).toISOString()}:r);
    const saved=await store.saveCompleted(changed,[query]);
    assert.ok(saved.products.some(p=>p.id===bread.id));
    assert.ok(!saved.prices.some(p=>p.productId===bread.id));
    assert.equal(saved.lastSearch.productIds.includes(bread.id),true);
    assert.equal((await store.read()).observations.find(p=>p.id===bread.id).priceEligibility.eligible,false);
  } finally {await rm(dir,{recursive:true,force:true});}
});
