import { normalizeText, normalizeName, normalizeArea, normalizePackage, normalizeBrand,
  readManufacturerBrand, readReportedBarcode } from './product-identity.js';
import { explainIdentity, getComparisonKey } from './product-matching.js';
import { priceReasons, MAX_PRICE_AGE_MS } from './offer-eligibility.js';
export const reasonMessages = Object.freeze({
  barcode_missing:'A barcode is missing; this match needs review.',
  barcode_invalid:'A barcode failed validation.', barcode_conflicting:'The listing contains conflicting barcodes.',
  barcode_different:'The returned package has a different barcode.', brand_missing:'Manufacturer brand is missing.',
  brand_mismatch:'The manufacturer brands do not agree.', package_unknown:'The package format needs review.',
  package_mismatch:'The package size or pack count is different.', variant_conflict:'The product varieties conflict; the listing needs review.',
  review_needed:'No confirmed equivalent package; a reviewed mapping may be needed.', source_invalid:'The product source could not be verified.',
  product_invalid:'The listing is missing product details.', currency_unsupported:'The currency is not supported.',
  price_missing:'This product has no saved eligible price.', price_invalid:'The price is missing or invalid.',
  price_expired:'The saved price is over 24 hours old.', timestamp_invalid:'The price collection time is missing or invalid.',
  timestamp_future:'The collection time is unexpectedly in the future.', offer_expired:'This offer has ended.', offer_not_started:'This offer has not started.',
  membership_offer:'This price requires membership or loyalty conditions.', multibuy_offer:'This offer requires a multiple-item purchase.',
  quantity_condition:'This price has quantity conditions that are not included in this comparison.', promotion_unconfirmed:'The promotion conditions need review.',
  price_conflicting:'The reported price fields disagree.', price_unconfirmed:'The selling price could not be confirmed.',
  unavailable:'The returned listing is unavailable at this branch.', variable_weight:'This saved listing needs an updated weight price. Search again to update it.',
  weight_price_missing:'The retailer did not provide a usable price per unit of weight.',
  weight_price_invalid:'The weight price is missing its amount or unit.',
  weight_price_conflicting:'The reported weight prices disagree.',
  weight_invalid:'Choose a valid weight for this product.',
  selling_type_unknown:'The retailer did not confirm how this item is sold.',
  purchase_unit_mismatch:'This listing uses a different purchase unit; choose it as an alternative.',
  produce_identity_unconfirmed:'No confirmed equivalent loose produce listing was found in the saved results.',
  different_area:'The saved offer belongs to another postal area.', different_branch:'The matching offer belongs to a different branch.',
  search_in_progress:'This search is still in progress.', search_failed:'This retailer search did not complete successfully.',
  search_expired:'The last search for this product is over 24 hours old.',
  result_limit_possible:'No matching package was found within the limited search results.',
  not_returned_in_results:'No matching package was found in the retrieved results.',
  coverage_unknown:'There is not enough saved search evidence to explain this missing match.',
});
const priority=['variant_conflict','barcode_conflicting','barcode_invalid','different_area','different_branch',
 'source_invalid','price_expired','timestamp_invalid','timestamp_future','offer_expired','offer_not_started',
 'membership_offer','multibuy_offer','quantity_condition','promotion_unconfirmed','unavailable','weight_price_conflicting','weight_price_missing','weight_price_invalid','weight_invalid','purchase_unit_mismatch','selling_type_unknown','variable_weight',
 'price_invalid','price_conflicting','price_unconfirmed','barcode_different','package_mismatch','brand_mismatch',
 'barcode_missing','brand_missing','package_unknown','search_failed','search_in_progress','search_expired',
 'result_limit_possible','not_returned_in_results','price_missing','review_needed','coverage_unknown'];
export function reasonSummary(codes) {
  const unique=[...new Set(codes)];
  const code=priority.find(item=>unique.includes(item))??unique[0]??'coverage_unknown';
  return {reasonCode:code,reasonCodes:unique.length?unique:[code],reasonText:reasonMessages[code]??'This offer needs review.'};
}
function related(left,right){
  const a=readReportedBarcode(left).reportedBarcode,b=readReportedBarcode(right).reportedBarcode;
  if(a&&a===b)return 10;
  const tokens = value => new Set(normalizeName(value).split(' ').filter(t=>t.length>2&&!['the','and','with','pure','product'].includes(t)));
  const l=tokens(left.name),r=tokens(right.name), overlap=[...l].filter(t=>r.has(t)).length;
  const brandA=readManufacturerBrand(left), brandB=readManufacturerBrand(right);
  const sameBrand=brandA&&brandB&&normalizeBrand(brandA)===normalizeBrand(brandB);
  return overlap>=2?overlap+(sameBrand?2:0):overlap&&sameBrand&&normalizePackage(left.size)===normalizePackage(right.size)?2:0;
}
export function diagnoseMissing(selected, store, {products=[],prices=[],observations=[],searchCoverage=[],now=Date.now(),quantity=1,weightGrams,conflictedBarcodes=new Set(),conflictedProduceKeys=new Set()}={}) {
  const observed=new Map(products.map(p=>[`${p.storeId}:${p.id}`,p]));
  for(const row of observations){
    const key=`${row.storeId}:${row.id}`,old=observed.get(key);
    if(!old||Date.parse(row.recordedAt??row.observedAt)>=Date.parse(old.recordedAt??old.observedAt??old.fetchedAt)||!Number.isFinite(Date.parse(old.recordedAt??old.observedAt??old.fetchedAt)))observed.set(key,row);
  }
  const area=normalizeArea(selected.postalCode);
  const candidates=[...observed.values()].filter(p=>p.storeId===store.id).map(product=>({product,score:related(selected,product)})).filter(c=>c.score>0).sort((a,b)=>b.score-a.score);
  const details=[];
  for(const {product} of candidates.slice(0,8)){
    const identity=explainIdentity(selected,product);
    const barcode=readReportedBarcode(product).reportedBarcode;
    const reasons=[...identity.reasonCodes];
    if(selected.id!==product.id&&barcode&&conflictedBarcodes.has(barcode))reasons.push('variant_conflict');
    if(selected.id!==product.id&&getComparisonKey(selected)===getComparisonKey(product)&&conflictedProduceKeys.has(getComparisonKey(selected)))reasons.push('variant_conflict');
    if(identity.matched){
      if(product.priceEligibility)reasons.push(...product.priceEligibility.reasonCodes,
        ...priceReasons({...product.priceEligibility,updatedAt:product.observedAt},product,{now,postalCode:selected.postalCode,storeId:store.id,quantity,weightGrams}));
      else {
        const offers=prices.filter(p=>p.productId===product.id&&p.storeId===store.id).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
        reasons.push(...priceReasons(offers[0],product,{now,postalCode:selected.postalCode,storeId:store.id,quantity,weightGrams}));
      }
    }
    details.push({candidateProductId:product.id,name:product.name,sourceUrl:product.sourceUrl,identityMatched:identity.matched,...reasonSummary(reasons)});
  }
  const identities=details.filter(d=>d.identityMatched);
  if(identities.length)return {...reasonSummary(identities.flatMap(d=>d.reasonCodes)),candidates:identities};
  // Prefer strong barcode evidence, even when the branch/area differs.
  const selectedBarcode=readReportedBarcode(selected).reportedBarcode;
  const elsewhere=[...observed.values()].find(p=>p.storeId!==store.id&&p.retailer===store.retailer&&selectedBarcode&&readReportedBarcode(p).reportedBarcode===selectedBarcode);
  if(elsewhere)return {...reasonSummary([normalizeArea(elsewhere.postalCode)===area?'different_branch':'different_area']),candidates:[]};
  const strongDetails=details.filter(d=>{
    const candidate=candidates.find(c=>c.product.id===d.candidateProductId)?.product;
    if(!candidate)return false;
    const barcode=readReportedBarcode(candidate).reportedBarcode;
    return (selectedBarcode&&barcode===selectedBarcode) ||
      (normalizeBrand(readManufacturerBrand(selected)) && normalizeBrand(readManufacturerBrand(selected))===normalizeBrand(readManufacturerBrand(candidate)) && !d.reasonCodes.includes('barcode_different'));
  });
  if(strongDetails.length)return {...reasonSummary(strongDetails.flatMap(d=>d.reasonCodes)),candidates:details};
  const queryKeys=new Set((selected.searchTerms??[selected.searchTerm]).filter(Boolean).map(normalizeText));
  const coverage=searchCoverage.filter(row=>row.retailer===store.retailer&&queryKeys.has(normalizeText(row.query))).sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt));
  const latest=coverage[0];
  const codes=[];
  const selectedStatus=readReportedBarcode(selected).barcodeStatus;
  if(['missing','invalid','conflicting'].includes(selectedStatus))codes.push(`barcode_${selectedStatus}`);
  if(!latest)codes.push('coverage_unknown');
  else if(latest.status==='failed')codes.push('search_failed');
  else if(latest.status==='loading')codes.push('search_in_progress');
  else if(!Number.isFinite(Date.parse(latest.observedAt))||now-Date.parse(latest.observedAt)>MAX_PRICE_AGE_MS)codes.push('search_expired');
  else codes.push(latest.possiblyTruncated?'result_limit_possible':'not_returned_in_results');
  return {...reasonSummary(codes),candidates:details};
}
