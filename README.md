# Money Manager by MW

Money Manager by MW is a personal finance web app for recording transactions and reviewing spending over time. Each user signs in to a separate workspace, so one account is intended to access only its own financial records.

**Live site:** [money-manager-by-mw.pages.dev](https://money-manager-by-mw.pages.dev)

## Features

- Record income, expenses, and transfers.
- Review transaction history and monthly or yearly spending reports.
- Browse month by month: past periods use their month-end balance, empty months show no balance, and future months are marked as not started.
- Track budgets and savings goals.
- Get an adaptive daily spending allowance based on current balance, monthly savings reserve, and days remaining; overspending recalculates the allowance for future days.
- Select any day on the spending chart to see that day's total and expense details.
- Create an account with a full name, email address and password. Google sign-in is available when enabled in Supabase.
- Install the responsive app on Android or iOS as a Progressive Web App.
- Export or import a JSON workspace backup.
- Use a floating Add expense button and a translucent glass interface in deep green, pale sage, and muted teal.
- Use Light mode by default, with a desktop sidebar and mobile navigation drawer, plus Profile, Theme, and Data & Privacy sections in Settings. Account details appear under Data & Privacy.
- Apply request throttling through a Cloudflare Durable Object rate limiter.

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

The app has no frontend package-install or bundling step. Wrangler is used to preview and deploy the Pages site and Functions.

## Repository layout

```text
.
├── .github/workflows/deploy.yml  # Build and deploy workflow
├── functions/                    # Cloudflare Pages Function API
├── rate-limiter/                 # Durable Object Worker
├── schema.sql                    # Supabase database schema and RLS policies
├── scripts/
│   ├── audit.mjs                 # Static security checks
│   └── build-public.ps1          # Builds the public dist/ directory
├── site/                         # Frontend source files and PWA assets
├── tests/                        # API, transaction and authentication tests
└── wrangler.toml                 # Cloudflare Pages configuration
```

`PRIVATE-import.json` is a personal data file. Keep it private and out of source control. The public build copies only the explicit allowlist in `scripts/build-public.ps1` into `dist/`.

## Local development

### Prerequisites

- Git
- Node.js 22 or later
- PowerShell 7 (`pwsh`)
- A Supabase project for authenticated database features
- Wrangler access for Cloudflare previews

### Configure Supabase

1. Create a Supabase project.
2. In the Supabase SQL Editor, run the contents of [`schema.sql`](schema.sql).
3. Set the Supabase project URL and **publishable key** in `site/config.js`.
4. Copy `.dev.vars.example` to `.dev.vars` and set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for the local Pages Function.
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
./scripts/build-public.ps1
npx wrangler pages dev dist --do IP_RATE_LIMITER=IpRateLimiter@md-finance-ip-limiter
```

Open the local URL printed by Wrangler. Keep `.dev.vars` out of Git; it is ignored by `.gitignore`.

## Database and account isolation

The SQL schema stores a workspace per authenticated user. Row-level security policies use the authenticated user ID to scope database operations. The Pages Function validates the user's access token before forwarding database requests, and does not use a service-role key.

Before relying on production data, verify the setup in Supabase and the deployed app:

1. Create two test accounts and add different sample records to each.
2. Confirm each account can only read and change its own records.
3. Check email confirmation, password reset, and sign-out behavior.
4. Export a backup and confirm you can restore it to the intended account.

These checks should be repeated after material changes to authentication, SQL policies, or the API Function.

## Deploy to Cloudflare

The production Pages project is [`money-manager-by-mw.pages.dev`](https://money-manager-by-mw.pages.dev). Its production branch is `main`. GitHub Actions uses Wrangler to deploy the public build and Pages Functions from the repository root.

### GitHub Actions deployment

The workflow in [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs on pushes to `main`, `master`, or `production`, and can also be started manually from the GitHub **Actions** tab. It builds the public site, deploys the rate-limiter Worker, then deploys Pages and its Functions.

Add these repository secrets under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with the required Pages and Workers deployment permissions.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID for the target project.

Then push a change to one of the workflow branches and inspect the run in the **Actions** tab. A failed run will show which deployment step needs attention.

### Manual deployment

After authenticating Wrangler and building the public output, run:

```powershell
npx wrangler deploy --config rate-limiter/wrangler.jsonc
npx wrangler pages deploy dist --project-name money-manager-by-mw --branch main
```

Do not deploy `PRIVATE-import.json` or other personal exports. Review the generated `dist/` contents before a manual upload or deployment.

## Security notes

- Keep personal exports, `.dev.vars`, database credentials, and secret API keys out of Git.
- Supabase URL and publishable key are public client settings; database access must remain protected by Auth and RLS.
- The IP rate limiter applies to requests handled by the Pages application. Supabase Auth has separate service-level limits. Users sharing a public IP may share the same throttle behavior.
- The app is not an offline-first wallet; do not rely on it as the only copy of financial records. Download backups periodically and store them securely.
- Confirm current Cloudflare and Supabase configuration, quotas, and security settings in their dashboards; service limits can change.

## Project documentation

- [Website and security report](Money-Manager-by-MW-Website-Report.md)
- [Supabase and Resend email setup](site/SUPABASE-RESEND-SETUP.md)
- [Security policy](SECURITY.md)

## Useful commands

```powershell
# Check JavaScript syntax
node --check site/app.js

# Run static security checks
node scripts/audit.mjs

# Run the test suite
node --test tests/worker.test.mjs tests/transaction-time.test.mjs tests/auth.test.mjs

# Build the public site and list files in the output
./scripts/build-public.ps1
Get-ChildItem dist -File
```
