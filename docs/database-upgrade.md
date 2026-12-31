# Database rollout

## Adding owner-only group deletion to version 3

Check the database with `select public.finance_schema_version();`. If it returns 3, apply [the group deletion migration](../supabase/migrations/20261231000200_delete_group.sql) once in Supabase SQL Editor. It installs a new owner-only function without deleting any data. If the version is already 4, skip this migration.

Run `node scripts/check-database.mjs` to confirm version 4 through the project API before publishing. Test deletion only with disposable sample groups. Check that cancellation leaves a group intact, owners can delete archived groups, and personal copies survive. The previous client remains compatible if a deployment needs to be rolled back.

## Adding Group Finance to version 2

Check the project in Supabase SQL Editor with `select public.finance_schema_version();`. If this returns 2, use the steps here. If it returns 3 or 4, use the instructions above. For an empty database or the original workspace table, complete the personal records upgrade below first.

1. Confirm a current backup is available. Run [the entire Group Finance migration](../supabase/migrations/20261231000100_group_finance.sql) once in SQL Editor. It creates three private tables, a balance helper and the authenticated group function. It does not modify personal records.
2. Verify that `select public.finance_schema_version();` returns 3. Complete the version 4 migration above before the deployment check.
3. On a preview, use two accounts to test invitation review, a split expense, a partial payment, and **Copy my share**. Confirm an unrelated account cannot see the trip, and test that the invite cannot be reused.
4. Publish the client only after the checks pass. To roll back the UI, restore the previous Pages deployment and leave the new tables in place. Personal backups exclude group entries. Keep database backups for shared records.

## Personal records upgrade to version 2

### Original workspace migration

The starting point is the original `public.finance_workspaces` table from [schema.sql](../supabase/schema.sql). Run that file only when initializing an empty database. Keep the previous Pages deployment available. Never publish the new client before the migration passes verification.

1. Confirm you have the right project in the Supabase dashboard. Verify an independent database backup is available before starting. Use a quiet period for writes.
2. Run the following read-only checks in SQL Editor. Expect a table (`relkind = r`), RLS enabled, and the four columns `user_id`, `data`, `revision` and `updated_at`. If the table is already a view, check the version before doing anything else.

```sql
select relkind, relrowsecurity from pg_class where oid='public.finance_workspaces'::regclass;
select column_name, data_type from information_schema.columns
where table_schema='public' and table_name='finance_workspaces';
select count(*) as workspaces, coalesce(sum(jsonb_array_length(data->'transactions')),0) as transactions
from public.finance_workspaces;
```

3. Run [the complete migration](../supabase/migrations/20261226000100_finance_records.sql) once, from `begin` through `commit`. If it fails, roll back the open transaction and inspect the reported error. The migration preserves the original table under `mw_private` and compares every reconstructed workspace before committing. The only additions to legacy exports are empty lists for the new planning features.
4. Check version 2, eight RLS-enabled tables and zero mismatches immediately after migration. Review totals against the preflight counts. If writes resumed during the comparison, investigate revisions before proceeding.

```sql
select public.finance_schema_version();
select count(*) as protected_tables from pg_class
where relnamespace='public'::regnamespace and relrowsecurity
and relname in ('finance_profiles','finance_accounts','finance_transactions',
 'finance_budgets','finance_goals','finance_categories','finance_recurring_transactions','finance_notifications');
select count(*) as transactions from public.finance_transactions;
select count(*) as mismatches
from mw_private.finance_workspaces old full join public.finance_workspaces current_view using (user_id)
where old.revision is distinct from current_view.revision
or ('{"recurring":[],"notifications":[],"categories":[]}'::jsonb || old.data)
   is distinct from current_view.data;
```

5. Continue with the Group Finance migration above before the deployment check. Verify authenticated access with separate test accounts and confirm optional [authenticator enrollment and verification](https://supabase.com/docs/guides/auth/auth-mfa/totp) are enabled before offering the feature.
6. Publish the verified commit on `main`. Check the deployment job, the homepage and an anonymous `/api/workspace` request (expected HTTP 401). Use sample records to test creating and editing, concurrent saves, two-step sign-in, device sign-out, backup restore and offline synchronization.

## Personal storage and recovery

- The workspace view supports older clients. New record saves call `finance_apply` with the expected revision. Changes to a profile and full imports replace the workspace atomically.
- The first changed-record save after 24 hours without a snapshot takes a copy of the previous revision. Every full replacement also saves a copy. Up to seven revisions per user are retained. No background job runs when there are no saves.
- The original table is a separate restricted migration copy. Keep `mw_private` outside Supabase exposed schemas. Review retention and remove the migration copy only after verifying a separate recovery path. Deleting it disables the supplied rollback.
- Optional offline entry uses a separate passphrase and browser Web Crypto. Its pending records are outside database backups until they sync. A lost passphrase cannot be reset to recover these records.
- Local verification uses synthetic accounts in PostgreSQL via PGlite. It cannot verify a hosted project's grants, live authentication provider or PostgREST configuration.

## Rollback

Pause writes. Roll back the Pages client to the previous compatible build first. It can read the new compatibility view. Keep the migrated database when possible, especially if users have enabled two-step verification. Older clients cannot prompt for a code.

For a database rollback, run [the complete rollback](../supabase/rollback/finance_records.sql) as the migration owner. It copies the latest records into the original table, verifies them and preserves the MFA restriction. Recheck counts, revision numbers and account isolation before resuming writes. The version check will block a new release. The protected normalized tables remain for recovery, so do not rerun the initial migration without a reviewed forward migration.
