-- Run in Supabase SQL Editor before deploying. One private workspace per authenticated user.
create table if not exists public.finance_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and data @> '{"version":1}'::jsonb),
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);
alter table public.finance_workspaces enable row level security;
revoke all on public.finance_workspaces from anon, public;
grant select, insert, update, delete on public.finance_workspaces to authenticated;
drop policy if exists "read own workspace" on public.finance_workspaces;
create policy "read own workspace" on public.finance_workspaces for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "insert own workspace" on public.finance_workspaces;
create policy "insert own workspace" on public.finance_workspaces for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "update own workspace" on public.finance_workspaces;
create policy "update own workspace" on public.finance_workspaces for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "delete own workspace" on public.finance_workspaces;
create policy "delete own workspace" on public.finance_workspaces for delete to authenticated using ((select auth.uid()) = user_id);
create or replace function public.finflow_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;
revoke all on function public.finflow_touch() from public, anon, authenticated;
drop trigger if exists finflow_touch on public.finance_workspaces;
create trigger finflow_touch before update on public.finance_workspaces for each row execute function public.finflow_touch();
