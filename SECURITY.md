# Finflow security status

Last checked: 2026-12-12. This records local evidence only. No production readiness or compliance claim is made.

## Trust boundaries

- Static assets are in `site/`; the public build copies six explicitly named files into `dist/`.
- `PRIVATE-import.json` is personal financial data. It is excluded by `.gitignore` and is outside the public build source directory. This workspace has no `.git` metadata, so committed history cannot be inspected.
- Cloud mode uses Supabase Auth in the browser and a same-origin Pages Function for workspace operations. The Function verifies the token with Supabase Auth, derives the row owner from the verified user, then calls PostgREST using that user's JWT so RLS remains active. It uses no service-role/secret key. Cloudflare rate limiting, live RLS tests, staging, and a live Supabase project are not configured.
- The app no longer exposes an unauthenticated local workspace. Legacy localStorage finance data from earlier versions may remain unencrypted in the browser, but this version does not load or display it.
- `site/_headers` defines static security headers. They have not been observed on a deployed Cloudflare response. CSP currently allows the Supabase client from jsDelivr and inline style attributes used by chart/progress rendering. The CDN version is not pinned.

## Local verification evidence

| Check | Result | Evidence / limit |
| --- | --- | --- |
| JavaScript syntax | PASS | `node --check` ran for frontend config/app, Pages Function, unit test, and audit script. |
| Static security audit | PASS | `node scripts/audit.mjs`: credential-pattern scan across frontend, backend, and built files; ignore rules; RLS policy presence; helper privilege revoke; HTML, API response, and header checks |
| Public artifact isolation | PASS | `./scripts/build-public.ps1` generated only `_headers`, `_routes.json`, `app.js`, `config.js`, `index.html`, `style.css` in `dist/` |
| Local browser smoke test | PASS | Fresh local origin; added synthetic ₹123.45 expense, observed month/category totals and ledger, deleted synthetic row, confirmed empty ledger. Final built Pages output rendered in Wrangler after the API change. |
| Unconfigured account gate | PASS | Final built site displayed the setup lock screen; no dashboard/local financial data appeared without Supabase config. |
| Responsive widths | PARTIAL | No horizontal overflow reported at observed 320, 375, 390, 1024 and 1440 CSS px. Requested 768 and 1920 sizes were constrained by the browser and not verified. |
| Cloud auth, RLS isolation, password reset, cloud sync | BLOCKED | No Supabase project or test accounts configured |
| Pages Function unit tests | PASS | `node --test tests/worker.test.mjs`: 7 mocked tests for auth rejection, verified identity, ownership derivation, schema/mass assignment, revision conflicts, sanitized errors, content type, methods, and body limits |
| CI workflow | CONFIGURED / NOT RUN | `.github/workflows/verify.yml` runs syntax checks, mocked tests, static audit, and public build on GitHub; no Git remote exists to execute it here. |
| Local Pages Function runtime | PASS | Wrangler compiled the Function, parsed the static header rules, and served the built site. An unauthenticated `GET /api/workspace` returned 401 with `no-store`, JSON content type, CSP, and `nosniff` headers. |
| Deployment headers, HTTPS, public file retrieval | BLOCKED | No Cloudflare account, Pages deployment, or live origin configured |
| Git history and tracked-file secret scan | BLOCKED | `git rev-parse` reports this directory is not a Git repository |
| Dependency/vulnerability scan, Lighthouse, backups/restore | NOT TESTED | No runtime dependencies/package manifest, infrastructure account, or isolated restore environment |

## Security test matrix

| IDs | Status | Evidence boundary |
| --- | --- | --- |
| SEC-01 | BLOCKED | No Git metadata; working-tree file status/history cannot be determined. |
| SEC-02 | PASS | Static pattern scan passed on frontend/backend sources and `dist/`. Not a general-purpose secret scanner. |
| SEC-03 | PASS (public output only) | No source maps are copied into `dist/`; Wrangler's local temporary source maps are under ignored `.wrangler/` and are not uploaded by the build allowlist. |
| SEC-04–06 | BLOCKED | No live cloud configuration, production browser requests, logs, or CI preview environment. |
| SEC-07–11 | BLOCKED | No public deployment exists to probe for environment files, Git metadata, dumps, backend source, or internal configuration. The local build allowlist excludes these classes. |
| SEC-12 | PARTIAL | Local Pages runtime returned 401 with no financial data for a request without a token; live protected data was unavailable. |
| SEC-13–18 | BLOCKED | Requires live Supabase Auth, two non-privileged accounts, and database/API access. RLS definitions were inspected, not executed. |
| SEC-19 | PASS (unit test) | Caller-supplied `user_id` is rejected; the Function derives the owner from Supabase Auth. |
| SEC-20–21 | BLOCKED | Requires live database/API access and project role inspection. |
| SEC-22 | PARTIAL | SQL is issued through URL parameters to PostgREST and no SQL is concatenated; live injection probes were not run. |
| SEC-23 | PARTIAL | Source review found HTML escaping for user-rendered text. A dedicated browser XSS payload suite was not run. |
| SEC-24 | NOT APPLICABLE / NOT VERIFIED | Current browser SDK bearer-token flow has no application cookie session; CSRF defenses were not tested against Supabase. |
| SEC-25 | PARTIAL | No CORS allowlist is emitted and Bearer authorization triggers cross-origin preflight; deployed origin behavior was not verified. |
| SEC-26–27 | PASS (unit test) | Function rejects unsupported methods/media types, invalid workspace schema, and oversized request bodies. |
| SEC-28 | BLOCKED | Cloudflare rate limiting is not configured or measured. |
| SEC-29 | PASS (unit test) | Function responses set `Cache-Control: no-store, private` and `Vary: Authorization`. |
| SEC-30 | PARTIAL | Function maps backend failures to generic JSON errors and logs phase/status/request ID only; live provider error cases were not tested. |
| SEC-31–34 | BLOCKED | No deployment to verify HTTPS, response headers, environment isolation, or production debug configuration. |
| SEC-35 | PASS (local artifact only) | Build output matched the six-file allowlist. Public retrieval on a host is untested. |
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

**BLOCKED.** Before production, configure and verify the Pages Function runtime variables and final origin; execute SQL in Supabase; prove cross-account RLS with ordinary user tokens; configure Cloudflare rate limits; test reset/session behavior, backups and restore; pin the CDN dependency; deploy to isolated staging; verify response headers and public-file denial; and gate production release on actual security and functional checks. Do not upload the repository root or private backup.
