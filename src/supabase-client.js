import { createClient } from '@supabase/supabase-js';
import { authConfiguration } from './auth-service.js';
const config=authConfiguration(import.meta.env);
const callback=typeof window==='undefined'?new URLSearchParams():new URLSearchParams(window.location.hash.replace(/^#/,''));
export const recoveryLink=callback.get('type')==='recovery';
export const accountLinkError=callback.has('error')?'This account link has expired or is invalid. Request a new link.':null;
export const accountSetupError=config.error;
export const supabase=config.error?null:createClient(config.url,config.key,{
  auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'affordable-basket-auth'},
});
