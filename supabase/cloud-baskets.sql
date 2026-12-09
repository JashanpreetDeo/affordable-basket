-- Run once in Supabase SQL Editor. No passwords or secret keys required.
begin;
create or replace function public.basket_cloud_items_valid(payload jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare entry jsonb; snap jsonb; k text;
begin
 if jsonb_typeof(payload) is distinct from 'array' then return false; end if;
 if jsonb_array_length(payload)>50 or octet_length(payload::text)>180000 then return false; end if;
 for entry in select value from jsonb_array_elements(payload) loop
  if jsonb_typeof(entry) is distinct from 'object' then return false; end if;
  if exists(select 1 from jsonb_object_keys(entry) as x(key) where key not in ('productId','quantity','weightGrams','snapshot')) then return false; end if;
  if jsonb_typeof(entry->'productId') is distinct from 'number' or jsonb_typeof(entry->'quantity') is distinct from 'number' then return false; end if;
  if (entry->>'productId') !~ '^[0-9]+$' or (entry->>'quantity') !~ '^[0-9]+$' then return false; end if;
  if (entry->>'productId')::numeric not between 1 and 9007199254740991 or (entry->>'quantity')::numeric not between 1 and 99 then return false; end if;
  if entry ? 'weightGrams' then
   if jsonb_typeof(entry->'weightGrams') is distinct from 'number' or (entry->>'weightGrams') !~ '^[0-9]+$' then return false; end if;
   if (entry->>'weightGrams')::numeric not between 1 and 100000 or (entry->>'quantity')::numeric<>1 then return false; end if;
  end if;
  snap=entry->'snapshot';
  if snap is not null then
   if jsonb_typeof(snap) is distinct from 'object' then return false; end if;
   for k in select jsonb_object_keys(snap) loop
    if k not in ('name','size','imageUrl','manufacturerBrand','brand','storeName','retailer','retailerProductId','storeId','sourceUrl','purchaseUnit') then return false; end if;
    if k='purchaseUnit' then
     if jsonb_typeof(snap->k) is distinct from 'string' or snap->>k not in ('weight','package') then return false; end if;
     if (snap->>k='weight') is distinct from (entry ? 'weightGrams') then return false; end if;
    elsif k='storeId' then
     if jsonb_typeof(snap->k) is distinct from 'number' or (snap->>k) !~ '^[0-9]+$' then return false; end if;
     if (snap->>k)::numeric not between 1 and 9007199254740991 then return false; end if;
    else
     if jsonb_typeof(snap->k) is distinct from 'string' or length(snap->>k)>(case when k in ('imageUrl','sourceUrl') then 2000 when k='name' then 200 else 120 end) then return false; end if;
    end if;
   end loop;
  end if;
 end loop;
 return (select count(*)=count(distinct value->>'productId') from jsonb_array_elements(payload));
end $$;
create table if not exists public.basket_cloud_lists (
 user_id uuid not null references auth.users(id) on delete cascade,
 postal_code text not null check(postal_code ~ '^[ABCEGHJ-NPRSTVXY][0-9][ABCEGHJ-NPRSTVWXYZ][0-9][ABCEGHJ-NPRSTVWXYZ][0-9]$'),
 items jsonb not null default '[]'::jsonb check(public.basket_cloud_items_valid(items)),
 revision integer not null default 1 check(revision>0),
 updated_at timestamptz not null default now(),
 primary key(user_id,postal_code)
);
alter table public.basket_cloud_lists enable row level security;
alter table public.basket_cloud_lists force row level security;
revoke all on public.basket_cloud_lists from public,anon,authenticated;
grant select,insert,update,delete on public.basket_cloud_lists to authenticated;
drop policy if exists basket_cloud_owner on public.basket_cloud_lists;
create policy basket_cloud_owner on public.basket_cloud_lists for all to authenticated
 using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create or replace function public.save_basket_cloud_list(p_owner_id uuid,p_postal_code text,p_items jsonb,p_expected_revision integer)
returns table(revision integer,updated_at timestamptz) language plpgsql security invoker set search_path='' as $$
declare owner_id uuid=auth.uid(); saved_revision integer; saved_at timestamptz;
begin
 if owner_id is null or owner_id is distinct from p_owner_id then raise insufficient_privilege using message='Authentication required'; end if;
 if p_expected_revision is null or p_expected_revision<0 then raise invalid_parameter_value using message='Invalid basket revision'; end if;
 if p_expected_revision=0 then
  insert into public.basket_cloud_lists(user_id,postal_code,items) values(owner_id,p_postal_code,p_items)
   on conflict (user_id,postal_code) do nothing returning basket_cloud_lists.revision,basket_cloud_lists.updated_at into saved_revision,saved_at;
 else
  update public.basket_cloud_lists as b set items=p_items,revision=b.revision+1,updated_at=clock_timestamp()
   where b.user_id=owner_id and b.postal_code=p_postal_code and b.revision=p_expected_revision
   returning b.revision,b.updated_at into saved_revision,saved_at;
 end if;
 if saved_revision is null then raise serialization_failure using message='Basket changed on another device'; end if;
 return query select saved_revision,saved_at;
end $$;
revoke all on function public.save_basket_cloud_list(uuid,text,jsonb,integer) from public,anon;
grant execute on function public.save_basket_cloud_list(uuid,text,jsonb,integer) to authenticated;
commit;
