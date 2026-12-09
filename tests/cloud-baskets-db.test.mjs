// Real PostgreSQL engine in WASM. No cloud project or credentials are used.
import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const items=JSON.stringify([{productId:123,quantity:2,snapshot:{name:'Organic eggs',size:'12 ea'}}]);
async function setup(){const db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${A}'),('${B}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to authenticated,anon;`);await db.exec(await readFile(new URL('../supabase/cloud-baskets.sql',import.meta.url),'utf8'));return db;}
async function asUser(db,id){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${id}',false);`);}
async function save(db,id,postal='V3S0C3',payload=items,rev=0){return db.query('select * from public.save_basket_cloud_list($1,$2,$3::jsonb,$4)',[id,postal,payload,rev]);}
test('database validates payload, persists basket and enforces optimistic revisions',async()=>{
 const db=await setup();try{await asUser(db,A);const first=await save(db,A);assert.equal(first.rows[0].revision,1);assert.equal((await save(db,A,'V3S0C3',items,1)).rows[0].revision,2);await assert.rejects(save(db,A,'V3S0C3',items,1),e=>e.code==='40001');assert.equal((await db.query('select revision from public.basket_cloud_lists')).rows[0].revision,2);
 await assert.rejects(save(db,A,'BAD','[]'));await assert.rejects(save(db,A,'V3S0C3','[{"productId":1,"quantity":0}]',2));await assert.rejects(save(db,A,'V3S0C3','[{"productId":1,"quantity":1,"snapshot":{"price":0.01}}]',2));await assert.rejects(save(db,A,'V3S0C3','[{"productId":1,"quantity":1},{"productId":1,"quantity":2}]',2));assert.equal((await save(db,A,'V3S0C3','[]',2)).rows[0].revision,3);
 }finally{await db.close();}
});
test('RLS blocks other accounts and anonymous access; RPC binds identity even during session switch',async()=>{
 const db=await setup();try{await asUser(db,A);await save(db,A);await asUser(db,B);assert.equal((await db.query('select * from public.basket_cloud_lists')).rows.length,0);await assert.rejects(save(db,A,'V3S0C3',items,1),e=>e.code==='42501');assert.equal((await db.query('update public.basket_cloud_lists set items=\'[]\' where user_id=$1 returning *',[A])).rows.length,0);assert.equal((await db.query('delete from public.basket_cloud_lists where user_id=$1 returning *',[A])).rows.length,0);
 await assert.rejects(db.query('insert into public.basket_cloud_lists(user_id,postal_code,items) values($1,$2,$3::jsonb)',[A,'V3S0C3',items]),e=>e.code==='42501');await save(db,B);await save(db,B,'M5V2T6');assert.equal((await db.query('select * from public.basket_cloud_lists')).rows.length,2);
 await db.exec('reset role;set role anon;');await assert.rejects(db.query('select * from public.basket_cloud_lists'),e=>e.code==='42501');await assert.rejects(save(db,A),e=>e.code==='42501');
 }finally{await db.close();}
});
test('weight migration keeps old baskets and round-trips validated gram targets without storing prices',async()=>{
 const db=await setup();try{
  await asUser(db,A);await save(db,A);
  const weighted=[{productId:777,quantity:1,weightGrams:1500,snapshot:{name:'Loose carrots',size:'Sold by weight',purchaseUnit:'weight'}}];
  await save(db,A,'V3S0C3',JSON.stringify(weighted),1);
  assert.deepEqual((await db.query('select items from public.basket_cloud_lists')).rows[0].items,weighted);
  for(const change of [{weightGrams:0},{weightGrams:100001},{weightGrams:1.5},{weightGrams:'1000'},{quantity:2},
   {snapshot:{purchaseUnit:'package'}},{snapshot:{purchaseUnit:'weight',cents:123}},{snapshot:{purchaseUnit:'each'}}]) {
   await assert.rejects(save(db,A,'V3S0C3',JSON.stringify([{...weighted[0],...change}]),2),error=>error.code==='23514');
  }
  await save(db,A,'V3S0C3',items,2);
  assert.deepEqual((await db.query('select items from public.basket_cloud_lists')).rows[0].items,JSON.parse(items));
 }finally{await db.close();}
});
