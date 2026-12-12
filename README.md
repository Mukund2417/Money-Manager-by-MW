# MD Finance — personal finance workspace

A responsive INR-first finance app with password accounts and private per-user cloud workspaces. The app fails closed: until Supabase is configured, it does not show or save financial data. It includes monthly and yearly spending reports, transaction history by selected month, a numeric amount keypad, a graphite palette with yellow, coral, purple, lime, and cyan accents, a floating four-item bottom dock (Home, Transactions, Add expense, Settings), and installation as a Progressive Web App (PWA) on Android and iOS. Home contains Overview, Reports, Budgets, and Goals sections. No Node/npm asset build is required.

## Files
- `site/`: public deployable website (HTML, CSS, vanilla JavaScript).
- `site/manifest.webmanifest` and app icons: install metadata and icons for Android and iOS home screens.
- `site/palette.css`: graphite surfaces with yellow, coral, purple, lime, and cyan accents, plus dock navigation and amount keypad styling.
- `site/SUPABASE-RESEND-SETUP.md`: steps to configure Resend as Supabase Auth's SMTP sender.
- `schema.sql`: PostgreSQL workspace schema and per-user row-level security policies.
- `PRIVATE-import.json`: private personal financial data. It is excluded from Git and is not part of the public site allowlist. Keep your own copies protected.
- `scripts/build-public.ps1`: creates `dist/` from an explicit list of public site files.
- `scripts/audit.mjs`: dependency-free static security checks.

## Accounts and local preview

Each person creates an account from the sign-in screen. Supabase Auth checks passwords; the app loads only the workspace associated with that verified account. The database RLS policies and Pages Function enforce ownership on cloud requests. Keep Supabase email/password sign-up enabled if you want more people to be able to create accounts. New users get their own empty workspace; they do not see your records.

The app no longer displays an unauthenticated local workspace. If Supabase isn't configured, it shows a setup lock screen. Previously saved localStorage data is not deleted, but it remains hidden while locked. If you have records that exist only in the browser, tell me before proceeding so we can plan a safe migration.

To preview after Supabase is configured, start the rate-limiter Worker and Pages in separate terminals:

```powershell
npx wrangler dev --config rate-limiter/wrangler.jsonc
# In a second terminal:
./scripts/build-public.ps1
npx wrangler pages dev dist --do IP_RATE_LIMITER=IpRateLimiter@md-finance-ip-limiter
```

Open Wrangler's local URL, create an account, verify the email if requested, and sign in. Then import a private JSON backup from **Settings → Import JSON backup** if needed.

## Free-tier cloud setup
1. Create a Supabase project at https://supabase.com/dashboard. The app only needs the project URL and publishable key; it must never receive the database password.
2. Open the project's SQL Editor, paste the full contents of `schema.sql`, and run. This creates a JSONB workspace per authenticated user. Row-level security restricts read/write operations to the account owner. The app uses optimistic revision checks to reduce accidental overwrite from another device.
3. Under project Connect/API settings, copy the Project URL and **publishable key** (or legacy anon key). In `site/config.js`, fill `supabaseUrl` and `supabaseKey`. Never use the secret/service_role key; it bypasses row-level security. The public site must never contain your private backup.
4. The production Pages project is `md-finance` at https://md-finance.pages.dev. Deploy from the repository root using Wrangler so Pages can compile `functions/`; dashboard Direct Upload does not support Functions. Do not upload the project root as a static directory or include the private import.
5. In Supabase Authentication, enable Email/password sign-in and keep user sign-ups enabled for multi-user access. In URL Configuration, add `http://127.0.0.1:8788/**` and `https://md-finance.pages.dev/**` to allowed redirects; set the Site URL to `https://md-finance.pages.dev`. Email confirmation/reset delivery depends on Supabase email configuration and quotas; custom SMTP may be necessary.
6. Open your site, create your account, verify your email, and sign in. Go to Settings → Import JSON backup, select `PRIVATE-import.json` and confirm. This writes your records to your own database row. The import replaces any current records. Keep the file private. Sign out on shared devices.
7. Verify that after signing out the ledger cannot be viewed; sign back in and check your records. Test using a second test account to confirm it cannot see the first account's workspace. Test password reset and persistence on two devices. Do not treat this as a security audit.

## Auth email delivery with Resend

Supabase's built-in Auth email sender is intended for development and currently limits the whole project to 2 emails per hour. Configure a provider such as Resend under Supabase **Authentication → SMTP Settings** to send confirmation and password-reset emails to users. The Resend API key belongs only in Supabase's SMTP password field; never put it in frontend files, GitHub, or this repository. A production sender generally needs a domain whose DNS you control and have verified with Resend. Follow [`site/SUPABASE-RESEND-SETUP.md`](site/SUPABASE-RESEND-SETUP.md); after configuring SMTP, tune **Authentication → Rate Limits** while accounting for Resend's own limits.

## Install on Android or iPhone

The production site is served over HTTPS and includes a PWA manifest and app icons. On Android, open `https://md-finance.pages.dev` in Chrome and choose **Install app** from the browser menu (or the install prompt if shown). On iPhone/iPad, open the site in Safari, tap **Share**, then **Add to Home Screen**. The PWA uses no service worker or offline data cache, so private finance records are not stored by an app-managed cache for offline use.

## Automatic deployment (CI/CD)

The GitHub Actions workflow at `.github/workflows/deploy.yml` builds the allowlisted public site, deploys the IP rate-limiter Worker, and deploys the Pages Function with Wrangler whenever you push to `main`, `master`, or `production`. You can also start it manually from the repository's **Actions** tab using **Deploy MD Finance to Cloudflare Pages → Run workflow**.

To activate it:
1. Keep the connected GitHub repository private, and check that `PRIVATE-import.json` and `.dev.vars` are not tracked; `.gitignore` excludes both.
2. In Cloudflare, create an API token with **Account → Cloudflare Pages → Edit** and **Workers Scripts → Edit** permissions, and copy your Cloudflare Account ID. The first Worker deployment also requires permission to create a Worker.
3. In GitHub, open the repository's **Settings → Secrets and variables → Actions** and add repository secrets named `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` with those values.
4. Push changes to one of the workflow branches. Open the GitHub **Actions** tab to watch the build and deployment. A successful run updates the `md-finance` Pages project.

The `md-finance` project uses Direct Upload, so this workflow deploys through Wrangler; it does not use Cloudflare's Git integration. The Supabase URL and publishable key in `site/config.js` are public client settings. Keep private keys, `.dev.vars`, and personal financial exports out of GitHub.

Official references:
- https://supabase.com/pricing
- https://supabase.com/docs/guides/auth
- https://supabase.com/docs/guides/getting-started/api-keys
- https://supabase.com/docs/guides/security/production-checklist
- https://developers.cloudflare.com/pages/get-started/direct-upload/
- https://developers.cloudflare.com/pages/platform/limits/

Free tiers have quotas and may change; Supabase may pause inactive free projects. No paid domain is required.

## Financial rules
- Planned income and expenses do not affect balances. Record actual income, expenses, and transfers separately. Budgets may overlap; goal allocations are tracking entries, not real cash movements.
- Available balance is the sum of opening balances and all recorded income, expenses and internal transfers; the month selector filters reports, not current balance. CSV exports all transactions. JSON export/import includes the entire workspace.
- Use **Spending reports** for selected-month totals and transaction history, or switch to **Yearly** for income, expenses, cash flow, a month-by-month chart, and monthly transaction links. The arrows beside the month picker move between months, including previous years.
- Cash transfers do not count as income/expense. Negative recorded balances can indicate missing transactions. Cloud writes are saved only after database acknowledgement; on concurrent edits reload before retrying.

## Security and deployment status

The app requires Supabase Auth and sends workspace operations to a same-origin Cloudflare Pages Function. The Function checks the access token against Supabase Auth, derives the user ID from that verified response, and forwards the user's JWT to PostgREST so database RLS remains in force. It never uses a service-role/secret key. Supabase access tokens are still managed by the browser SDK. A Cloudflare Durable Object rate limiter tracks requests per hashed client IP across the Pages site and blocks an IP for 30 minutes after more than 30 requests in a rolling 10-second window. People sharing one public IP can be blocked together. Pages Functions run for static assets too so the site can return a block response across the site; those invocations count toward the Cloudflare Workers Free daily quota. Supabase Auth is a separate service origin and applies its own rate limits; this Pages IP block does not intercept direct requests to Supabase Auth.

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

The build script copies only `index.html`, `404.html`, `style.css`, `app.js`, `config.js`, `_headers`, and `_routes.json` from `site/`. Pages Functions source stays in the repository's root `functions/` directory and is compiled server-side by Wrangler. Deploy the Durable Object Worker first with `npx wrangler deploy --config rate-limiter/wrangler.jsonc`, then deploy Pages from the repository root with `npx wrangler pages deploy dist --project-name md-finance --branch production`. The downloaded `wrangler.toml` contains the Pages project config and the Durable Object binding. Configure the Pages runtime variables `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`, plus the matching public values in `site/config.js`. These are project URL/public key values, not private database credentials. For local Pages development, copy `.dev.vars.example` to `.dev.vars` and insert the same values; `.dev.vars` is ignored by Git. Configure Supabase Auth redirect URLs for `https://md-finance.pages.dev/**`. If using a custom Supabase domain, update `connect-src` in `site/_headers` before building.

The Content Security Policy permits inline style attributes because the existing charts and progress bars set styles dynamically. Scripts are restricted to same-origin and jsDelivr for the Supabase client; the external client is currently loaded from a floating major-version URL and should be pinned or self-hosted before a high-assurance release.

### Recovery

Download a JSON backup from Settings before significant edits. For an application rollback, redeploy the last reviewed `dist/` artifact. Database restores must use a separate recovery procedure in Supabase and must never overwrite live data without an explicit recovery decision. Rotate any credential that is found committed or exposed; deleting it from a current file does not revoke it.

### Current verification limits

Static checks can identify common mistakes, but do not establish that authentication, RLS, backups, deployment headers, HTTPS, or cross-account isolation work on a live service. The existing `finflow` project at `finflow-2hx.pages.dev` remains available. The new `md-finance` project is deployed at `https://md-finance.pages.dev`; live security verification remains pending. The GitHub remote is configured. The release status is **BLOCKED pending live application and security verification**.
