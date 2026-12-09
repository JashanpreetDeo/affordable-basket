import React, { useState } from 'react';
import { alternativeAvailabilityMessage, alternativeQuantityKey, eligibleAlternatives, prepareAlternativeComparison } from '../shared/basket-alternatives.js';
import {isWeightProduct,formatWeight,quantityText,DEFAULT_WEIGHT_GRAMS} from '../shared/weight-pricing.js';
import {WeightControl} from './WeightControl.jsx';
const money=cents=>new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD'}).format(cents/100);
function ProductPhoto({product}) {
  const [failed,setFailed]=useState(false);
  const url=product.imageUrl??product.image_url;
  return url&&!failed?<img src={url} alt={product.name} loading="lazy" onError={()=>setFailed(true)}/>:<span className="ab-photo-fallback" role="img" aria-label="Product photo unavailable">🛒</span>;
}
export function ReplacementChoices({line,item,store,catalog,options,chosen,onChoose,onQuantity}) {
  const [expanded,setExpanded]=useState(false);
  const candidates=eligibleAlternatives(item,store.storeId,catalog,options);
  const shown=expanded?candidates:candidates.slice(0,3);
  const selected=candidates.find(c=>c.product.id===chosen);
  return <div className="ab-replacement-group">
    <p className="ab-replacing">Instead of <strong>{line.name}</strong> · {line.size}</p>
    {!candidates.length?<p className="ab-unresolved-item">{alternativeAvailabilityMessage(item,store.storeId,catalog,options)}</p>:<>
      <p>Choose a replacement for this item.</p>
      <div className="ab-alternative-cards" role="group" aria-label={`Alternatives for ${line.name} at ${store.name}`}>
        {shown.map(({product,line:offer,reasons,plan,differences},index)=><article className={`ab-alternative-card ${chosen===product.id?'is-selected':''}`} key={product.id}>
          <div className="ab-card-photo"><ProductPhoto product={product}/></div>
          <span className="ab-card-tag">{index===0?'Best fit':'Alternative'}</span>
          <h4>{product.name}</h4>
          <p>{product.brand} · {product.size}</p>
          {differences?.map(d=><small className="ab-preference-difference" key={d}>{d}</small>)}
          <strong className="ab-card-price">{money(offer.cents)} <small>{isWeightProduct(product)?'/kg':'each'}</small></strong>
          {offer.promotionLabel && <small>{offer.promotionLabel}</small>}
          {isWeightProduct(product)&&chosen===product.id?<>
            <WeightControl grams={plan.weightGrams} label={`Weight for ${product.name}`} onChange={grams=>onQuantity(product.id,grams)}/>
            <small className="ab-weight-estimate">Estimated total {money(offer.subtotalCents)}</small>
            <button type="button" className="ab-more-alternatives" onClick={()=>onQuantity(product.id,0)}>Remove</button>
          </>:<div className="ab-alt-quantity" role="group" aria-label={`Package quantity for ${product.name}`}>
            {chosen===product.id&&<>
              <button type="button" aria-label={`Remove one package of ${product.name}`} onClick={()=>onQuantity(product.id,plan.packages-1)}>−</button>
              <span aria-live="polite">{plan.packages}</span>
            </>}
            <button type="button" aria-label={chosen===product.id?`Add one package of ${product.name}`:`Add ${product.name} as replacement`} disabled={chosen===product.id&&plan.packages>=99} onClick={()=>onQuantity(product.id,isWeightProduct(product)?DEFAULT_WEIGHT_GRAMS:chosen===product.id?plan.packages+1:1)}>+</button>
          </div>}
        </article>)}
      </div>
      {candidates.length>3&&<button className="ab-more-alternatives" type="button" onClick={()=>setExpanded(!expanded)}>{expanded?'Show fewer':`Show ${candidates.length-3} more suitable options`}</button>}

    </>}
  </div>;
}
export function AlternativesComparison({items,catalog,now,postalCode}) {
  const [approved,setApproved]=useState({});
  const [submitted,setSubmitted]=useState(null);
  const [quantityOverrides,setQuantityOverrides]=useState({});
  const [allowPreferenceDifferences,setAllowPreferenceDifferences]=useState(false);
  const options={now,postalCode,quantityOverrides,allowPreferenceDifferences,excludedProductIds:items.map(i=>i.productId)};
  const flow=prepareAlternativeComparison(items,catalog,approved,options);
  const {exact,result,ready,ranked,winners,excludedStoreIds,pending}=flow;
  // Changing selections, basket, branch, catalog or eligible totals invalidates the result.
  const signature=JSON.stringify([postalCode,catalog.version,items,approved,allowPreferenceDifferences,quantityOverrides,result.stores.map(s=>[s.storeId,s.complete,s.totalCents,s.lines.map(l=>[l.matchedProductId,l.updatedAt,l.reasonCode])])]);
  const showingResults=ready&&submitted===signature;
  if(showingResults)return <section className="ab-alternatives" aria-labelledby="final-comparison-title">
    <div className="ab-final-winner" role="status">
      <span className="kicker">{ranked.some(s=>s.hasShortfall)?'LOWEST SELECTED TOTAL':ranked.some(s=>s.estimated)?'LOWEST ESTIMATED PRICE':winners.length>1?'JOINT LOWEST PRICE':'LOWEST PRICE'}</span>
      <h2 id="final-comparison-title">Shop at {winners.map(s=>s.chainName??s.name).join(' or ')}</h2>
      <strong>{money(ranked[0].totalCents)}</strong>
      <p>Lowest total for your selected products and package quantities, including approved alternatives.</p>
      {ranked.some(store=>store.estimated)&&<p>Estimated from your selected weights. Final prices for loose items depend on the weight at checkout.</p>}
    </div>
    {ranked.some(s=>s.hasShortfall)&&<p className="ab-preference-difference" role="status">Some selections contain less than your original requested amount. These totals compare different quantities; the lowest selected total may buy fewer groceries.</p>}
    <button type="button" className="ab-more-alternatives" onClick={()=>setSubmitted(null)}>Change alternatives</button>
    {ranked.map(store=><article className="ab-alternative-store" key={store.storeId}>
      <header className="ab-alternative-header"><h3>{store.name}</h3><strong>{money(store.totalCents)}</strong></header>
      <p>{winners.some(s=>s.storeId===store.storeId)?'Lowest selected total':`${money(store.totalCents-ranked[0].totalCents)} more`} · {store.substitutionCount} approved replacement(s)</p>
      <details><summary>View basket items ({store.lines.length})</summary>{store.lines.map(line=><div className="ab-final-line" key={line.productId}>
        <span><strong>{line.substitution?line.replacementName:line.matchedName??line.name}</strong><small>{line.substitution?line.replacementSize:line.size} · {quantityText(line)}{line.estimated?' · estimated':''}</small>{line.substitution&&<small>Replaces {line.requestedWeightGrams!==undefined?formatWeight(line.requestedWeightGrams):`${line.requestedQuantity} ×`} {line.name} · {line.size}{line.packagePlan?.extra>0?` · ${line.packagePlan.extra} extra ${line.packagePlan.unit}`:""}</small>}{line.packagePlan?.shortfall>0&&<small className="ab-preference-difference">{line.packagePlan.shortfall} {line.packagePlan.unit} fewer than originally requested</small>}{line.preferenceDifferences?.map(d=><small className="ab-preference-difference" key={d}>{d}</small>)}</span><strong>{money(line.subtotalCents)}</strong>
      </div>)}</details>
    </article>)}
    {excludedStoreIds.length>0&&<p>{excludedStoreIds.length} branch(es) excluded because suitable saved alternatives were unavailable.</p>}
    <small>Ranked only by basket price. Taxes, fees, travel and dietary suitability are not included in the ranking.</small>
  </section>;
  return <section className="ab-alternatives" aria-labelledby="alternatives-title">
    <h2 id="alternatives-title">Complete your basket</h2>
    <p>Choose replacements at each eligible store first. Then compare the completed baskets by price.</p>
    <label className="ab-preferences-toggle"><input type="checkbox" checked={allowPreferenceDifferences} onChange={e=>{setAllowPreferenceDifferences(e.target.checked);setApproved({});setSubmitted(null);}}/> Allow differences such as organic, free-range, flavour, scent or texture</label>
    {result.stores.map(store=>{
      const excluded=excludedStoreIds.includes(store.storeId);
      return <article className="ab-alternative-store" key={store.storeId}>
        <header className="ab-alternative-header"><h3>{store.name}</h3><strong>{excluded?'Needs more items':store.complete?'Ready to compare':'Choose replacements'}</strong></header>
        {excluded&&<p className="ab-unresolved-item">Still looking for a replacement for {flow.unresolvedByStore[store.storeId].map(line=>line.name).join(', ')}. You can choose the other replacements below; this store needs every item before it can be compared.</p>}
        {exact.stores.find(s=>s.storeId===store.storeId).lines.filter(l=>l.cents===null).map(line=>{
          const key=`${store.storeId}:${line.productId}`;
          return <ReplacementChoices key={key} line={line} item={items.find(i=>i.productId===line.productId)} store={store} catalog={catalog} options={options} chosen={approved[key]} onQuantity={(productId,value)=>{setSubmitted(null);setApproved(old=>({...old,[key]:value===0?null:productId}));if(value>0)setQuantityOverrides(old=>({...old,[alternativeQuantityKey(items.find(i=>i.productId===line.productId),store.storeId,productId)]:value}));}} onChoose={id=>{setSubmitted(null);setApproved(old=>({...old,[key]:id}));}}/>;
        })}
        {store.conflict&&<p role="status">Choose different replacement products for overlapping basket lines.</p>}
        {!excluded&&store.complete&&<p>{store.substitutionCount?`${store.substitutionCount} replacement(s) selected`:'All original products matched. No replacements needed.'}</p>}
      </article>;
    })}
    <div className="ab-compare-action">
      <p role="status">{ready?'All eligible stores are ready.':flow.validStores.length?`Finish ${pending} remaining replacement choice(s) before comparing.`:'No branch can complete this basket from the saved results.'}</p>
      <button type="button" disabled={!ready} onClick={()=>{if(ready){setSubmitted(signature);window.requestAnimationFrame(()=>document.getElementById('final-comparison-title')?.scrollIntoView({behavior:'smooth',block:'start'}));}}}>Compare prices</button>
    </div>
    <small>Alternatives are different products. Check labels, ingredients and suitability before selecting.</small>
  </section>;
}
