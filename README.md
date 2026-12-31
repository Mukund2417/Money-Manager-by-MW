# Money Manager by MW

Money Manager by MW combines a private personal ledger with shared group and trip expenses. Sign in once, then use **Personal** or **Groups & trips**. Each workspace keeps its own records.

**Live site:** [money-manager-by-mw.pages.dev](https://money-manager-by-mw.pages.dev)

## Features

- Create trips with optional dates or ongoing groups. Invite a member by private link or QR code. The app remembers the last workspace on this device for each account.
- Split expenses equally or enter exact INR amounts for selected members. Review net balances and suggested payments, confirm full or partial receipts and export a group PDF.
- Choose **Copy my share** on a shared expense to add only your own share to Personal. Reviewing the copy updates the same personal entry. Later group changes and settlements never update a personal ledger automatically.
- Record expenses, income and transfers. Backdate missed expenses or use **Save & add another** to enter a batch.
- Search History by month, across all dates or within an inclusive range. Sort by date, amount or category. CSV includes every matching record, even across multiple pages.
- Swipe right to edit or left to review a deletion. The pencil and bin buttons offer the same actions. Matching dates, amounts, descriptions, accounts and types trigger a duplicate warning.
- Review a month’s category breakdown and a full year of activity. Past months show their closing balance when available. Future months and months without transactions have separate empty states.
- Customize the Home cards on each device. Track category shares, estimated closing balance and spending against the same period last month. Budget warnings start at 75%, 90% and 100%.
- Use the eye button to hide amounts across the app. A download still contains real values. Editing requires showing amounts again.
- Keep first-use and profile drafts when switching views in the current tab. Signing out or closing the tab clears the draft.
- Review conflicting edits when two devices save the same record. The app retries unrelated changes against the latest workspace revision.
- Check today’s remaining allowance and see what each remaining day can support. Select a bar in the daily chart to inspect its expenses.
- Confirm personal deletions and undo the most recent personal deletion while the ten-second prompt is visible.
- Create an account with a full name, email address and password. Google sign-in is available when enabled in Supabase.
- Install the responsive app on Android or iOS as a Progressive Web App.
- Schedule bills and income in Planner. Choose in-app reminders or automatic ledger entries, review skipped dates and add custom expense categories. No payments are initiated.
- Find expenses by note, explore the monthly spending calendar, estimate savings dates and print or download monthly and yearly reports. PDFs are generated on your device using a self-hosted copy of pdfmake loaded on demand.
- Enable encrypted offline expense entry on a trusted device. Unlock pending entries after connecting to sync them to the same account.
- Set up authenticator-based two-step verification, review devices and sign out other sessions.
- Import or export a JSON workspace backup and review up to seven earlier server versions.
- Use the desktop sidebar or the mobile bottom bar. On phones, **Insights** includes reports, budgets, goals and Planner. **Profile** includes theme and data settings.
- Apply request throttling through a Cloudflare Durable Object rate limiter.

### Dates and estimates

Transaction dates and timestamps use India Standard Time (Asia/Kolkata), matching the server. For past months, the editor suggests the last day of the selected month. Choose the actual date before saving. A backdated transaction appears in the matching month.

The month-end estimate uses the recorded balance and the average daily expenses since the later of the opening date or the start of the month. It assumes that spending continues at that rate and no other income arrives.

### How the daily allowance works

The app uses the current bank and cash balances, subtracts the monthly savings reserve, and adds back today’s recorded spending to calculate the starting allowance. It divides that amount across the days left in the month, including today, and applies the optional daily cap. The forecast sets aside today’s unspent allowance before dividing the remaining funds across future days. Overspending therefore lowers the forecast. The calculation rounds down to whole paise.

Income and fixed expense plans are estimates. Record a transaction when money actually moves. Expenses before the opening date appear in spending reports and leave the opening balance unchanged.

## Technology

| Area | Technology |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript |
| Authentication | Supabase Auth |
| Database | Supabase PostgreSQL with row-level security |
| Server-side API | Cloudflare Pages Functions |
| Rate limiting | Cloudflare Workers and Durable Objects |
| Hosting | Cloudflare Pages |
| CI/CD | GitHub Actions and Wrangler |
| Local build | PowerShell allowlist script |

The frontend runs without bundling. The test suite uses PGlite for local PostgreSQL migration and account-isolation tests. Wrangler is used to preview and deploy the Pages site and Functions.

## Repository layout

```text
.
├── .github/workflows/       # GitHub Actions verification and deployment
├── docs/                    # Website report and email setup guide
├── functions/               # Cloudflare Pages Functions
│   ├── _middleware.js       # Request rate limiting
│   └── api/workspace.js     # Authenticated workspace API
├── rate-limiter/            # Cloudflare Worker and Durable Object
├── scripts/                 # Public build, security audit and icon generator
├── site/                    # Website source
│   ├── index.html           # App entry point
│   ├── guide.html           # Help, privacy and terms
│   ├── offline.html         # Standalone expense entry
│   ├── sw.js                # Static offline form and asset cache
│   ├── 404.html             # Missing page
│   ├── css/                 # Palette, shared styles, dashboard and ledger
│   ├── js/                  # App, public configuration, dashboard and ledger
│   ├── icons/               # Browser and home screen icons
│   ├── manifest.webmanifest # Installed app settings
│   ├── _headers             # Cloudflare response headers
│   └── _routes.json         # Cloudflare routing rules
├── supabase/                # Base schema, records migration and rollback
├── tests/                   # API, account and transaction tests
├── SECURITY.md              # Security notes
└── wrangler.toml            # Cloudflare Pages configuration
```

Edit the website in [`site/`](site/). Run `npm ci --ignore-scripts` on first setup and after dependency changes. Run `./scripts/build-public.ps1` to rebuild `dist/`. The build preserves the folder layout and copies only files listed in [the build script](scripts/build-public.ps1). Add any new public asset there as well.

Keep `PRIVATE-import.json` and `.dev.vars` private at the project root. Git ignores these local files and the generated `dist/` directory.

## Local development

### Prerequisites

- Git
- Node.js 22 or later
- PowerShell 7 (`pwsh`)
- A Supabase project for authenticated database features
- Wrangler access for Cloudflare previews

### Configure Supabase

1. Create a Supabase project.
2. Follow the [rollout guide](docs/database-upgrade.md). New projects need the [base schema](supabase/schema.sql), [finance records migration](supabase/migrations/20261226000100_finance_records.sql), [Group Finance migration](supabase/migrations/20261231000100_group_finance.sql) and [group deletion migration](supabase/migrations/20261231000200_delete_group.sql) in order. Projects on version 3 only need the last migration.
3. Set the Supabase project URL and **publishable key** in `site/js/config.js`.
4. Create `.dev.vars` in the project root if missing and set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for the local Pages Function.
5. In Supabase Authentication URL Configuration, set the Site URL to `https://money-manager-by-mw.pages.dev` and allow `https://money-manager-by-mw.pages.dev/**`. Keep the old URL allowed while migrating existing email links.

Use only a browser-safe publishable key in frontend configuration. Never put a database password, Supabase secret key, or service-role key in `site/`, GitHub, or a public build. The service-role key bypasses row-level security.

Email sign-up stores the name in Supabase Auth as `full_name`. A new workspace uses this name or the name from Google. Existing profiles keep their saved names. When an email or password is incorrect, the app offers **Try again** and **Create account**. [Supabase returns the same error for both cases](https://supabase.com/docs/reference/javascript/auth-signinwithpassword) to keep account membership private.

### Enable Google sign-in

1. In [Google Cloud](https://console.cloud.google.com/auth/clients/create), select the project for the app and configure the consent screen if prompted. Create an OAuth client of type **Web application** named **Money Manager by MW**.
2. Set **Authorized JavaScript origins** to `https://money-manager-by-mw.pages.dev`.
3. Under **Authorized redirect URIs**, enter the callback URL from [Supabase's Google provider settings](https://supabase.com/dashboard/project/nffhglqxumlzrfspvjng/auth/providers?provider=Google). This project uses `https://nffhglqxumlzrfspvjng.supabase.co/auth/v1/callback`. For another project, use its own callback URL.
4. Enable Google in Supabase, enter the Google client ID and client secret there, and save. Keep the secret out of the frontend, source control and logs.
5. Reload the app while signed out. Both account screens should show **Continue with Google**. Test the return to the app, the name in the sidebar and sign-out. If the provider is disabled or its settings cannot be loaded, email sign-in remains available.

See the [Supabase Google sign-in guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) for consent screen and scope details.

### Run a local preview

Start the rate-limiter Worker in one terminal:

```powershell
npx wrangler dev --config rate-limiter/wrangler.jsonc
```

Build and run Pages in a second terminal:

```powershell
npm ci --ignore-scripts
./scripts/build-public.ps1
npx wrangler pages dev dist --do IP_RATE_LIMITER=IpRateLimiter@md-finance-ip-limiter
```

Open the local URL printed by Wrangler. Keep `.dev.vars` out of Git; it is ignored by `.gitignore`.

## Database and account isolation

The personal database stores separate profiles, accounts, transactions, budgets, savings goals, categories, schedules and reminder history. A compatibility view assembles the workspace for reads. Ordinary changes update only affected records, with revision checks to detect concurrent edits. Row-level security policies use the authenticated user ID to scope database operations. The Pages Function validates the user's access token before forwarding database requests, and does not use a service-role key.

The group workspace calls the authenticated Supabase function `finance_groups`. The function checks membership and two-step authentication before returning group data. Its private tables hold only shared data and membership mappings. It returns group-specific member IDs and display names. Personal backups and resets exclude groups.

The owner can issue one single-use invitation at a time. It expires after seven days. A new link replaces the previous one. A group supports 50 active members and 5,000 entries. Members can edit their expenses, and owners can manage any expense. Only recipients can record or undo receipts. Group members must settle before leaving or being removed. Records involving former members stay visible to the group and are protected from changes. Archiving keeps the group history and pauses new activity. The owner can permanently delete an active or archived group from **Members → Delete group** by typing **DELETE**. This removes its shared records and invitations for everyone. Personal copies remain.

Verify the setup in Supabase and the deployed app before relying on production data.

1. Create two test accounts and add different sample records to each.
2. Confirm each account can only read and change its own personal records. Invite the second user to a trip, split an expense and confirm that other groups and personal transactions stay private.
3. Check email confirmation, password reset, and sign-out behavior.
4. Export a backup and confirm you can restore it to the intended account.

These checks should be repeated after material changes to authentication, SQL policies, or the API Function.

## Deploy to Cloudflare

The production Pages project is [`money-manager-by-mw.pages.dev`](https://money-manager-by-mw.pages.dev). Its production branch is `main`. GitHub Actions uses Wrangler to deploy the public build and Pages Functions from the repository root.

### GitHub Actions deployment

The workflow in [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs on pushes to `main`, `master`, or `production`, and can also be started manually from the GitHub **Actions** tab. It calls [the verification workflow](.github/workflows/verify.yml) to check syntax, run tests, build the public files and run the static audit. The deployment job checks the live Supabase schema version before publishing the rate limiter, Pages and Functions. A missing migration stops deployment. Other branches run verification only. The last step compares the live HTML, JavaScript and CSS with the local build and checks that an unauthenticated workspace request returns HTTP 401.

Add these repository secrets under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with the required Pages and Workers deployment permissions.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID for the target project.

Then push a change to one of the workflow branches and inspect the run in the **Actions** tab. A failed run will show which deployment step needs attention.

### Manual deployment

After authenticating Wrangler and building the public output, run:

```powershell
node scripts/check-database.mjs
if ($LASTEXITCODE -ne 0) { throw "Verify the database migration before publishing." }
npx wrangler deploy --config rate-limiter/wrangler.jsonc
npx wrangler pages deploy dist --project-name money-manager-by-mw --branch main
```

Do not deploy `PRIVATE-import.json` or other personal exports. Review the generated `dist/` contents before a manual upload or deployment.

## Security notes

- Keep personal exports, `.dev.vars`, database credentials, and secret API keys out of Git.
- Supabase URL and publishable key are public client settings; database access must remain protected by Auth and RLS.
- The app limits page requests to 60 per IP per rolling minute and workspace API calls to 120 per verified account per rolling minute. Before verification, the API also has a shared ceiling of 600 calls per IP per minute. Supabase Auth uses its own limits.
- Cloudflare serves scripts, styles, icons, the web manifest and the service worker outside these counters. A 429 response gives a retry time. Ten excess requests from the same IP in a rolling minute trigger a 30-minute network block. Blocked requests do not extend the expiry. People sharing an IP share the network protection.
- Offline entry stores only encrypted pending expenses and a static form. It requires a separate passphrase and a secure browser. Synced history requires a connection. Keep independent backups in secure storage.
- Confirm current Cloudflare and Supabase configuration, quotas, and security settings in their dashboards; service limits can change.

## Project documentation

- [Website and security report](docs/website-report.md)
- [Supabase and Resend email setup](docs/supabase-resend-setup.md)
- [Security policy](SECURITY.md)

## Useful commands

```powershell
# Check JavaScript syntax
node --check site/js/app.js
node --check site/js/ledger.js
node --check site/js/dashboard.js

# Run the test suite
npm ci --ignore-scripts
node --test "tests/*.test.mjs"

# Build and check the public output
./scripts/build-public.ps1
node scripts/audit.mjs
Get-ChildItem dist -File -Recurse
```
