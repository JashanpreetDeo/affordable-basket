import {useEffect,useRef,useState} from 'react';
import {supabase} from './supabase-client.js';
import {createCloudBasketService,cloudBasketError} from './cloud-basket-service.js';
import './cloud-baskets.css';
export function CloudBasketControls({accountId,postalCode,items,products,disabled,onLoad,onImportGuest}){
 const [revision,setRevision]=useState(null),[exists,setExists]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const active=useRef(true),lock=useRef(false),lastSignature=useRef(null);
 const service=supabase?createCloudBasketService(supabase):null;
 const signature=JSON.stringify(items.map(i=>[i.productId,i.quantity,i.weightGrams]));
 useEffect(()=>{
  active.current=true;let valid=true;
  if(!service||!accountId)return ()=>{active.current=false;};
  setBusy(true);lock.current=true;
  service.load(accountId,postalCode).then(data=>{if(valid){setRevision(data.revision);setExists(data.exists);}})
   .catch(err=>{if(valid)setError(cloudBasketError(err));})
   .finally(()=>{if(valid){setBusy(false);lock.current=false;}});
  return ()=>{valid=false;active.current=false;};
 },[accountId,postalCode]);
 async function refresh(load){
  if(lock.current||!service||!accountId)return;
  if(load&&items.length&&!window.confirm('Replace your current list with your cloud-saved basket for this postal code?'))return;
  lock.current=true;setBusy(true);setError('');setMessage('');
  try{
   const data=await service.load(accountId,postalCode);
   if(!active.current)return;
   setRevision(data.revision);setExists(data.exists);
   if(load){
    if(data.exists){lastSignature.current=JSON.stringify(data.items.map(i=>[i.productId,i.quantity,i.weightGrams]));setMessage('Your saved basket is loaded.');await onLoad(data.items);}
    else setMessage('No basket has been saved for this postal code yet.');
   }else setMessage('Cloud basket checked. Choose Load saved basket to open it.');
  }catch(err){if(active.current)setError(cloudBasketError(err));}
  finally{if(active.current){lock.current=false;setBusy(false);}}
 }
 async function save(){
  if(lock.current||!service||!accountId||revision===null)return;
  if(!items.length&&exists&&!window.confirm('Save an empty basket? This clears the saved list for this postal code.'))return;
  lock.current=true;setBusy(true);setError('');setMessage('');
  const currentSignature=signature;
  try{
   const data=await service.save(accountId,postalCode,items,products,revision);
   if(active.current){setRevision(data.revision);setExists(true);lastSignature.current=currentSignature;setMessage('Basket saved to your account.');}
  }catch(err){if(active.current){setError(cloudBasketError(err));if(err?.code==='40001')setRevision(null);}}
  finally{if(active.current){lock.current=false;setBusy(false);}}
 }
 if(!accountId)return <p className="ab-cloud-guest">Log in to save your basket across devices.</p>;
 return <section className="ab-cloud-basket" aria-label="Cloud basket">
  <div><strong>Your saved basket</strong><p>Saved separately for {postalCode}. Prices older than 24 hours update when you load this basket.</p></div>
  <div className="ab-cloud-actions">
   <button type="button" disabled={disabled||busy||revision===null} onClick={save}>{busy?'Please wait…':'Save basket'}</button>
   <button type="button" disabled={disabled||busy||!exists} onClick={()=>refresh(true)}>Load saved basket</button>
   <button type="button" disabled={disabled||busy} onClick={()=>refresh(false)}>Check for updates</button>
   <button type="button" disabled={disabled||busy} onClick={()=>{if(!items.length||window.confirm('Replace your current list with this device’s guest basket?')){onImportGuest();setMessage('Guest basket copied. Save it to keep it in your account.');lastSignature.current=null;}}}>Use guest basket</button>
  </div>
  {message&&<p role="status">{lastSignature.current&&lastSignature.current!==signature?'Your list has changed. Save it to update your cloud basket.':message}</p>}
  {error&&<p role="alert">{error}</p>}
  {!message&&!error&&!busy&&<p>{exists?'A saved basket is available. Load it or save your current list.':'Save your first basket for this postal code.'}</p>}
 </section>;
}
