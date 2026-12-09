import { compareCatalogBasket } from './compare.js';
import { normalizeName, normalizePackage } from './product-identity.js';

// Explicit product families: an unknown family is never guessed from loose keywords.
const families=[
 ['peanut-butter',/\bpeanut butter\b/],['jam',/\b(jam|jelly|fruit spread|strawberry spread|raspberry spread)\b/],
 ['bread',/\bbread\b/],['chips',/\b(potato chips|tortilla chips|crisps)\b/],
 ['milk',/\bmilk\b/],['eggs',/\beggs?\b/],['butter',/\bbutter\b/],
 ['rice',/\brice\b/],['ketchup',/\bketchup\b/],['yogurt',/\b(yogurt|yoghurt)\b/],
 ['pasta',/\b(pasta|spaghetti|penne|macaroni|fusilli)\b/],['cheese',/\bcheese\b/],
 ['coffee',/\bcoffee\b/],['flour',/\bflour\b/],['sugar',/\bsugar\b/],['juice',/\bjuice\b/],
];
const prepared=/\b(sandwich|pudding|chocolate eggs|easter|salad|soup|sauce|croutons|breadcrumbs|bread crumbs|rice cakes|rice crackers|milk chocolate|noodles|cookies|biscuits|cake|muffins|powder|powdered|evaporated|condensed|ice cream)\b/;
function family(product){
 const name=normalizeName(product.name);
 if(prepared.test(name))return null;
 return families.find(([,pattern])=>pattern.test(name))?.[0]??null;
}
const dietary=[['gluten-free',/\bgluten free\b/],['lactose-free',/\blactose free\b/],['sugar-free',/\bsugar free\b/],['no added sugar',/\bno added sugar\b/],['vegan',/\bvegan\b/],['nut-free',/\bnut free\b/]];
const preferences=[['organic',/\borganics?\b/],['free-range',/\bfree range\b/],['free-run',/\bfree run\b/],['seedless',/\bseedless\b/],['brown',/\bbrown\b/],['white',/\bwhite\b/],['large',/\blarge\b/],['extra large',/\bextra large\b/],['medium',/\bmedium\b/],['crunchy',/\bcrunchy\b/],['smooth',/\b(smooth|creamy)\b/],['salted',/\bsalted\b/],['unsalted',/\bunsalted\b/],['strawberry',/\bstrawberry\b/],['raspberry',/\braspberry\b/],['vanilla',/\bvanilla\b/],['whole wheat',/\bwhole wheat\b/],['basmati',/\bbasmati\b/],['jasmine',/\bjasmine\b/]];
export function packagePlan(originalSize,candidateSize,quantity=1){
 const a=normalizePackage(originalSize)?.split(':'),b=normalizePackage(candidateSize)?.split(':');
 if(!a||!b||a[0]!==b[0]||!Number.isSafeInteger(quantity)||quantity<1)return null;
 const amount=p=>p[0]==='count'?Number(p[1]):Number(p[1])*Number(p[2]);
 const wanted=amount(a)*quantity, perPackage=amount(b);
 const packages=Math.ceil(Number((wanted/perPackage).toPrecision(12)));
 if(!Number.isSafeInteger(packages)||packages<1||packages>99)return null;
 const supplied=Number((packages*perPackage).toPrecision(12));
 if(supplied+1e-8<wanted)return null;
 return {packages,wanted,supplied,extra:Number((supplied-wanted).toPrecision(12)),unit:a[0]==='count'?'items':a[0]==='mass'?'g':'ml'};
}
export function alternativeFit(original,candidate,options={}){
 const type=family(original),other=family(candidate);
 if(!type||type!==other)return null;
 const size=normalizePackage(original.size),candidateSize=normalizePackage(candidate.size);
 if(!packagePlan(original.size,candidate.size))return null;
 const a=normalizeName(original.name),b=normalizeName(candidate.name);
 // Dietary declarations cannot be relaxed using the preference switch.
 if(dietary.some(([,rule])=>rule.test(a)&&!rule.test(b)))return null;
 const differences=preferences.filter(([,rule])=>rule.test(a)!==rule.test(b)).map(([label,rule])=>rule.test(a)?`${label} not confirmed on replacement`:`Replacement is ${label}`);
 if(differences.length&&!options.allowPreferenceDifferences)return null;
 if(type==='eggs'&&/\b(liquid|whites|substitute)\b/.test(a)!==/\b(liquid|whites|substitute)\b/.test(b))return null;
 if(type==='milk'&&/\b(oat|almond|soy|coconut)\b/.exec(a)?.[0]!==/\b(oat|almond|soy|coconut)\b/.exec(b)?.[0])return null;
 // Form changes alter use, not just preference.
 if(type==='coffee'&&/\b(instant|ground|whole bean)\b/.exec(a)?.[0]!==/\b(instant|ground|whole bean)\b/.exec(b)?.[0])return null;
 if(type==='chips'&&/\b(potato|tortilla)\b/.exec(a)?.[0]!==/\b(potato|tortilla)\b/.exec(b)?.[0])return null;
 const tokens=value=>new Set(value.split(' ').filter(t=>t.length>2&&!['the','and','with'].includes(t)));
 const left=tokens(a),right=tokens(b);
 const overlap=[...left].filter(t=>right.has(t)).length/Math.max(1,new Set([...left,...right]).size);
 const ancient=text=>/\bancient grains?\b/.test(text);
 const sameStyle=type==='bread'?ancient(a)===ancient(b):true;
 // Similar purpose and style dominate; price breaks comparable choices later.
 return {fitScore:50+Math.round(overlap*25)+(sameStyle?15:0)+(size===candidateSize?5:0)-differences.length*8,differences,
   reasons:[type==='bread'&&ancient(a)&&ancient(b)?'Ancient-grain bread':'Same product type',size===candidateSize?'Same package size':'Different package size',...(sameStyle?[]:['Different bread style'])]};
}
export function isSuggestedAlternative(original,candidate){return Boolean(alternativeFit(original,candidate));}
export function alternativeQuantityKey(item,storeId,productId){return `${storeId}:${item.productId}:${item.quantity}:${productId}`;}
export function eligibleAlternatives(item,storeId,catalog,options={}){
 const original=catalog.products.find(p=>p.id===item.productId);
 if(!original)return [];
 const excluded=new Set(options.excludedProductIds??[]);
 const candidates=catalog.products.filter(p=>p.storeId===storeId&&p.id!==original.id&&!excluded.has(p.id)).flatMap(product=>{
   const fit=alternativeFit(original,product,options);
   if(!fit)return [];
   const suggested=packagePlan(original.size,product.size,item.quantity);
   if(!suggested)return [];
   const override=options.quantityOverrides?.[alternativeQuantityKey(item,storeId,product.id)];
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
        requestedQuantity:line.quantity,packagePlan:selected.plan,preferenceDifferences:selected.differences,substitution:true,replacementId:id,replacementName:selected.product.name,replacementSize:selected.product.size} : line;
    });
    // Reject shared replacement packages rather than accidentally combining conditional quantities.
    const replacements=lines.filter(l=>l.substitution).map(l=>l.replacementId);
    const originalMatches=new Set(lines.filter(l=>!l.substitution).map(l=>l.matchedProductId));
    const conflict=new Set(replacements).size!==replacements.length||replacements.some(id=>originalMatches.has(id));
    const complete=!conflict&&lines.every(l=>l.cents!==null);
    return {...store,lines,complete,conflict,totalCents:complete?lines.reduce((s,l)=>s+l.subtotalCents,0):null,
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
  const excludedStoreIds=exact.stores.filter(store=>store.lines.some(line=>line.cents===null &&
    !eligibleAlternatives(items.find(i=>i.productId===line.productId),store.storeId,catalog,context).length)).map(s=>s.storeId);
  const validStores=result.stores.filter(s=>!excludedStoreIds.includes(s.storeId));
  const pending=validStores.reduce((n,s)=>n+s.lines.filter(l=>l.cents===null).length+(s.conflict?1:0),0);
  const ranked=validStores.filter(s=>s.complete).sort((a,b)=>a.totalCents-b.totalCents||a.name.localeCompare(b.name));
  return {exact,result,excludedStoreIds,validStores,pending,ready:validStores.length>0&&pending===0,ranked,
    winners:ranked.length?ranked.filter(s=>s.totalCents===ranked[0].totalCents):[]};
}
