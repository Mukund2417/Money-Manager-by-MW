-- Apply once after Group Finance (version 3). Installing this function deletes no data.
begin;
set local lock_timeout = '5s';

create function public.finance_delete_group(target_group uuid, expected_revision integer, confirmation text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid := mw_private.member();
 current_revision integer;
begin
 if actor is null then raise exception 'sign_in_required'; end if;
 if confirmation is distinct from 'DELETE' then raise exception 'confirmation_required'; end if;

 -- Serialize with expense, membership and payment changes before checking the revision.
 select g.revision into current_revision
 from mw_private.finance_groups g
 where g.id=target_group and g.owner_id=actor
  and exists(select 1 from mw_private.group_members m
             where m.group_id=g.id and m.account_id=actor and m.active)
 for update;
 if not found then raise exception 'group_unavailable'; end if;
 if expected_revision is distinct from current_revision then raise exception 'stale_group'; end if;

 -- Only this group's memberships and shared ledger cascade. Personal copies are independent.
 delete from mw_private.finance_groups where id=target_group and owner_id=actor;
 if not found then raise exception 'group_unavailable'; end if;
 return target_group;
end $$;
revoke all on function public.finance_delete_group(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.finance_delete_group(uuid,integer,text) to authenticated;

create or replace function public.finance_schema_version() returns integer
 language sql immutable security invoker set search_path='' as $$ select 4 $$;
notify pgrst,'reload schema';
commit;
