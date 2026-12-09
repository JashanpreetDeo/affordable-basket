import './search-progress.css';
const stores=[['nofrills','No Frills'],['superstore','Superstore'],['saveonfoods','Save-On-Foods']];
export function SearchSpinner() {return <span className="ab-search-spinner" aria-hidden="true"/>;}
export function SearchProgress({active,paused=false,statuses=[],readyRetailers=[]}) {
  const failed=statuses.filter(store=>store.status==='failed');
  if(!active&&!paused&&!failed.length)return null;
  const ready=new Set(readyRetailers);
  return <section className="ab-search-progress" aria-label="Store search progress">
    <div className="ab-search-progress-heading" role="status" aria-live="polite">
      {active&&<SearchSpinner/>}
      <div><strong>{paused?'Search paused':active?'Finding your groceries…':'Some stores could not be searched'}</strong>
        <p>{paused?'Your ready products are still available. Check again to continue.':active
          ?ready.size?'You can add products from ready stores while we search the rest.':'Checking prices across your stores.'
          :'You can shop the results from the stores that finished.'}</p>
      </div>
    </div>
    <ul className="ab-store-progress-list">
      {stores.map(([retailer,name])=>{
        const status=statuses.find(s=>s.retailer===retailer)?.status;
        const done=ready.has(retailer);
        const unavailable=status==='failed';
        return <li key={retailer} className={done?'is-ready':unavailable?'is-unavailable':'is-searching'}>
          <span className="ab-store-progress-dot" aria-hidden="true">{done?'✓':unavailable?'!':''}</span>
          <strong>{name}</strong><span>{done?'Ready':unavailable?'Couldn’t load':paused?'Waiting':status==='success'?'Checking prices':'Searching'}</span>
        </li>;
      })}
    </ul>
  </section>;
}
export function SearchSkeletons() {
  return <div className="ab-search-skeletons" aria-hidden="true">{[1,2,3,4].map(key=><div className="ab-search-skeleton" key={key}><div/><span/><span/><span/></div>)}</div>;
}
