// Preserve every observed supported product. Price rules run in the catalog,
// so an excluded price can still explain a missing comparison.
export function adaptActorResults(providers, query) {
  const records=[], retailer_status={}, warnings=[], searchCoverage=[];
  for(const provider of providers){
    const accepted=provider.key==='loblaws'?['nofrills','superstore']:provider.key==='saveon'?['saveonfoods']:[];
    const successful=provider.status==='SUCCEEDED';
    const rows=(provider.records??[]).filter(row=>row&&accepted.includes(row.banner));
    const perStore=provider.maxItemsPerStore??20;
    const totalLimit=provider.maxItems??(provider.key==='loblaws'?perStore*2:perStore);
    for(const retailer of accepted){
      const count=rows.filter(row=>row.banner===retailer).length;
      retailer_status[retailer]={status:successful?'success':provider.finished?'failed':'loading'};
      searchCoverage.push({retailer,query,status:successful?'success':provider.finished?'failed':'loading',
        runId:provider.runId??null,receivedCount:count,maxItemsPerStore:perStore,
        possiblyTruncated:count>=perStore||rows.length>=totalLimit,
        observedAt:provider.startedAt??null, finished:Boolean(provider.finished)});
    }
    if(provider.finished&&!successful){warnings.push(`${provider.key}: ${provider.status}. Its prices were not saved.`);continue;}
    for(const row of rows){
      const sale=row.is_on_sale===true;
      records.push({...row,_type:'comparison',pricingModel:'retailer-current-price-v1',pricingProvider:provider.key,
        retailer:row.banner,store_id:row.location_id??row.location,store:row.location_name??'',
        matched_product:row.name,query:row.search_term??query,source_url:row.product_url,
        currency:row.currency??'CAD',
        availability:['in_stock','low_stock'].includes(String(row.stock_status).toLowerCase())&&(row.is_available==null||row.is_available===true)&&(row.is_shoppable==null||row.is_shoppable===true)?'in_stock':'unavailable',
        sale_price:sale?row.price:null,was_price:row.was_price??null,
        scraped_at:row.scraped_at??provider.startedAt,
        observationRecordedAt:provider.finishedAt??(Number.isFinite(Date.parse(row.scraped_at))?row.scraped_at:provider.startedAt),
        pointsOffer:row.pc_optimum_offer??null,
      });
    }
  }
  records.push({_type:'run_meta',retailer_status,warnings,searchCoverage});
  return records;
}
