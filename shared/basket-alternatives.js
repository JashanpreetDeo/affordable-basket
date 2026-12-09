import { compareCatalogBasket } from './compare.js';
import { normalizeArea, normalizeName, normalizePackage, readManufacturerBrand } from './product-identity.js';
import {isWeightProduct,validWeight} from './weight-pricing.js';
import {produceDescriptor} from './produce-identity.js';
import {classifyProduct,compareProductTypes,parseCountPackage} from './product-classification.js';

const dietary=[['gluten-free',/\bgluten free\b/],['lactose-free',/\blactose free\b/],['sugar-free',/\bsugar free\b/],['no added sugar',/\bno added sugar\b/],['vegan',/\bvegan\b/],['nut-free',/\bnut free\b/]];
const careRequirements=[['fragrance-free',/\b(fragrance free|unscented)\b/],['hypoallergenic',/\bhypoallergenic\b/],['sensitive',/\bsensitive\b/],['sulfate-free',/\b(sulfate|sulphate) free\b/],['alcohol-free',/\balcohol free\b/]];
const preferences=[['organic',/\borganics?\b/],['free-range',/\bfree range\b/],['free-run',/\bfree run\b/],['seedless',/\bseedless\b/],['brown',/\bbrown\b/],['white',/\bwhite\b/],['large',/\blarge\b/],['extra large',/\bextra large\b/],['medium',/\bmedium\b/],['crunchy',/\bcrunchy\b/],['smooth',/\b(smooth|creamy)\b/],['salted',/\bsalted\b/],['unsalted',/\bunsalted\b/],['strawberry',/\bstrawberry\b/],['raspberry',/\braspberry\b/],['vanilla',/\bvanilla\b/],['whole wheat',/\bwhole wheat\b/],['basmati',/\bbasmati\b/],['jasmine',/\bjasmine\b/]];
const carePreferences=[['organic',/\borganics?\b/],['lavender scent',/\blavender\b/],['coconut scent',/\bcoconut\b/],['vanilla scent',/\bvanilla\b/]];
function packageAmount(value) {
 const parsed=normalizePackage(value)?.split(':');
 if(!parsed)return parseCountPackage(value);
 return {dimension:parsed[0],amount:parsed[0]==='count'?Number(parsed[1]):Number(parsed[1])*Number(parsed[2]),unit:parsed[0]==='count'?'items':parsed[0]==='mass'?'g':'ml'};
}
export function packagePlan(originalSize,candidateSize,quantity=1){
 const a=packageAmount(originalSize),b=packageAmount(candidateSize);
 if(!a||!b||a.dimension!==b.dimension||a.unit!==b.unit||!Number.isSafeInteger(quantity)||quantity<1)return null;
 const wanted=a.amount*quantity, perPackage=b.amount;
 const packages=Math.ceil(Number((wanted/perPackage).toPrecision(12)));
 if(!Number.isSafeInteger(packages)||packages<1||packages>99)return null;
 const supplied=Number((packages*perPackage).toPrecision(12));
 if(supplied+1e-8<wanted)return null;
 return {packages,wanted,supplied,extra:Number((supplied-wanted).toPrecision(12)),unit:a.unit};
}
export function alternativeFit(original,candidate,options={}){
 const comparison=compareProductTypes(original,candidate);
 if(!comparison.compatible)return null;
 const {type,domain}=comparison.left;
 const size=packageAmount(original.size),candidateSize=packageAmount(candidate.size);
 const sameSize=Boolean(size&&candidateSize&&size.dimension===candidateSize.dimension&&size.unit===candidateSize.unit&&size.amount===candidateSize.amount);
 if(!replacementPlan(original,candidate,{quantity:1,...(isWeightProduct(original)?{weightGrams:1000}:{})}))return null;
 const a=normalizeName(original.name),b=normalizeName(candidate.name);
 // Explicit dietary and sensitive-care needs cannot be relaxed by a style switch.
 if(dietary.some(([,rule])=>rule.test(a)&&!rule.test(b)))return null;
 if(domain!=='food'&&careRequirements.some(([,rule])=>rule.test(a)&&!rule.test(b)))return null;
 const relevantPreferences=domain==='food'?preferences:carePreferences;
 const differences=relevantPreferences.filter(([,rule])=>rule.test(a)!==rule.test(b)).map(([label,rule])=>rule.test(a)?`${label} not confirmed on replacement`:`Replacement is ${label}`);
 if(type.startsWith('produce:')) {
  const style=product=>produceDescriptor(product)?.descriptor.replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|lbs?|oz)\b/g,'').replace(/\b(bag|box|pack|lb|g|kg|oz)\b/g,'').replace(/\s+/g,' ').trim();
  if(style(original)!==style(candidate))differences.push('Different produce variety or description');
  if(produceDescriptor(original)?.organic!==produceDescriptor(candidate)?.organic&&!differences.some(d=>/organic/i.test(d)))differences.push('Organic status differs');
 }
 if(differences.length&&!options.allowPreferenceDifferences)return null;
 const tokens=value=>new Set(value.split(' ').filter(t=>t.length>2&&!['the','and','with'].includes(t)));
 const left=tokens(a),right=tokens(b);
 const overlap=[...left].filter(t=>right.has(t)).length/Math.max(1,new Set([...left,...right]).size);
 const ancient=text=>/\bancient grains?\b/.test(text);
 const sameStyle=type==='bread'?ancient(a)===ancient(b):true;
 const brand=normalizeName(readManufacturerBrand(original));
 const sameBrand=Boolean(brand&&brand===normalizeName(readManufacturerBrand(candidate)));
 // Similar purpose and style dominate; price breaks comparable choices later.
 return {fitScore:50+Math.round(overlap*25)+(sameStyle?15:0)+(sameSize?5:0)+(sameBrand?4:0)-differences.length*8,differences,
   reasons:[type==='bread'&&ancient(a)&&ancient(b)?'Ancient-grain bread':'Same product type',sameSize?'Same package size':'Different package size',...(sameStyle?[]:['Different bread style'])]};
}
export function isSuggestedAlternative(original,candidate){return Boolean(alternativeFit(original,candidate));}
export function alternativeAvailabilityMessage(item,storeId,catalog,options={}) {
 const original=catalog.products.find(p=>p.id===item.productId);
 if(!original)return 'Search for this item again to see replacement choices.';
 const profile=classifyProduct(original);
 if(profile.reason==='review_required')return 'Choose a replacement after checking its specific requirements. This item needs a closer review.';
 if(!profile.type)return 'We need more product details to suggest a useful replacement. Try a more specific search.';
 const excluded=new Set(options.excludedProductIds??[]);
 const branchProducts=catalog.products.filter(p=>p.storeId===storeId&&p.id!==original.id&&!excluded.has(p.id));
 if(branchProducts.some(p=>alternativeFit(original,p,options)))return 'No current confirmed price for a suitable replacement here. Search again to check this store.';
 if(!options.allowPreferenceDifferences&&branchProducts.some(p=>alternativeFit(original,p,{...options,allowPreferenceDifferences:true})))return 'More choices are available if you allow differences in your preferences.';
 return 'No suitable replacement in these results yet. Try searching for this product type to find more choices.';
}
function massInPackage(size) {
 const parsed=normalizePackage(size)?.split(':');
 return parsed?.[0]==='mass'?Number(parsed[1])*Number(parsed[2]):null;
}
export function replacementPlan(original,candidate,item,override) {
 if(!isWeightProduct(original)&&!isWeightProduct(candidate))return packagePlan(original.size,candidate.size,item.quantity);
 const wanted=isWeightProduct(original)?item.weightGrams:massInPackage(original.size)*item.quantity;
 if(!Number.isFinite(wanted)||wanted<=0)return null;
 if(isWeightProduct(candidate)) {
  const grams=override??Math.ceil(wanted);
  if(!validWeight(grams))return null;
  return {purchaseUnit:'weight',weightGrams:grams,packages:1,wanted,supplied:grams,unit:'g',
   extra:Math.max(0,grams-wanted),shortfall:Math.max(0,wanted-grams),suggestedWeightGrams:Math.ceil(wanted)};
 }
 const perPackage=massInPackage(candidate.size);
 if(!perPackage)return null;
 const packages=Math.ceil(Number((wanted/perPackage).toPrecision(12)));
 if(!Number.isSafeInteger(packages)||packages<1||packages>99)return null;
 const supplied=Number((perPackage*packages).toPrecision(12));
 return {packages,wanted,supplied,extra:Number((supplied-wanted).toPrecision(12)),unit:'g'};
}
export function alternativeQuantityKey(item,storeId,productId){return `${storeId}:${item.productId}:${item.quantity}${item.weightGrams!==undefined?`:g${item.weightGrams}`:''}:${productId}`;}
export function eligibleAlternatives(item,storeId,catalog,options={}){
 const original=catalog.products.find(p=>p.id===item.productId);
 if(!original)return [];
 const excluded=new Set(options.excludedProductIds??[]);
 const area=normalizeArea(options.postalCode??catalog.postalCode??original.postalCode);
 const candidates=catalog.products.filter(p=>p.storeId===storeId&&p.id!==original.id&&!excluded.has(p.id)&&
   (!p.retailer||normalizeArea(p.postalCode)===area)).flatMap(product=>{
   const fit=alternativeFit(original,product,options);
   if(!fit)return [];
   const suggested=replacementPlan(original,product,item);
   if(!suggested)return [];
   const override=options.quantityOverrides?.[alternativeQuantityKey(item,storeId,product.id)];
   if(isWeightProduct(product)) {
    const plan=replacementPlan(original,product,item,override);
    if(!plan)return [];
    const line=compareCatalogBasket([{productId:product.id,quantity:1,weightGrams:plan.weightGrams}],catalog,options).stores.find(s=>s.storeId===storeId)?.lines[0];
    return line?.cents!=null?[{product,line,plan,suggested:true,...fit}]:[];
   }
   if(override!==undefined&&(!Number.isSafeInteger(override)||override<1||override>99))return [];
   const packages=override??suggested.packages;
   const supplied=Number((suggested.supplied/suggested.packages*packages).toPrecision(12));
   const plan={...suggested,packages,supplied,extra:Math.max(0,Number((supplied-suggested.wanted).toPrecision(12))),shortfall:Math.max(0,Number((suggested.wanted-supplied).toPrecision(12))),suggestedPackages:suggested.packages};
   const line=compareCatalogBasket([{productId:product.id,quantity:plan.packages}],catalog,options).stores.find(s=>s.storeId===storeId)?.lines[0];
   return line?.cents!=null?[{product,line,plan,suggested:true,...fit}]:[];
 });
 const cheapest=Math.min(...candidates.map(c=>c.line.subtotalCents));
 return candidates.map(c=>({...c,score:c.fitScore+Math.round(10*cheapest/c.line.subtotalCents)}))
   .sort((a,b)=>b.score-a.score||a.line.subtotalCents-b.line.subtotalCents||a.product.id-b.product.id);
}
export function compareWithAlternatives(items,catalog,approved={},options={}) {
  const exact=compareCatalogBasket(items,catalog,options);
  const stores=exact.stores.map(store=>{
    const lines=store.lines.map((line,index)=>{
      if(line.cents!==null)return {...line,substitution:false};
      const id=approved[`${store.storeId}:${line.productId}`];
      if(!Number.isSafeInteger(id))return line;
      const selected=eligibleAlternatives(items[index],store.storeId,catalog,{...options,excludedProductIds:items.map(i=>i.productId)}).find(c=>c.product.id===id);
      return selected ? {...selected.line,productId:line.productId,name:line.name,size:line.size,
        requestedQuantity:line.quantity,requestedWeightGrams:line.weightGrams,packagePlan:selected.plan,preferenceDifferences:selected.differences,substitution:true,replacementId:id,replacementName:selected.product.name,replacementSize:selected.product.size} : line;
    });
    // Reject shared replacement packages rather than accidentally combining conditional quantities.
    const replacements=lines.filter(l=>l.substitution).map(l=>l.replacementId);
    const originalMatches=new Set(lines.filter(l=>!l.substitution).map(l=>l.matchedProductId));
    const conflict=new Set(replacements).size!==replacements.length||replacements.some(id=>originalMatches.has(id));
    const complete=!conflict&&lines.every(l=>l.cents!==null);
    return {...store,lines,complete,conflict,totalCents:complete?lines.reduce((s,l)=>s+l.subtotalCents,0):null,
      estimated:lines.some(line=>line.estimated),
      hasShortfall:lines.some(l=>l.packagePlan?.shortfall>0),substitutionCount:lines.filter(l=>l.substitution).length};
  });
  const complete=stores.filter(s=>s.complete).sort((a,b)=>a.totalCents-b.totalCents||a.name.localeCompare(b.name));
  return {stores,bestStoreIds:complete.length?complete.filter(s=>s.totalCents===complete[0].totalCents).map(s=>s.storeId):[]};
}

// A branch is valid for this flow only if every missing line has a suitable option.
export function prepareAlternativeComparison(items,catalog,approved={},options={}) {
  const exact=compareCatalogBasket(items,catalog,options);
  const result=compareWithAlternatives(items,catalog,approved,options);
  const context={...options,excludedProductIds:items.map(i=>i.productId)};
  const unresolvedByStore=Object.fromEntries(exact.stores.map(store=>[store.storeId,store.lines.filter(line=>line.cents===null &&
    !eligibleAlternatives(items.find(i=>i.productId===line.productId),store.storeId,catalog,context).length)]));
  const excludedStoreIds=exact.stores.filter(store=>unresolvedByStore[store.storeId].length).map(s=>s.storeId);
  const validStores=result.stores.filter(s=>!excludedStoreIds.includes(s.storeId));
  const pending=validStores.reduce((n,s)=>n+s.lines.filter(l=>l.cents===null).length+(s.conflict?1:0),0);
  const ranked=validStores.filter(s=>s.complete).sort((a,b)=>a.totalCents-b.totalCents||a.name.localeCompare(b.name));
  return {exact,result,excludedStoreIds,unresolvedByStore,validStores,pending,ready:validStores.length>0&&pending===0,ranked,
    winners:ranked.length?ranked.filter(s=>s.totalCents===ranked[0].totalCents):[]};
}
