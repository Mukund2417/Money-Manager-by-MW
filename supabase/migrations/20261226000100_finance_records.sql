-- Apply as one transaction after schema.sql. No user IDs or secrets in this file.
begin;
set local lock_timeout = '5s';
create schema mw_private;
revoke all on schema mw_private from public, anon, authenticated;
grant usage on schema mw_private to authenticated;
alter default privileges in schema mw_private revoke execute on functions from public;

-- Reject first-factor-only sessions when a user has enabled MFA.
create function mw_private.member() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when auth.jwt()->>'aal' = 'aal2' or not exists (
    select 1 from auth.mfa_factors where user_id = auth.uid() and status = 'verified'
  ) then auth.uid() end
$$;
revoke all on function mw_private.member() from public,anon;
grant execute on function mw_private.member() to authenticated;

create table public.finance_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 attributes jsonb not null check (jsonb_typeof(attributes)='object'),
 extras jsonb not null default '{}',
 revision bigint not null check (revision>0),
 updated_at timestamptz not null default now()
);
create table public.finance_accounts (
 user_id uuid not null references public.finance_profiles on delete cascade,
 id text not null check (id in ('bank','cash')),
 opening numeric(16,2) not null,
 primary key(user_id,id)
);

-- The payload preserves existing export fields. Key report columns are separately indexed.
do $$
declare k text;
begin
 foreach k in array array['transactions','budgets','goals','recurring_transactions','notifications','categories'] loop
  execute format('create table public.%I (
    user_id uuid not null references public.finance_profiles on delete cascade,
    id text not null check (length(id) between 1 and 120),
    payload jsonb not null check (jsonb_typeof(payload)=''object'' and payload ? ''id'' and payload->>''id''=id),
    position bigint generated always as identity,
    primary key(user_id,id))','finance_'||k);
 end loop;
 foreach k in array array['profiles','accounts','transactions','budgets','goals','recurring_transactions','notifications','categories'] loop
  execute format('alter table public.%I enable row level security','finance_'||k);
  execute format('revoke all on public.%I from anon,authenticated,public','finance_'||k);
  execute format('grant select on public.%I to authenticated','finance_'||k);
  execute format('create policy own_records on public.%I for select to authenticated using (user_id=(select mw_private.member()))','finance_'||k);
 end loop;
end $$;

alter table public.finance_transactions
 add column spent_on text generated always as (payload->>'date') stored not null,
 add column amount numeric generated always as ((payload->>'amount')::numeric) stored not null,
 add column category text generated always as (payload->>'category') stored not null,
 add column kind text generated always as (payload->>'type') stored not null,
 add constraint finance_valid_entry check (amount>0 and amount<=10000000000 and amount=round(amount,2)
   and kind in ('income','expense','transfer') and payload->>'account' in ('bank','cash')
   and length(spent_on)=10 and spent_on=(spent_on::date)::text);
create index finance_tx_period on public.finance_transactions(user_id,spent_on desc);
create index finance_tx_group on public.finance_transactions(user_id,category,spent_on);
create index finance_tx_order on public.finance_transactions(user_id,position);
create index finance_next_due on public.finance_recurring_transactions(user_id,(payload->>'next'));
create index finance_budget_period on public.finance_budgets(user_id,(payload->>'month'));

create table mw_private.backups (
 user_id uuid references auth.users(id) on delete cascade,
 revision bigint not null,
 created_at timestamptz not null default now(),
 data jsonb not null,
 primary key (user_id,revision)
);
revoke all on mw_private.backups from public,authenticated,anon;
alter table mw_private.backups enable row level security;

-- A read-compatible projection lets old and new clients coexist during deployment.
create function mw_private.workspace(owner_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select p.extras || jsonb_build_object(
  'version',1,'profile',p.attributes||jsonb_build_object(
    'opening',(select opening from public.finance_accounts where user_id=owner_id and id='bank'),
    'cash',(select opening from public.finance_accounts where user_id=owner_id and id='cash')),
  'transactions',coalesce((select jsonb_agg(payload order by position) from public.finance_transactions where user_id=owner_id),'[]'),
  'budgets',coalesce((select jsonb_agg(payload order by position) from public.finance_budgets where user_id=owner_id),'[]'),
  'goals',coalesce((select jsonb_agg(payload order by position) from public.finance_goals where user_id=owner_id),'[]'),
  'recurring',coalesce((select jsonb_agg(payload order by position) from public.finance_recurring_transactions where user_id=owner_id),'[]'),
  'notifications',coalesce((select jsonb_agg(payload order by position) from public.finance_notifications where user_id=owner_id),'[]'),
  'categories',coalesce((select jsonb_agg(payload order by position) from public.finance_categories where user_id=owner_id),'[]'))
 from public.finance_profiles p where p.user_id=owner_id
$$;
revoke all on function mw_private.workspace(uuid) from public,anon;
grant execute on function mw_private.workspace(uuid) to authenticated;

create function mw_private.checkpoint(u uuid, rev bigint, forced boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if forced or not exists(select 1 from mw_private.backups where user_id=u and created_at>=now()-interval '24 hours') then
   insert into mw_private.backups(user_id,revision,data) values (u,rev,mw_private.workspace(u)) on conflict do nothing;
   delete from mw_private.backups where user_id=u and revision in (
     select revision from mw_private.backups where user_id=u order by revision desc offset 7);
 end if;
end $$;

-- Also used for imports. All table names are selected from a fixed list.
create function mw_private.replace_workspace(u uuid, doc jsonb, rev bigint, stamp timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare k text; t text;
begin
 if doc->>'version' is distinct from '1' or jsonb_typeof(doc->'profile') is distinct from 'object'
    or pg_column_size(doc::text)>10485760 then raise exception 'Invalid workspace'; end if;
 insert into public.finance_profiles(user_id,attributes,extras,revision,updated_at)
 values (u,(doc->'profile')-'opening'-'cash',doc-array['version','profile','transactions','budgets','goals','recurring','notifications','categories'],rev,stamp)
 on conflict(user_id) do update set attributes=excluded.attributes,extras=excluded.extras,revision=excluded.revision,updated_at=excluded.updated_at;
 insert into public.finance_accounts(user_id,id,opening) values
 (u,'bank',(doc#>>'{profile,opening}')::numeric),(u,'cash',(doc#>>'{profile,cash}')::numeric)
 on conflict(user_id,id) do update set opening=excluded.opening;
 foreach k in array array['transactions','budgets','goals','recurring','notifications','categories'] loop
  t:='finance_'||case when k='recurring' then 'recurring_transactions' else k end;
  execute format('delete from public.%I where user_id=$1',t) using u;
  execute format('insert into public.%I(user_id,id,payload)
   select $1,rowdata->>''id'',rowdata from jsonb_array_elements($2) with ordinality as x(rowdata,ord) order by ord',t)
    using u,coalesce(doc->k,'[]'::jsonb);
 end loop;
end $$;

-- Retain the exact pre-migration records in a restricted schema.
lock table public.finance_workspaces in access exclusive mode;
alter table public.finance_workspaces set schema mw_private;
revoke all on mw_private.finance_workspaces from public,anon,authenticated;
do $$
declare r record;
begin
 for r in select * from mw_private.finance_workspaces loop
  perform mw_private.replace_workspace(r.user_id,r.data,r.revision,r.updated_at);
  if mw_private.workspace(r.user_id) is distinct from (jsonb_build_object('recurring','[]'::jsonb,'notifications','[]'::jsonb,'categories','[]'::jsonb)||r.data) then
   raise exception 'Data comparison failed. Roll back migration.';
  end if;
 end loop;
end $$;

create view public.finance_workspaces with (security_invoker=true) as
 select user_id,mw_private.workspace(user_id) as data,revision,updated_at from public.finance_profiles;

create function mw_private.save_workspace() returns trigger
language plpgsql security definer set search_path='' as $$
declare u uuid:=mw_private.member(); current_rev bigint;
begin
 if u is null or new.user_id is distinct from u then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,0));
 select revision into current_rev from public.finance_profiles where user_id=u for update;
 if tg_op='INSERT' then
  if current_rev is not null or new.revision<>1 then raise unique_violation; end if;
 else
  if old.user_id<>u or old.revision is distinct from current_rev or new.revision<>old.revision+1 then raise unique_violation; end if;
  perform mw_private.checkpoint(u,current_rev,true);
 end if;
 new.updated_at:=now();
 perform mw_private.replace_workspace(u,new.data,new.revision,new.updated_at);
 return new;
end $$;
create trigger finance_write instead of insert or update on public.finance_workspaces
 for each row execute function mw_private.save_workspace();
revoke all on public.finance_workspaces from public,anon,authenticated;
grant select,insert,update on public.finance_workspaces to authenticated;

-- Normal saves send only the changed rows. Lock and revision check are in the same transaction.
create function public.finance_apply(expected_revision bigint, changes jsonb) returns bigint
language plpgsql security definer set search_path='' as $$
declare u uuid:=mw_private.member(); rev bigint; k text; t text; n int; patch jsonb; opening text;
begin
 if u is null then raise insufficient_privilege; end if;
 if changes is null or jsonb_typeof(changes)<>'object' or pg_column_size(changes::text)>10485760
 or changes-array['transactions','budgets','goals','recurring','notifications','categories']<>'{}'::jsonb then
  raise exception 'Invalid changes';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,0));
 select revision,attributes->>'openingDate' into rev,opening from public.finance_profiles where user_id=u for update;
 if rev is null or rev is distinct from expected_revision then raise unique_violation; end if;
 perform mw_private.checkpoint(u,rev,false);
 foreach k in array array['transactions','budgets','goals','recurring','notifications','categories'] loop
  patch:=changes->k;
  if patch is null then continue; end if;
  t:='finance_'||case when k='recurring' then 'recurring_transactions' else k end;
  execute format('delete from public.%I where user_id=$1 and id in (select jsonb_array_elements_text($2))',t)
   using u,patch->'remove';
  execute format('insert into public.%I (user_id,id,payload)
    select $1,v->>''id'',v from jsonb_array_elements($2) with ordinality as x(v,i) order by i
    on conflict(user_id,id) do update set payload=excluded.payload',t) using u,patch->'upsert';
  execute format('select count(*) from public.%I where user_id=$1',t) into n using u;
  if n > (case k when 'transactions' then 20000 when 'notifications' then 2000 else 500 end) then raise exception 'Record limit exceeded'; end if;
 end loop;
 if exists (select 1 from jsonb_array_elements(changes#>'{transactions,upsert}') as x(v)
   where v->>'date'>to_char(now() at time zone 'Asia/Kolkata','YYYY-MM-DD')
   or (v->>'type'<>'expense' and v->>'date'<opening)) then raise exception 'Invalid date'; end if;
 if exists (select 1 from jsonb_array_elements(changes#>'{recurring,upsert}') as x(v)
   where v->>'type'='income' and v->>'active'='true' and v->>'next'<opening) then raise exception 'Invalid schedule'; end if;
 update public.finance_profiles set revision=rev+1,updated_at=now() where user_id=u;
 return rev+1;
end $$;

create function public.finance_backups() returns table(revision bigint,created_at timestamptz)
 language sql stable security definer set search_path='' as $$
 select revision,created_at from mw_private.backups where user_id=mw_private.member() order by revision desc
$$;
create function public.finance_backup(backup_revision bigint) returns jsonb
 language sql stable security definer set search_path='' as $$
 select data from mw_private.backups where user_id=mw_private.member() and revision=backup_revision
$$;
-- Return coarse device labels for this account only. No raw identifiers or IPs.
create function public.finance_sessions() returns table(platform text,started timestamptz,is_current boolean)
 language sql stable security definer set search_path='' as $$
 select case when s.user_agent ilike '%android%' then 'Android'
             when s.user_agent ilike any (array['%iphone%','%ipad%']) then 'iPhone or iPad'
             when s.user_agent ilike '%windows%' then 'Windows'
             when s.user_agent ilike '%macintosh%' then 'Mac'
             when s.user_agent ilike '%linux%' then 'Linux'
             else 'Browser' end,
        s.created_at,s.id::text=auth.jwt()->>'session_id'
 from auth.sessions s
 where s.user_id=mw_private.member() and (s.not_after is null or s.not_after>now())
 order by s.created_at desc
$$;
revoke all on function public.finance_sessions() from public,anon;
grant execute on function public.finance_sessions() to authenticated;

-- Production CI checks this non-sensitive version before it can publish the app.
create function public.finance_schema_version() returns integer
 language sql immutable security invoker set search_path='' as $$ select 2 $$;
revoke all on function public.finance_schema_version() from public;
grant execute on function public.finance_schema_version() to anon,authenticated;
revoke all on all functions in schema mw_private from public,anon,authenticated;
grant execute on function mw_private.member(),mw_private.workspace(uuid) to authenticated;
revoke all on function public.finance_apply(bigint,jsonb),public.finance_backups(),public.finance_backup(bigint) from public,anon;
grant execute on function public.finance_apply(bigint,jsonb),public.finance_backups(),public.finance_backup(bigint) to authenticated;
notify pgrst,'reload schema';
commit;
