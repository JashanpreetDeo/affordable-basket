import test from 'node:test';
import assert from 'node:assert/strict';
import {authConfiguration,validateCredentials,authErrorMessage,createAccountService} from '../src/auth-service.js';
const env={VITE_SUPABASE_URL:'https://example.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
const credentials={email:'jay@example.test',password:'a-long-test-password',confirmPassword:'a-long-test-password'};
test('configuration accepts only public keys and safe HTTPS project URL',()=>{
 assert.equal(authConfiguration(env).error,null);
 const jwt=role=>`e30.${Buffer.from(JSON.stringify({role})).toString('base64url')}.signature`;
 assert.equal(authConfiguration({...env,VITE_SUPABASE_PUBLISHABLE_KEY:jwt('anon')}).error,null);
 for(const key of ['sb_secret_test',jwt('service_role'),'bad-key',''])assert.ok(authConfiguration({...env,VITE_SUPABASE_PUBLISHABLE_KEY:key}).error);
 for(const url of ['http://example.test','https://user:pass@example.test','not-url'])assert.ok(authConfiguration({...env,VITE_SUPABASE_URL:url}).error);
 assert.ok(authConfiguration({}).error);
});
test('signup validates email password length and confirmation before any request',()=>{
 for(const input of [{...credentials,email:'invalid'}, {...credentials,password:'short'}, {...credentials,confirmPassword:'wrong'}])assert.throws(()=>validateCredentials(input,'signup'));
 const password='  a password with spaces  ';
 assert.equal(validateCredentials({...credentials,email:' jay@example.test ',password,confirmPassword:password},'signup').password,password);
 assert.deepEqual(validateCredentials({email:credentials.email},'reset'),{email:credentials.email});
});
function mock(method,response){const calls=[];return {calls,client:{auth:{[method]:async arg=>{calls.push(arg);return response;}}}};}
test('signup passes public redirect and handles pending email confirmation without a fake session',async()=>{
 const m=mock('signUp',{data:{user:{id:'one'},session:null},error:null});const service=createAccountService(m.client,'http://localhost:5173/');
 const result=await service.signup(credentials);assert.equal(result.session,null);
 assert.deepEqual(m.calls,[{email:credentials.email,password:credentials.password,options:{emailRedirectTo:'http://localhost:5173/'}}]);
});
test('invalid signup sends no network request',async()=>{
 const m=mock('signUp',{});await assert.rejects(createAccountService(m.client,'').signup({...credentials,confirmPassword:'wrong'}));assert.equal(m.calls.length,0);
});
test('login uses password auth and does not silently turn errors into success',async()=>{
 const error={code:'invalid_credentials'};const m=mock('signInWithPassword',{data:null,error});await assert.rejects(createAccountService(m.client,'').login(credentials),e=>e===error);
 assert.deepEqual(m.calls[0],{email:credentials.email,password:credentials.password});assert.equal(authErrorMessage(error),'The email or password is incorrect.');
});
test('login returns session and logout requests local-session revocation',async()=>{
 const session={user:{id:'one'}};const m=mock('signInWithPassword',{data:{session},error:null});assert.equal((await createAccountService(m.client,'').login(credentials)).session,session);
 const out=mock('signOut',{error:null});await createAccountService(out.client,'').logout();assert.deepEqual(out.calls,[{scope:'local'}]);
});
test('password reset sends configured same-site return URL',async()=>{
 const calls=[];const client={auth:{resetPasswordForEmail:async(...args)=>{calls.push(args);return {error:null};}}};await createAccountService(client,'http://localhost:5173/').reset({email:credentials.email});assert.deepEqual(calls,[[credentials.email,{redirectTo:'http://localhost:5173/'}]]);
});
test('password update requires matching strong password and forwards only password',async()=>{
 const m=mock('updateUser',{error:null});const service=createAccountService(m.client,'');await assert.rejects(service.updatePassword('short','short'));assert.equal(m.calls.length,0);await service.updatePassword(credentials.password,credentials.confirmPassword);assert.deepEqual(m.calls,[{password:credentials.password}]);
});
test('provider errors are translated without echoing request messages or tokens',()=>{
 const secret='private-token-example';assert.ok(!authErrorMessage({message:secret}).includes(secret));assert.match(authErrorMessage({status:429}),/wait/);assert.match(authErrorMessage({code:'email_not_confirmed'}),/Confirm/);
});
