-- Run once after 20261226000100_finance_records.sql. No personal rows are copied.
begin;
set local lock_timeout = '5s';

create table mw_private.finance_groups (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid references auth.users on delete set null,
 title text not null check (length(trim(title)) between 1 and 80),
 kind text not null check (kind in ('trip','group')),
 starts date, ends date, archived boolean not null default false,
 revision integer not null default 1, updated_at timestamptz not null default now(),
 invite_hash bytea unique, expires timestamptz,
 check (starts between date '1900-01-01' and date '9999-12-31'),
 check (ends between date '1900-01-01' and date '9999-12-31'),
 check (ends is null or starts is null or ends>=starts)
);
create index finance_groups_owner on mw_private.finance_groups(owner_id);

-- Each group gets its own member IDs. Never return account IDs or emails.
create table mw_private.group_members (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null references mw_private.finance_groups on delete cascade,
 account_id uuid references auth.users on delete set null,
 nickname text not null check (length(trim(nickname)) between 1 and 48),
 joined timestamptz not null default now(), active boolean not null default true,
 unique(group_id,account_id), unique(group_id,id)
);
create index group_members_account on mw_private.group_members(account_id) where active;
create unique index group_member_names on mw_private.group_members(group_id,lower(nickname)) where active;

-- All money is integer paise. For expenses, shares maps member ID to paise.
create table mw_private.group_entries (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null references mw_private.finance_groups on delete cascade,
 creator uuid not null, payer uuid not null, recipient uuid,
 label text not null check (length(trim(label)) between 1 and 120),
 spent_on date not null, amount bigint not null check (amount between 1 and 100000000000),
 shares jsonb not null, created_at timestamptz not null default now(),
 foreign key (group_id,creator) references mw_private.group_members(group_id,id),
 foreign key (group_id,payer) references mw_private.group_members(group_id,id),
 foreign key (group_id,recipient) references mw_private.group_members(group_id,id),
 check (recipient is null or (recipient<>payer and shares='{}'::jsonb))
);
create index group_entries_group on mw_private.group_entries(group_id,spent_on,created_at);
alter table mw_private.finance_groups enable row level security;
alter table mw_private.group_members enable row level security;
alter table mw_private.group_entries enable row level security;
revoke all on mw_private.finance_groups,mw_private.group_members,mw_private.group_entries from public,anon,authenticated;

create function mw_private.group_balance(gid uuid,person uuid) returns bigint
 language sql stable set search_path='' as $$
 select coalesce(sum((case when payer=person then amount else 0 end)
   - (case when recipient=person then amount else 0 end)
   - coalesce((shares->>person::text)::bigint,0)),0)::bigint
 from mw_private.group_entries where group_id=gid
$$;
revoke all on function mw_private.group_balance(uuid,uuid) from public,anon,authenticated;

-- This is the only group data interface. Serialize changes per group and require
-- the displayed revision so two devices cannot both record the same payment.
create function public.finance_groups(operation text, payload jsonb default '{}') returns jsonb
 language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=mw_private.member();
 g mw_private.finance_groups%rowtype;
 old_entry mw_private.group_entries%rowtype;
 me uuid;
 target uuid;
 token uuid;
 nick text:=btrim(payload->>'nickname');
 label_text text:=btrim(payload->>'title');
 payer_id uuid;
 entry_date date;
 price bigint;
 parts jsonb;
 result jsonb;
begin
 if actor is null then raise exception 'sign_in_required'; end if;
 if jsonb_typeof(payload) is distinct from 'object' or pg_column_size(payload)>16384 then raise exception 'invalid_request'; end if;
 if operation='list' then
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',f.id,'title',f.title,'kind',f.kind,'starts',f.starts,'ends',f.ends,'archived',f.archived,
    'owner',f.owner_id=actor,'balance',mw_private.group_balance(f.id,m.id),
    'count',(select count(*) from mw_private.group_members x where x.group_id=f.id and x.active and x.account_id is not null),
    'total',(select coalesce(sum(amount),0) from mw_private.group_entries e where e.group_id=f.id and e.recipient is null)
   ) order by f.archived,f.updated_at desc),'[]') into result
   from mw_private.group_members m join mw_private.finance_groups f on f.id=m.group_id
   where m.account_id=actor and m.active;
  return result;
 end if;
 if operation in ('create','join') and (nick is null or length(nick) not between 1 and 48) then raise exception 'invalid_name'; end if;
 if operation in ('create','update') and (label_text is null or length(label_text) not between 1 and 80) then raise exception 'invalid_name'; end if;
 if operation='create' then
  if (select count(*) from mw_private.finance_groups where owner_id=actor)>=100 then raise exception 'group_limit'; end if;
  insert into mw_private.finance_groups(owner_id,title,kind,starts,ends)
   values(actor,label_text,payload->>'kind',nullif(payload->>'starts','')::date,nullif(payload->>'ends','')::date)
   returning * into g;
  insert into mw_private.group_members(group_id,account_id,nickname) values(g.id,actor,nick) returning id into me;
 elsif operation in ('preview','join') then
  -- An invite is a one-time capability. Preview exposes only the group title and type.
  select * into g from mw_private.finance_groups
    where invite_hash=sha256(convert_to((payload->>'token')::uuid::text,'UTF8'))
     and expires>now() and not archived for update;
  if not found then raise exception 'invalid_invite'; end if;
  if operation='preview' then return jsonb_build_object('title',g.title,'kind',g.kind); end if;
  if exists(select 1 from mw_private.group_members where group_id=g.id and account_id=actor and active) then raise exception 'already_joined'; end if;
  if (select count(*) from mw_private.group_members where group_id=g.id and active)>=50 then raise exception 'member_limit'; end if;
  insert into mw_private.group_members(group_id,account_id,nickname) values(g.id,actor,nick)
   on conflict(group_id,account_id) do update set active=true,nickname=excluded.nickname returning id into me;
  update mw_private.finance_groups set invite_hash=null,expires=null where id=g.id;
 else
  select f.* into g from mw_private.finance_groups f
   where f.id=(payload->>'id')::uuid and exists(select from mw_private.group_members m
    where m.group_id=f.id and m.account_id=actor and m.active) for update;
  if not found then raise exception 'group_unavailable'; end if;
  select id into me from mw_private.group_members where group_id=g.id and account_id=actor and active;
  if me is null then raise exception 'group_unavailable'; end if;
  if operation<>'get' and (payload->>'revision')::integer is distinct from g.revision then raise exception 'stale_group'; end if;
  if operation in ('invite','revoke','archive','restore','update','remove') and g.owner_id is distinct from actor then raise exception 'owner_only'; end if;
  if g.archived and operation not in ('get','restore','leave') then raise exception 'group_archived'; end if;
  if operation='invite' then
   token:=gen_random_uuid();
   update mw_private.finance_groups set invite_hash=sha256(convert_to(token::text,'UTF8')),expires=now()+interval '7 days' where id=g.id;
  elsif operation in ('archive','restore','revoke') then
   update mw_private.finance_groups set archived=(operation='archive'),invite_hash=null,expires=null where id=g.id;
  elsif operation='update' then
   update mw_private.finance_groups set title=label_text,starts=nullif(payload->>'starts','')::date,
     ends=nullif(payload->>'ends','')::date where id=g.id;
  elsif operation in ('leave','remove') then
   target:=case when operation='leave' then me else (payload->>'member')::uuid end;
   if not exists(select from mw_private.group_members m where m.group_id=g.id and m.id=target
     and m.active and m.account_id is distinct from g.owner_id) then raise exception 'invalid_member'; end if;
   if mw_private.group_balance(g.id,target)<>0 then raise exception 'unsettled_member'; end if;
   update mw_private.group_members set active=false where group_id=g.id and id=target;
   update mw_private.finance_groups set invite_hash=null,expires=null where id=g.id;
  elsif operation in ('expense','settle','delete') then
   if operation='delete' or (operation='expense' and payload->>'entry' is not null) then
    select * into old_entry from mw_private.group_entries where group_id=g.id and id=(payload->>'entry')::uuid;
    if not found or (old_entry.creator<>me and (g.owner_id is distinct from actor or old_entry.recipient is not null))
     or (operation='expense' and old_entry.recipient is not null) then raise exception 'not_editable'; end if;
    if exists(select from mw_private.group_members m where m.group_id=g.id and (not m.active or m.account_id is null)
      and (m.id in (old_entry.payer,old_entry.recipient) or old_entry.shares ? m.id::text)) then raise exception 'former_member'; end if;
    delete from mw_private.group_entries where id=old_entry.id;
   end if;
   if operation<>'delete' then
    if (select count(*) from mw_private.group_entries where group_id=g.id)>=5000 then raise exception 'entry_limit'; end if;
    payer_id:=(payload->>'payer')::uuid;
    entry_date:=(payload->>'date')::date;
    if entry_date>(now() at time zone 'Asia/Kolkata')::date or entry_date<date '1900-01-01' then raise exception 'invalid_date'; end if;
    if coalesce(payload->>'amount','')!~'^[1-9][0-9]{0,11}$' then raise exception 'invalid_amount'; end if;
    price:=(payload->>'amount')::bigint;
    if not exists(select from mw_private.group_members where group_id=g.id and id=payer_id and active and account_id is not null)
      then raise exception 'invalid_member'; end if;
    if operation='settle' then
     -- Only the recipient can confirm an actual payment, up to both outstanding balances.
     if payer_id=me or price>least(mw_private.group_balance(g.id,me),-mw_private.group_balance(g.id,payer_id))
       then raise exception 'invalid_payment'; end if;
     insert into mw_private.group_entries(group_id,creator,payer,recipient,amount,spent_on,label,shares)
      values(g.id,me,payer_id,me,price,entry_date,'Settlement','{}');
    else
     parts:=payload->'shares';
     if jsonb_typeof(parts) is distinct from 'object' or parts='{}' then raise exception 'invalid_split'; end if;
     if exists(select from jsonb_each(parts) s left join mw_private.group_members m
        on m.group_id=g.id and m.id::text=s.key and m.active and m.account_id is not null
        where m.id is null or jsonb_typeof(s.value)<>'number' or s.value::text!~'^[1-9][0-9]{0,11}$')
       then raise exception 'invalid_split'; end if;
     if (select sum(value::bigint) from jsonb_each_text(parts))<>price then raise exception 'invalid_split'; end if;
     insert into mw_private.group_entries(id,group_id,creator,payer,amount,spent_on,label,shares,created_at)
       values(coalesce(old_entry.id,gen_random_uuid()),g.id,coalesce(old_entry.creator,me),payer_id,price,
        entry_date,btrim(payload->>'label'),parts,coalesce(old_entry.created_at,now()));
    end if;
   end if;
  elsif operation is distinct from 'get' then raise exception 'invalid_request';
  end if;
 end if;
 if operation not in ('get','create') then
  update mw_private.finance_groups set revision=revision+1,updated_at=now() where id=g.id;
 end if;
 if operation='leave' then return jsonb_build_object('left',true); end if;
 select jsonb_build_object('id',f.id,'title',f.title,'kind',f.kind,'starts',f.starts,'ends',f.ends,
    'revision',f.revision,'archived',f.archived,'owner',f.owner_id=actor,'me',me,
    'token',token,'inviteOpen',case when f.owner_id=actor then coalesce(f.expires>now(),false) else false end,
    'members',(select jsonb_agg(jsonb_build_object('id',m.id,'name',m.nickname,
      'active',m.active and m.account_id is not null,'owner',m.account_id=f.owner_id) order by m.joined,m.id)
       from mw_private.group_members m where m.group_id=f.id),
    'entries',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'label',e.label,'payer',e.payer,
      'creator',e.creator,'recipient',e.recipient,'date',e.spent_on,'amount',e.amount,'shares',e.shares)
      order by e.spent_on desc,e.created_at desc) from mw_private.group_entries e where e.group_id=f.id),'[]'))
 into result from mw_private.finance_groups f where f.id=g.id;
 return result;
end $$;
revoke all on function public.finance_groups(text,jsonb) from public,anon;
grant execute on function public.finance_groups(text,jsonb) to authenticated;
create or replace function public.finance_schema_version() returns integer
 language sql immutable security invoker set search_path='' as $$ select 3 $$;
notify pgrst,'reload schema';
commit;
