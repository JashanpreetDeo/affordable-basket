// Product identity and price eligibility are deliberately separate.
export const MAX_PRICE_AGE_MS = 24 * 60 * 60 * 1000;
export function toCents(value) {
  if(typeof value!=='number'||!Number.isFinite(value)||value<=0)return null;
  const cents=Math.round(value*100);
  return Number.isSafeInteger(cents)&&Math.abs(value*100-cents)<0.000001?cents:null;
}
export function priceReasons(price, product, { now=Date.now(), postalCode=null, storeId=null, quantity=1 }={}) {
  const reasons=[];
  if(!price)return ['price_missing'];
  if(product?.provisional||price.provisional)reasons.push('search_in_progress');
  const area=value=>String(value??'').replace(/\s/g,'').toUpperCase();
  if(postalCode&&(area(product?.postalCode)!==area(postalCode)||area(price.postalCode)!==area(postalCode)))reasons.push('different_area');
  if(storeId!=null&&(price.storeId!==storeId||product?.storeId!==storeId))reasons.push('different_branch');
  if(!Number.isSafeInteger(price.cents)||price.cents<=0)reasons.push('price_invalid');
  const timestamp=typeof price.updatedAt==='string'?Date.parse(price.updatedAt):NaN;
  if(!Number.isFinite(timestamp))reasons.push('timestamp_invalid');
  else if(timestamp>now+300000)reasons.push('timestamp_future');
  else if(now-timestamp>MAX_PRICE_AGE_MS)reasons.push('price_expired');
  const until=price.validUntil==null?null:Date.parse(price.validUntil);
  if(price.validUntil!=null&&(!Number.isFinite(until)||until<=now))reasons.push('offer_expired');
  if(price.maxQuantity!=null&&quantity>price.maxQuantity)reasons.push('quantity_condition');
  if(price.eligible===false)reasons.push(...(price.reasonCodes??['price_unconfirmed']));
  return [...new Set(reasons)];
}
export function evaluateRowPrice(row,now=Date.now()) {
  const reasons=[];
  const cents=toCents(row.price);
  const type=String(row.deal_type??'').trim().toUpperCase();
  if(row.selling_type!=='by_unit')reasons.push('variable_weight');
  if(row.availability!=='in_stock')reasons.push('unavailable');
  if(row.has_loyalty_discount===true||row.member_price!=null||/member|loyalty/i.test(row.price_source??''))reasons.push('membership_offer');
  if(row.multi_buy_deal!=null&&row.multi_buy_deal!==''){
    // Legacy feed sometimes labels a plain discount "SAVE $...".
    const discount=typeof row.multi_buy_deal==='string'?row.multi_buy_deal.match(/^SAVE\s+\$(\d+(?:\.\d{1,2})?)$/i):null;
    if(!discount||toCents(row.was_price)-cents!==toCents(Number(discount[1])))reasons.push('multibuy_offer');
  }
  if(type==='LIMIT'||row.purchase_limit!=null)reasons.push('quantity_condition');
  else if(type&&!['SALE','REGULAR'].includes(type))reasons.push('promotion_unconfirmed');
  if(row.promotions!=null&&(!Array.isArray(row.promotions)||row.promotions.length))reasons.push('promotion_unconfirmed');
  if(row.has_loyalty_discount!=null&&typeof row.has_loyalty_discount!=='boolean')reasons.push('promotion_unconfirmed');
  if(row.pc_optimum_offer!=null&&row.pc_optimum_offer!=='PC Optimum Points')reasons.push('membership_offer');
  if(cents===null)reasons.push('price_invalid');
  const sale=row.is_on_sale===true;
  const regular=toCents(row.was_price);
  if(row.is_on_sale!==true&&row.is_on_sale!==false)reasons.push('price_unconfirmed');
  if(sale){
    if(row.pricingModel!=='retailer-current-price-v1' && (toCents(row.sale_price)!==cents||regular===null))reasons.push('price_unconfirmed');
    if(row.sale_price!=null&&toCents(row.sale_price)!==cents)reasons.push('price_conflicting');
    if(row.was_price!=null&&(regular===null||regular<=cents))reasons.push('price_conflicting');
  }else if(row.sale_price!=null)reasons.push('price_conflicting');
  const validity=row.sale_ends_at??row.sale_ends??null;
  const starts=row.sale_starts_at??null;
  if(sale&&starts!=null&&(!Number.isFinite(Date.parse(starts))||Date.parse(starts)>now))reasons.push('offer_not_started');
  const price={cents,updatedAt:row.scraped_at,validUntil:sale?validity:null};
  reasons.push(...priceReasons(price,null,{now}));
  return { eligible:reasons.length===0, reasonCodes:[...new Set(reasons)],cents,
    regularCents:sale&&regular>cents?regular:null,isOnSale:sale,validUntil:sale?validity:null };
}
