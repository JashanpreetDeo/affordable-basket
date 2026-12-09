// Public client configuration only. Supabase, not our Express server, handles passwords.
export function authConfiguration(env={}) {
  const url=String(env.VITE_SUPABASE_URL??'').trim();
  const key=String(env.VITE_SUPABASE_PUBLISHABLE_KEY??'').trim();
  if(!url||!key)return {error:'Account setup is incomplete. Add the Supabase URL and publishable key to .env, then restart the website.'};
  try { const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.pathname!=='/'||parsed.search||parsed.hash)throw new Error(); }
  catch {return {error:'The Supabase project URL is invalid. Use its HTTPS project URL.'};}
  let publishable=key.startsWith('sb_publishable_');
  if(!publishable&&key.split('.').length===3){
    try {const payload=JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));publishable=payload.role==='anon';}catch{/* invalid */}
  }
  if(!publishable)return {error:'Use a Supabase publishable or anon key. Secret and service-role keys must never be used in the website.'};
  return {url,key,error:null};
}
export function validateCredentials({email,password,confirmPassword},mode='login') {
  const cleanEmail=typeof email==='string'?email.trim():'';
  if(cleanEmail.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(cleanEmail))throw new Error('Enter a valid email address.');
  if(mode==='reset')return {email:cleanEmail};
  if(typeof password!=='string'||password.length<1||password.length>128)throw new Error('Enter your password (up to 128 characters).');
  if(mode==='signup'&&password.length<12)throw new Error('Choose a password with at least 12 characters.');
  if(mode==='signup'&&password!==confirmPassword)throw new Error('The passwords do not match.');
  return {email:cleanEmail,password};
}
export function authErrorMessage(error){
  if(error?.code==='invalid_credentials')return 'The email or password is incorrect.';
  if(error?.code==='email_not_confirmed')return 'Confirm your email address before logging in.';
  if(error?.code==='email_address_not_authorized')return 'Email delivery is not configured for this address. Ask the project owner to configure Supabase email settings.';
  if(error?.code==='weak_password')return 'Choose a stronger password with at least 12 characters.';
  if(error?.status===429||String(error?.code??'').includes('rate_limit'))return 'Too many attempts. Please wait a little before trying again.';
  if(error?.name==='AuthRetryableFetchError')return 'We could not reach the account service. Check your connection and try again.';
  return 'We could not complete that request. Please try again.';
}
export function createAccountService(client,redirectTo){
  return {
    async login(input){const values=validateCredentials(input);const {data,error}=await client.auth.signInWithPassword(values);if(error)throw error;return data;},
    async signup(input){const values=validateCredentials(input,'signup');const {data,error}=await client.auth.signUp({...values,options:{emailRedirectTo:redirectTo}});if(error)throw error;return data;},
    async reset(input){const values=validateCredentials(input,'reset');const {error}=await client.auth.resetPasswordForEmail(values.email,{redirectTo});if(error)throw error;},
    async updatePassword(password,confirmPassword){validateCredentials({email:'placeholder@example.test',password,confirmPassword},'signup');const {error}=await client.auth.updateUser({password});if(error)throw error;},
    async logout(){const {error}=await client.auth.signOut({scope:'local'});if(error)throw error;},
  };
}
