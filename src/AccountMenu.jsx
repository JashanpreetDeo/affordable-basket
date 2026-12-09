import { useEffect, useRef, useState } from 'react';
import { UserRound, X } from 'lucide-react';
import { supabase, accountSetupError, recoveryLink, accountLinkError } from './supabase-client.js';
import { authErrorMessage, createAccountService } from './auth-service.js';
import './account.css';

export function AccountMenu(){
  const [user,setUser]=useState(null),[checking,setChecking]=useState(true),[open,setOpen]=useState(Boolean(recoveryLink||accountLinkError));
  const [mode,setMode]=useState(recoveryLink?'update':'login'),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(accountLinkError??''),[message,setMessage]=useState('');
  const dialog=useRef(null),trigger=useRef(null),alive=useRef(true),epoch=useRef(0),pending=useRef(false);
  const service=supabase?createAccountService(supabase,typeof window==='undefined'?'':`${window.location.origin}${window.location.pathname}`):null;
  useEffect(()=>{
    alive.current=true;
    if(!supabase){setChecking(false);return ()=>{alive.current=false;};}
    let current=true,events=0;
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if(!current)return;events++;setUser(session?.user??null);setChecking(false);
      if(event==='PASSWORD_RECOVERY'){setMode('update');setOpen(true);setMessage('Choose your new password.');}
      // Do not call asynchronous Supabase operations inside this callback.
    });
    supabase.auth.getSession().then(({data,error})=>{
      if(!current||events)return;setUser(error?null:data?.session?.user??null);setChecking(false);
      if(error)setError('Your session could not be restored. Please log in again.');
    }).catch(()=>{if(current){setChecking(false);setError('Your session could not be restored. Please log in again.');}});
    return ()=>{current=false;alive.current=false;subscription.unsubscribe();};
  },[]);
  useEffect(()=>{
    if(!dialog.current)return;
    if(open&&!dialog.current.open)dialog.current.showModal();
    if(!open&&dialog.current.open)dialog.current.close();
  },[open]);
  function close(){if(pending.current)return;epoch.current++;setOpen(false);setPassword('');setConfirmPassword('');trigger.current?.focus();}
  function switchMode(next){epoch.current++;setMode(next);setError('');setMessage('');setPassword('');setConfirmPassword('');}
  async function submit(event){
    event.preventDefault();if(pending.current||!service)return;
    pending.current=true;setBusy(true);setError('');setMessage('');const request=++epoch.current;
    try{
      // Client validation errors are shown without ever exposing provider requests or tokens.
      const input={email,password,confirmPassword};
      if(mode==='login'){await service.login(input);if(alive.current&&epoch.current===request){setMessage('You’re logged in.');setPassword('');}}
      else if(mode==='signup'){const data=await service.signup(input);if(alive.current&&epoch.current===request){setMessage(data.session?'Your account is ready.':'Check your email to confirm your account, then return here to log in.');setPassword('');setConfirmPassword('');}}
      else if(mode==='reset'){await service.reset(input);if(alive.current&&epoch.current===request)setMessage('If this email has an account, you’ll receive a password reset link.');}
      else if(mode==='update'){await service.updatePassword(password,confirmPassword);if(alive.current&&epoch.current===request){setMessage('Your password has been updated.');setMode('login');setPassword('');setConfirmPassword('');}}
      else if(mode==='logout'){await service.logout();if(alive.current&&epoch.current===request){setUser(null);setMessage('You’re logged out.');setMode('login');}}
    }catch(err){if(alive.current&&epoch.current===request)setError(err?.constructor===Error?err.message:authErrorMessage(err));}
    finally{pending.current=false;if(alive.current){setBusy(false);}}
  }
  async function logout(event){
    event.preventDefault();if(pending.current||!service)return;
    pending.current=true;setBusy(true);setError('');setPassword('');setConfirmPassword('');
    try{await service.logout();if(alive.current){setUser(null);setMode('login');setMessage('You’re logged out.');}}
    catch(err){if(alive.current)setError(authErrorMessage(err));}
    finally{pending.current=false;if(alive.current)setBusy(false);}
  }
  const title=user&&mode!=='update'?'Your account':({login:'Welcome back',signup:'Create your account',reset:'Reset your password',update:'Choose a new password'})[mode]??'Your account';
  return <>
    <button ref={trigger} className="ab-account-trigger" type="button" aria-label={user?'Open your account':'Log in or create an account'} disabled={checking} onClick={()=>{switchMode('login');setOpen(true);}}><UserRound size={21} aria-hidden="true"/><span>{checking?'…':user?'Account':'Log in'}</span></button>
    <dialog ref={dialog} className="ab-account-dialog" aria-labelledby="account-title" onCancel={event=>{event.preventDefault();close();}} onClose={()=>{if(!pending.current){setOpen(false);setPassword('');setConfirmPassword('');}}}>
      <div className="ab-account-heading"><h2 id="account-title">{title}</h2><button type="button" aria-label="Close account" disabled={busy} onClick={close}><X size={20}/></button></div>
      {accountSetupError?<p role="alert">{accountSetupError}</p>:<>
        {error&&<p className="ab-account-error" role="alert">{error}</p>}
        {message&&<p className="ab-account-message" role="status">{message}</p>}
        {user&&mode!=='update'?<><p>Signed in as <strong>{user.email}</strong></p><p>Open Your basket to save your list to your account or load it on another device.</p><form onSubmit={logout}><button className="ab-account-primary" disabled={busy}>{busy?'Logging out…':'Log out'}</button></form></>:<form onSubmit={submit}>
          {mode!=='update'&&<label>Email<input autoFocus type="email" autoComplete="email" required maxLength={254} value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/></label>}
          {mode!=='reset'&&<label>Password<input type="password" autoComplete={mode==='login'?'current-password':'new-password'} required minLength={mode==='login'?1:12} maxLength={128} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>}
          {(mode==='signup'||mode==='update')&&<><label>Confirm password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={confirmPassword} disabled={busy} onChange={e=>setConfirmPassword(e.target.value)}/></label><small>Use at least 12 characters.</small></>}
          <button className="ab-account-primary" type="submit" disabled={busy||checking}>{busy?'Please wait…':({login:'Log in',signup:'Create account',reset:'Send reset link',update:'Save new password'})[mode]}</button>
        </form>}
        {!user&&mode!=='update'&&<div className="ab-account-links"><button type="button" disabled={busy} onClick={()=>switchMode(mode==='signup'?'login':'signup')}>{mode==='signup'?'Already registered? Log in':'Create an account'}</button><button type="button" disabled={busy} onClick={()=>switchMode(mode==='reset'?'login':'reset')}>{mode==='reset'?'Back to login':'Forgot password?'}</button></div>}
      </>}
    </dialog>
  </>;
}
