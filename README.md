# Finflow — personal finance workspace

A responsive INR-first finance app with password accounts and private per-user cloud workspaces. The app fails closed: until Supabase is configured, it does not show or save financial data. No Node/npm asset build is required.

## Files
- `site/`: public deployable website (HTML, CSS, vanilla JavaScript).
- `schema.sql`: PostgreSQL workspace schema and per-user row-level security policies.
- `PRIVATE-import.json`: private personal financial data. It is excluded from Git and is not part of the public site allowlist. Keep your own copies protected.
- `scripts/build-public.ps1`: creates `dist/` from an explicit list of public site files.
- `scripts/audit.mjs`: dependency-free static security checks.

## Accounts and local preview

Each person creates an account from the sign-in screen. Supabase Auth checks passwords; the app loads only the workspace associated with that verified account. The database RLS policies and Pages Function enforce ownership on cloud requests. Keep Supabase email/password sign-up enabled if you want more people to be able to create accounts. New users get their own empty workspace; they do not see your records.

The app no longer displays an unauthenticated local workspace. If Supabase isn't configured, it shows a setup lock screen. Previously saved localStorage data is not deleted, but it remains hidden while locked. If you have records that exist only in the browser, tell me before proceeding so we can plan a safe migration.

To preview after Supabase is configured, build and run the Pages project (which also runs the Function):

```powershell
./scripts/build-public.ps1
npx wrangler pages dev dist
```

Open Wrangler's local URL, create an account, verify the email if requested, and sign in. Then import a private JSON backup from **Settings → Import JSON backup** if needed.

## Free-tier cloud setup
1. Create a Supabase project at https://supabase.com/dashboard. The app only needs the project URL and publishable key; it must never receive the database password.
2. Open the project's SQL Editor, paste the full contents of `schema.sql`, and run. This creates a JSONB workspace per authenticated user. Row-level security restricts read/write operations to the account owner. The app uses optimistic revision checks to reduce accidental overwrite from another device.
3. Under project Connect/API settings, copy the Project URL and **publishable key** (or legacy anon key). In `site/config.js`, fill `supabaseUrl` and `supabaseKey`. Never use the secret/service_role key; it bypasses row-level security. The public site must never contain your private backup.
4. Create a Cloudflare Pages project. Deploy from the repository root using Wrangler so Pages can compile `functions/`; dashboard Direct Upload does not support Functions. The command and required runtime variables are below. Do not upload the project root as a static directory or include the private import.
5. In Supabase Authentication, enable Email/password sign-in and keep user sign-ups enabled for multi-user access. In URL Configuration, add `http://127.0.0.1:8788/**` and your final deployed HTTPS URL to allowed redirects; set the production Site URL when you have that URL. Email confirmation/reset delivery depends on Supabase email configuration and quotas; custom SMTP may be necessary.
6. Open your site, create your account, verify your email, and sign in. Go to Settings → Import JSON backup, select `PRIVATE-import.json` and confirm. This writes your records to your own database row. The import replaces any current records. Keep the file private. Sign out on shared devices.
7. Verify that after signing out the ledger cannot be viewed; sign back in and check your records. Test using a second test account to confirm it cannot see the first account's workspace. Test password reset and persistence on two devices. Do not treat this as a security audit.

## Automatic deployment (CI/CD)

The GitHub Actions workflow at `.github/workflows/deploy.yml` builds the allowlisted public site and deploys the Pages Function with Wrangler whenever you push to `main`, `master`, or `production`. You can also start it manually from the repository's **Actions** tab using **Deploy Finflow to Cloudflare Pages → Run workflow**.

To activate it:
1. Put this project in a GitHub repository. Keep the repository private, and check that `PRIVATE-import.json` and `.dev.vars` are not tracked; `.gitignore` excludes both.
2. In Cloudflare, create an API token with **Account → Cloudflare Pages → Edit** permission, and copy your Cloudflare Account ID.
3. In GitHub, open the repository's **Settings → Secrets and variables → Actions** and add repository secrets named `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` with those values.
4. Push changes to one of the workflow branches. Open the GitHub **Actions** tab to watch the build and deployment. A successful run updates the existing `finflow` Pages project.

The project itself was created for Direct Upload, so this workflow deploys through Wrangler; it does not use Cloudflare's Git integration. The Supabase URL and publishable key in `site/config.js` are public client settings. Keep private keys, `.dev.vars`, and personal financial exports out of GitHub.

Official references:
- https://supabase.com/pricing
- https://supabase.com/docs/guides/auth
- https://supabase.com/docs/guides/getting-started/api-keys
- https://supabase.com/docs/guides/security/production-checklist
- https://developers.cloudflare.com/pages/get-started/direct-upload/
- https://developers.cloudflare.com/pages/platform/limits/

Free tiers have quotas and may change; Supabase may pause inactive free projects. No paid domain is required. No live account has been created or deployed by the author.

## Financial rules
- Planned income and expenses do not affect balances. Record actual income, expenses, and transfers separately. Budgets may overlap; goal allocations are tracking entries, not real cash movements.
- Available balance is the sum of opening balances and all recorded income, expenses and internal transfers; the month selector filters reports, not current balance. CSV exports all transactions. JSON export/import includes the entire workspace.
- Cash transfers do not count as income/expense. Negative recorded balances can indicate missing transactions. Cloud writes are saved only after database acknowledgement; on concurrent edits reload before retrying.

## Security and deployment status

The app requires Supabase Auth and sends workspace operations to a same-origin Cloudflare Pages Function. The Function checks the access token against Supabase Auth, derives the user ID from that verified response, and forwards the user's JWT to PostgREST so database RLS remains in force. It never uses a service-role/secret key. Supabase access tokens are still managed by the browser SDK. Cloudflare rate limiting still needs to be configured and verified on the deployed project.

The SQL policies are designed to isolate each workspace by `auth.uid()`, but they have not been executed against a live Supabase project or tested using two non-privileged accounts. The Function has local mocked tests only. Do not consider the application production-ready until live RLS verification, account configuration, recovery testing, Cloudflare rate-limit configuration, and staging security checks are complete.

### Local checks and public build

```powershell
node --check site/app.js
node --check tests/worker.test.mjs
node scripts/audit.mjs
node --test tests/worker.test.mjs
./scripts/build-public.ps1
Get-ChildItem dist -File
npx wrangler pages dev dist
```

The build script copies only `index.html`, `style.css`, `app.js`, `config.js`, `_headers`, and `_routes.json` from `site/`. Pages Functions source stays in the repository's root `functions/` directory and is compiled server-side by Wrangler. Review `dist/` before publishing. Cloudflare's dashboard Direct Upload does not support Functions; deploy through Wrangler after approval, from the repository root: `npx wrangler pages deploy dist --project-name <your-pages-project>`. Configure the Pages runtime variables `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`, plus the matching public values in `site/config.js`. These are project URL/public key values, not private database credentials. For local Pages development, copy `.dev.vars.example` to `.dev.vars` and insert the same values; `.dev.vars` is ignored by Git. Configure Supabase Auth redirect URLs for the final HTTPS origin. If using a custom Supabase domain, update `connect-src` in `site/_headers` before building.

The Content Security Policy permits inline style attributes because the existing charts and progress bars set styles dynamically. Scripts are restricted to same-origin and jsDelivr for the Supabase client; the external client is currently loaded from a floating major-version URL and should be pinned or self-hosted before a high-assurance release.

### Recovery

Download a JSON backup from Settings before significant edits. For an application rollback, redeploy the last reviewed `dist/` artifact. Database restores must use a separate recovery procedure in Supabase and must never overwrite live data without an explicit recovery decision. Rotate any credential that is found committed or exposed; deleting it from a current file does not revoke it.

### Current verification limits

Static checks can identify common mistakes, but do not establish that authentication, RLS, backups, deployment headers, HTTPS, or cross-account isolation work on a live service. No Supabase project, Cloudflare account, Git remote, or production deployment is configured in this workspace. The release status is **BLOCKED pending infrastructure and security verification**.
