# Money Manager by MW — Website Report

**Report date:** 17 December 2026
**Production site:** <https://money-manager-by-mw.pages.dev>

## What the website does

Money Manager by MW is a responsive, INR-first personal finance workspace. People can create accounts, sign in, and keep their own transactions, budgets, goals, and profile data in a cloud workspace. Each user gets a separate workspace. The site also includes monthly and yearly spending reports, an adaptive daily allowance that recalculates from current balance after a monthly savings reserve, selectable daily chart bars that reveal each day's expense total and transaction details, previous-month transaction navigation, a directly editable expense amount, a floating Add expense button, a desktop sidebar and mobile navigation drawer, with Overview/Reports/Budgets/Goals under Home, a translucent glass theme in deep green, pale sage, and muted teal, JSON backup import/export, account screens, and a password visibility control.

## Development stack

| Layer | Technology |
| --- | --- |
| Frontend | Static HTML, CSS, and vanilla JavaScript in `site/`; no React or application build step |
| UI theme | Translucent deep-green glass surfaces with pale sage and muted teal accents in `site/css/palette.css`; desktop sidebar, mobile navigation drawer, and a floating Add expense button |
| Mobile install | Progressive Web App manifest and Android/iOS icons; installs from Android Chrome or the iOS/iPadOS Share menu |
| Authentication | Supabase Auth (email/password) |
| Database | Supabase PostgreSQL; `public.finance_workspaces` stores one versioned JSONB workspace per user |
| Database access | Cloudflare Pages Function at `/api/workspace`; checks the Supabase access token and sends the user's JWT to PostgREST |
| Hosting | Cloudflare Pages at `money-manager-by-mw.pages.dev` |
| Abuse protection | 60 page requests per IP and 120 workspace calls per account per minute, plus 600 API calls per IP per minute before authentication. Ten excess requests from an IP in a minute trigger a 30-minute block. Static assets are excluded. |
| CI/CD | GitHub Actions has a deployment workflow; Cloudflare deployment needs the GitHub Actions secrets and API token scopes configured correctly |
| Libraries | Supabase browser client loaded from jsDelivr; currently configured through a floating major-version URL |

Source files: `site/`, `functions/api/workspace.js`, `supabase/schema.sql`, `rate-limiter/`, and `.github/workflows/`.

## Data privacy and security

- PostgreSQL row-level security policies in `supabase/schema.sql` restrict authenticated users to the row whose `user_id` matches `auth.uid()`.
- The Pages Function validates the caller's token with Supabase Auth and uses that caller token for database requests. It is not designed to expose a service-role key.
- Workspace API replies are marked private and no-store. The API validates workspace shape and has a 10 MB request body ceiling.
- The mobile PWA has no service worker or offline cache, so it does not intentionally cache private workspace/API data for offline use.
- Cloudflare's IP limit can block people sharing the same public IP (for example, a home or office network). It protects requests passing through the website's Pages routes; Supabase Auth is a separate service and applies its own limits.
- Keep the database password and any secret/service-role key out of website files, GitHub, and the browser. The browser publishable key is not a database password.

**Verification status:** This report describes the checked-in implementation and configured production URL. It does not certify live account isolation, recovery emails, backups, or the current production configuration. The repository README states that live security verification is still pending. Verify with separate test accounts before relying on the site for important records.

## See Supabase data from your PC

Oracle **SQL*Plus** is for Oracle Database; it cannot connect directly to Supabase PostgreSQL. Use **SQL Workbench/J** (a separate Java SQL client) or a PostgreSQL tool such as pgAdmin/DBeaver.

1. In Supabase Dashboard, open your project and choose **Connect**. Select the **Session pooler** connection for a desktop client, then copy the exact host, port, database, and user shown there. Session pooler is a suitable option for a desktop on IPv4 networks; direct database connections may require IPv6 depending on project setup.
2. In SQL Workbench/J, install/select the PostgreSQL JDBC driver (`org.postgresql.Driver`). Set the JDBC URL to `jdbc:postgresql://POOLER_HOST:5432/postgres?sslmode=require`, replacing `POOLER_HOST` with the host from the Dashboard. Use the pooler user shown in the connection details (commonly `postgres.PROJECT_REF`), database `postgres`, and the database password you created for the Supabase project.
3. Connect and start with this query, which returns metadata only:

   ```sql
   select user_id, revision, updated_at
   from public.finance_workspaces
   order by updated_at desc;
   ```

   The finance records themselves are nested in the `data` JSONB column. This query reads the workspace JSON; treat its output as sensitive:

   ```sql
   select data
   from public.finance_workspaces
   where user_id = 'YOUR-ACCOUNT-UUID';
   ```

Use the exact connection values from **Connect** rather than guessing the project reference or pooler host. Never share the database password. Connecting as the database `postgres` role is privileged and can bypass normal per-user RLS protections, so use it only on your own trusted PC. For ordinary viewing, Supabase's Table Editor is safer and simpler. Do not run `UPDATE`, `DELETE`, or restore commands unless you have a separate backup and understand the change.

Supabase connection guide: <https://supabase.com/docs/guides/database/connecting-to-postgres>

## Backup files and restore options

### Latest local application export found today

`PRIVATE-import.json` is a valid JSON application export modified **17 December 2026 at 01:56** local time. It contains 10 transactions, 2 budgets, and 1 goal. The file is excluded from Git and the public website build. Keep it private.

This is the newest local backup file found in the project, **not a newly downloaded full Supabase database backup**. To create a fresh user-workspace export after signing in, use the website's **Settings → Download JSON backup**. This is the easiest backup for importing into Money Manager by MW again.

For a full PostgreSQL dump, use Supabase's documented CLI backup procedure. It requires the database password and a supported connection; do not put the password into source code or send it in chat. Automatic downloadable backups are plan-dependent; the Supabase Free plan does not provide downloadable daily dashboard backups. Check your current plan before relying on scheduled backups.

Backup docs: <https://supabase.com/docs/guides/platform/backups>  
Free-plan FAQ: <https://supabase.com/kb/faqs/platform/free-plan-backups>  
CLI backup/restore guide: <https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore>

## Earning ad revenue with Google

**Google Ads** is normally for paying to advertise your business. For a website owner who wants to earn from ad placements, the relevant service is **Google AdSense**.

1. Build a public part of Money Manager by MW with original, useful finance education content (for example, budgeting guides). AdSense reviews the public site and may reject it; approval and revenue are not guaranteed.
2. Publish public About, Contact, and Privacy Policy pages. The privacy policy must explain relevant advertising cookies and user choices if AdSense is used.
3. Create/sign into an AdSense account, add `https://money-manager-by-mw.pages.dev` under **Sites**, and follow the verification and review steps. Google only serves ads after the site is approved and marked ready.
4. After approval, choose Auto ads or create ad units. For Auto ads, copy the exact AdSense snippet from your account and add it inside the `<head>` in `site/index.html`, then deploy through the repository's regular deployment workflow. Do not copy a sample publisher ID from an online example; use your own AdSense code.
5. If AdSense asks for `ads.txt`, put the exact account-provided line in a root-level `ads.txt` file so it is reachable at `https://money-manager-by-mw.pages.dev/ads.txt`, then deploy.

Because this website holds private personal finance records, keep ad code on public content pages only. Do not put ad scripts on signed-in dashboards or expose users' transaction data to ad crawlers. AdSense policies, country requirements, and consent obligations apply; verify the current requirements in your own account before launch.

Google guidance: [connect a site](https://support.google.com/adsense/answer/7584263), [place the AdSense code](https://support.google.com/adsense/answer/9274516), [set up Auto ads](https://support.google.com/adsense/answer/9261307), [privacy policy requirements](https://support.google.com/adsense/answer/1348695), [site review and eligibility](https://support.google.com/adsense/answer/12131223).

## How updates go live

Changes committed and pushed to the connected GitHub repository can trigger GitHub Actions and Cloudflare deployment. Review the run under **GitHub → Actions**. The workflows are in `.github/workflows/`. If deployment fails, inspect the failing workflow step and Cloudflare API token permissions/secrets in the repository settings. Do not commit `.dev.vars`, private JSON exports, database passwords, or secret API keys.

## Supabase email delivery with Resend

Supabase's built-in sender currently has a project-wide limit of 2 messages per hour. The project is compatible with a custom SMTP sender such as Resend; no Resend API call or key belongs in the frontend. Set up a verified domain in Resend, then enter Resend SMTP values in Supabase **Authentication → SMTP Settings** and adjust **Authentication → Rate Limits** as needed. A verified sending domain requires control of its DNS; the Cloudflare Pages hostname is not itself a domain the project owner controls. See [the Supabase and Resend setup guide](supabase-resend-setup.md) for exact values and steps. The API key is not stored in this repository.

## Install on mobile

The site includes a PWA manifest and Android/iOS icons. Android users can install from Chrome's menu; iPhone/iPad users can add it from Safari's Share menu. The app intentionally has no service worker/offline cache because the workspace contains private financial data.

## Useful links

- Website: <https://money-manager-by-mw.pages.dev>
- Cloudflare Pages: <https://dash.cloudflare.com/> → Workers & Pages → `money-manager-by-mw`
- Supabase: <https://supabase.com/dashboard>
- GitHub Actions: open the connected GitHub repository → **Actions**

