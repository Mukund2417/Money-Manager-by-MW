-- Run as a transaction during a write pause. Keep all changes since migration.
begin;
set local lock_timeout='5s';
lock table public.finance_profiles in access exclusive mode;
create temporary table mw_current on commit drop as
 select user_id,mw_private.workspace(user_id) as data,revision,updated_at from public.finance_profiles;
drop view public.finance_workspaces;
alter table mw_private.finance_workspaces set schema public;
insert into public.finance_workspaces(user_id,data,revision,updated_at)
 select user_id,data,revision,updated_at from mw_current
 on conflict(user_id) do update set data=excluded.data,revision=excluded.revision;
do $$ begin
 if exists (select 1 from mw_current c full join public.finance_workspaces w using(user_id)
  where w.data is distinct from c.data or w.revision is distinct from c.revision)
 then raise exception 'Rollback data comparison failed'; end if;
end $$;
-- Keep MFA enforcement on the legacy table.
create policy require_verified_member on public.finance_workspaces as restrictive to authenticated
 using (user_id=(select mw_private.member())) with check (user_id=(select mw_private.member()));
grant select,insert,update,delete on public.finance_workspaces to authenticated;
revoke execute on function public.finance_apply(bigint,jsonb) from authenticated;
revoke select on public.finance_profiles,public.finance_transactions,public.finance_accounts,public.finance_budgets,
 public.finance_goals,public.finance_recurring_transactions,public.finance_notifications,public.finance_categories from authenticated;
drop function public.finance_schema_version();
notify pgrst,'reload schema';
commit;
