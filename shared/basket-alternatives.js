import { compareCatalogBasket } from './compare.js';
import { normalizeName, normalizePackage, variantConflicts } from './product-identity.js';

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
const important=[/\bseedless\b/,/\bgluten free\b/,/\blactose free\b/,/\borganic\b/,/\bno added sugar\b/,/\bsugar free\b/,/\bdecaf(?:feinated)?\b/,/\bbrown\b/,/\bbasmati\b/,/\bjasmine\b/,/\bunsalted\b/,/\bsalted\b/,/\bextra crunchy\b/,/\bcrunchy\b/,/\b(smooth|creamy)\b/,/\bwhole wheat\b/,/\bwhite\b/,/\bstrawberry\b/,/\braspberry\b/,/\bblueberry\b/,/\bvanilla\b/,/\bchocolate\b/,/\borange\b/,/\bapple\b/,/\btortilla\b/,/\bpotato\b/,/\blarge\b/,/\bextra large\b/,/\bmedium\b/,/\binstant\b/,/\bground\b/,/\bwhole bean\b/];
export function alternativeFit(original,candidate){
 const type=family(original), other=family(candidate);
 if(!type||type!==other)return null;
 const size=normalizePackage(original.size);
 if(!size||size!==normalizePackage(candidate.size)||variantConflicts(original,candidate).length)return null;
 const a=normalizeName(original.name),b=normalizeName(candidate.name);
 // Preserve explicit requirements in either direction; absence is not proof of suitability.
 if(important.some(rule=>rule.test(a)!==rule.test(b)))return null;
 if(type==='eggs' && /\b(liquid|whites|substitute)\b/.test(a)!==/\b(liquid|whites|substitute)\b/.test(b))return null;
 if(type==='milk' && /\b(oat|almond|soy|coconut)\b/.exec(a)?.[0]!==/\b(oat|almond|soy|coconut)\b/.exec(b)?.[0])return null;
 const tokens=value=>new Set(value.split(' ').filter(t=>t.length>2&&!['the','and','with'].includes(t)));
 const left=tokens(a),right=tokens(b);
 const overlap=[...left].filter(t=>right.has(t)).length/Math.max(1,new Set([...left,...right]).size);
 const ancient=text=>/\bancient grains?\b/.test(text);
 const sameStyle=type==='bread'?ancient(a)===ancient(b):true;
 // Similar purpose and style dominate; price breaks comparable choices later.
 return {fitScore:50+Math.round(overlap*25)+(sameStyle?15:0),
   reasons:[type==='bread'&&ancient(a)&&ancient(b)?'Ancient-grain bread':'Same product type','Same package size',...(sameStyle?[]:['Different bread style'])]};
}
export function isSuggestedAlternative(original,candidate){return Boolean(alternativeFit(original,candidate));}
export function eligibleAlternatives(item,storeId,catalog,options={}){
 const original=catalog.products.find(p=>p.id===item.productId);
 if(!original)return [];
 const excluded=new Set(options.excludedProductIds??[]);
 const candidates=catalog.products.filter(p=>p.storeId===storeId&&p.id!==original.id&&!excluded.has(p.id)).flatMap(product=>{
   const fit=alternativeFit(original,product);
   if(!fit)return [];
   const line=compareCatalogBasket([{productId:product.id,quantity:item.quantity}],catalog,options).stores.find(s=>s.storeId===storeId)?.lines[0];
   return line?.cents!=null?[{product,line,suggested:true,...fit}]:[];
 });
 const cheapest=Math.min(...candidates.map(c=>c.line.cents));
 return candidates.map(c=>({...c,score:c.fitScore+Math.round(10*cheapest/c.line.cents)}))
   .sort((a,b)=>b.score-a.score||a.line.cents-b.line.cents||a.product.id-b.product.id);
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
        substitution:true,replacementId:id,replacementName:selected.product.name,replacementSize:selected.product.size} : line;
    });
    // Reject shared replacement packages rather than accidentally combining conditional quantities.
    const ids=lines.map(l=>l.replacementId??l.matchedProductId).filter(id=>id!=null);
    const conflict=new Set(ids).size!==ids.length;
    const complete=!conflict&&lines.every(l=>l.cents!==null);
    return {...store,lines,complete,conflict,totalCents:complete?lines.reduce((s,l)=>s+l.subtotalCents,0):null,
      substitutionCount:lines.filter(l=>l.substitution).length};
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
