# Money Manager by MW security status

## Finance records update · 26 December 2026

The [rollout guide](docs/database-upgrade.md) describes the migration, release check and recovery steps. Local PostgreSQL tests use synthetic accounts and simulate anonymous, authenticated and second-factor sessions. They verify the user boundary on records, saved versions and session summaries. Hosted Supabase configuration and production sign-in need separate verification.

The optional offline form stores pending expenses under a separate passphrase using Web Crypto. Its service worker caches only the form and its public assets. The main app still stores sign-in information in the browser. A compromised browser or a script running on the same origin could read information while it is unlocked. Backups and downloads contain financial information.

## Request limits

Cloudflare Pages checks page traffic and API traffic separately. Only the user ID returned by Supabase Auth determines the 120-per-minute workspace quota. The network guard allows 60 page requests and 600 API requests in separate rolling minutes. Ten excess requests in a rolling minute trigger a 30-minute IP block. Existing blocks keep their original expiry when the Worker is updated.

The Worker is private. It receives fixed internal paths through the Durable Object binding. Its storage uses hashed names and time counters, with no raw IP addresses, user IDs or authorization tokens in the counters. The Pages routes exclude only static asset paths. Supabase Auth and direct Supabase calls have independent controls.

## Historical review · 12 December 2026

The following checks refer to the former `md-finance.pages.dev` deployment and its then-current source. They do not establish the security of the new release.

## Trust boundaries

- The public build copies only the listed files from `site/` into `dist/`, preserving the `css/`, `js/` and `icons/` subdirectories. See [the build allowlist](scripts/build-public.ps1).
- `PRIVATE-import.json` is personal financial data. It is excluded by `.gitignore` and is outside the public build source directory. Git metadata and an origin remote exist; inspect staged files before each push.
- Cloud mode uses Supabase Auth in the browser and a same-origin Pages Function for workspace operations. The Function verifies the token with Supabase Auth, derives the row owner from the verified user, then calls PostgREST using that user's JWT so RLS remains active. It uses no service-role/secret key. A Durable Object-backed request limiter is deployed to block a hashed client IP for 30 minutes after more than 30 requests in a rolling 10-second window. The production homepage and protected API were smoke-checked, but the ban threshold/timing was not triggered live to avoid blocking the operator IP. Cross-account RLS verification and staging remain unverified.
- The app no longer exposes an unauthenticated local workspace. Legacy localStorage finance data from earlier versions may remain unencrypted in the browser, but this version does not load or display it.
- `site/_headers` defines static security headers. The deployed response included CSP and `X-Content-Type-Options: nosniff`. CSP currently allows the Supabase client from jsDelivr and inline style attributes used by chart/progress rendering. The CDN version is not pinned.

## Local verification evidence

| Check | Result | Evidence / limit |
| --- | --- | --- |
| JavaScript syntax | PASS | `node --check` ran for frontend config/app, Pages Function, unit test, and audit script. |
| Static security audit | PASS | `node scripts/audit.mjs`: credential-pattern scan across frontend, backend, and built files; ignore rules; RLS policy presence; helper privilege revoke; HTML, API response, and header checks |
| Public artifact isolation | PASS | `./scripts/build-public.ps1` generated only the seven allowlisted public assets in `dist/` |
| Local browser smoke test | PASS | Fresh local origin; added synthetic ₹123.45 expense, observed month/category totals and ledger, deleted synthetic row, confirmed empty ledger. Final built Pages output rendered in Wrangler after the API change. |
| Unconfigured account gate | PASS | Final built site displayed the setup lock screen; no dashboard/local financial data appeared without Supabase config. |
| Responsive widths | PARTIAL | No horizontal overflow reported at observed 320, 375, 390, 1024 and 1440 CSS px. Requested 768 and 1920 sizes were constrained by the browser and not verified. |
| Cloud auth, RLS isolation, password reset, cloud sync | PARTIAL | Supabase is configured; cross-account isolation and recovery have not been fully verified. |
| Pages Function unit tests | PASS | `node --test tests/worker.test.mjs`: 7 mocked tests for auth rejection, verified identity, ownership derivation, schema/mass assignment, revision conflicts, sanitized errors, content type, methods, and body limits |
| CI workflow | CONFIGURED / NOT VERIFIED | The workflow exists and a Git remote is configured; the latest deployment run has not been confirmed on GitHub Actions. |
| Local Pages Function runtime | PASS | Wrangler compiled the Function, parsed the static header rules, and served the built site. An unauthenticated `GET /api/workspace` returned 401 with `no-store`, JSON content type, CSP, and `nosniff` headers. |
| Deployment headers, HTTPS, public file retrieval | PARTIAL | `https://md-finance.pages.dev` responds over HTTPS with CSP and nosniff headers; API, private-path, and unknown-path probes returned the expected 401/404 statuses. |
| Git history and tracked-file secret scan | PARTIAL | Git history and a remote exist; a complete historical secret scan has not been performed. |
| Dependency/vulnerability scan, Lighthouse, backups/restore | NOT TESTED | No runtime dependencies/package manifest, infrastructure account, or isolated restore environment |

## Security test matrix

| IDs | Status | Evidence boundary |
| --- | --- | --- |
| SEC-01 | PARTIAL | Git metadata exists; staged and historical content still needs review before pushing. |
| SEC-02 | PASS | Static pattern scan passed on frontend/backend sources and `dist/`. Not a general-purpose secret scanner. |
| SEC-03 | PASS (public output only) | No source maps are copied into `dist/`; Wrangler's local temporary source maps are under ignored `.wrangler/` and are not uploaded by the build allowlist. |
| SEC-04–06 | BLOCKED | Live authentication, production logs, and a CI preview environment have not been fully reviewed. |
| SEC-07–11 | PARTIAL | A public deployment exists. The build allowlist excludes private source files; automated path probes and full retrieval checks are pending. |
| SEC-12 | PARTIAL | Local Pages runtime returned 401 with no financial data for a request without a token; live protected data was unavailable. |
| SEC-13–18 | BLOCKED | Requires live Supabase Auth, two non-privileged accounts, and database/API access. RLS definitions were inspected, not executed. |
| SEC-19 | PASS (unit test) | Caller-supplied `user_id` is rejected; the Function derives the owner from Supabase Auth. |
| SEC-20–21 | BLOCKED | Requires live database/API access and project role inspection. |
| SEC-22 | PARTIAL | SQL is issued through URL parameters to PostgREST and no SQL is concatenated; live injection probes were not run. |
| SEC-23 | PARTIAL | Source review found HTML escaping for user-rendered text. A dedicated browser XSS payload suite was not run. |
| SEC-24 | NOT APPLICABLE / NOT VERIFIED | Current browser SDK bearer-token flow has no application cookie session; CSRF defenses were not tested against Supabase. |
| SEC-25 | PARTIAL | No CORS allowlist is emitted and Bearer authorization triggers cross-origin preflight; deployed origin behavior was not verified. |
| SEC-26–27 | PASS (unit test) | Function rejects unsupported methods/media types, invalid workspace schema, and oversized request bodies. |
| SEC-28 | PARTIAL | Pages middleware and a Durable Object rate limiter are deployed; production homepage/API responses are healthy, but the 30-minute ban was not triggered in a live request burst. |
| SEC-29 | PASS (unit test) | Function responses set `Cache-Control: no-store, private` and `Vary: Authorization`. |
| SEC-30 | PARTIAL | Function maps backend failures to generic JSON errors and logs phase/status/request ID only; live provider error cases were not tested. |
| SEC-31–34 | PARTIAL | The production site responds over HTTPS; headers, environment isolation, and debug configuration need review. |
| SEC-35 | PARTIAL | Build output uses a seven-file allowlist; live path probes are being verified. |
| SEC-36–38 | BLOCKED | No staging, release pipeline, or isolated database restore environment. |
| SEC-39 | PARTIAL | Manual redeployment of a reviewed prior `dist/` is documented; rollback was not executed. |
| SEC-40 | BLOCKED | No full vulnerability assessment or live infrastructure scan was possible. |

## Release decision

```mermaid
flowchart LR
  Browser[Browser UI and Supabase Auth session] -->|Bearer user token, same-origin| API[Cloudflare Pages Function]
  API -->|Verify token| Auth[Supabase Auth]
  API -->|User JWT plus publishable key| REST[Supabase PostgREST]
  REST -->|RLS checks auth.uid ownership| DB[(finance_workspaces)]
  Static[Allowlisted dist assets] --> Browser
```

**Production readiness remains unverified.** The former deployment was at `https://md-finance.pages.dev`. The current project is `https://money-manager-by-mw.pages.dev`. Before treating it as production-ready, verify Supabase redirects and cross-account RLS, configure rate limits, test reset/session behavior and backup recovery, pin the CDN dependency, and review live headers and missing-file behavior. Do not upload the repository root or private backup.
