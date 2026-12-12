import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const fail = message => { console.error(`FAIL ${message}`); process.exitCode = 1; };
const pass = message => console.log(`PASS ${message}`);
const read = path => readFile(join(root, path), 'utf8');

const [config, sql, ignore, headers, html, api, app] = await Promise.all([
  read('site/config.js'), read('schema.sql'), read('.gitignore'), read('site/_headers'), read('site/index.html'), read('functions/api/workspace.js'), read('site/app.js')
]);

if (/\b(sb_secret_|service_role|postgres(?:ql)?:\/\/|-----BEGIN .*PRIVATE KEY-----)/i.test(config)) fail('public config has a private credential pattern');
else pass('public config has no known private credential pattern');

if (/PRIVATE-import\.json/.test(ignore) && /\.env/.test(ignore) && /\.dev\.vars/.test(ignore)) pass('private backup and environment files are ignored');
else fail('private backup or environment ignore rules are missing');

if (/enable row level security/i.test(sql) && /for select[\s\S]*?using\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i.test(sql) && /for insert[\s\S]*?with check\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i.test(sql) && /for update[\s\S]*?using\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)[\s\S]*?with check\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i.test(sql) && /for delete[\s\S]*?using\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i.test(sql)) pass('SQL defines owner scoped RLS policies for CRUD');
else fail('owner scoped RLS policy coverage is incomplete');

if (/revoke all on function public\.finflow_touch\(\) from public, anon, authenticated/i.test(sql)) pass('trigger helper execute grant is revoked');
else fail('trigger helper execute grant is not explicitly revoked');

if (/Content-Security-Policy:/.test(headers) && /X-Content-Type-Options: nosniff/.test(headers)) pass('static security headers are present');
else fail('static security headers are incomplete');
if (/Cache-Control': 'no-store, private'/.test(api) && /Vary': 'Authorization'/.test(api)) pass('API responses disable caching and vary on authorization');
else fail('API response cache protections are incomplete');
if (/auth\/v1\/user/.test(api) && /url\.searchParams\.set\('user_id', `eq\.\$\{identity\.id\}`\)/.test(api) && /user_id: identity\.id/.test(api)) pass('API verifies sessions and derives workspace ownership server-side');
else fail('API identity and ownership checks are incomplete');
if (/MAX_BODY_BYTES/.test(api) && /unsupported_media_type/.test(api) && /method_not_allowed/.test(api)) pass('API enforces content type, methods, and request size');
else fail('API request boundaries are incomplete');
if (/if\(!cloud\)\{showSetup\(/.test(app) && /if\(!cloud\|\|!user\)/.test(app) && !/localStorage\.getItem\(KEY\)/.test(app)) pass('frontend fails closed until a signed-in cloud account is ready');
else fail('frontend can expose an unauthenticated workspace');
if (/sb_publishable_/.test(app) && /payload\.role==='anon'/.test(app) && /payload\.role==='service_role'/.test(app) === false && /sb_secret_/.test(app)) pass('frontend accepts publishable or anon keys and rejects known elevated key formats');
else fail('frontend public API key validation is incomplete');

if (!/<script\b[^>]*>[^<]+/i.test(html)) pass('HTML has no inline script blocks');
else fail('HTML includes inline script content');

const privatePatterns = [/sb_secret_[A-Za-z0-9_-]{10,}/i, /service_role/i, /postgres(?:ql)?:\/\/[^\s"']+/i, /-----BEGIN [A-Z ]*PRIVATE KEY-----/i];
let scanned = 0;
const sourceDirectories = ['site', 'functions'];
try { await readdir(join(root, 'dist')); sourceDirectories.push('dist'); } catch { /* Build is run after the audit in CI. */ }
for (const directory of sourceDirectories) {
  const files = await readdir(join(root, directory), { withFileTypes: true, recursive: true });
  for (const entry of files) {
    if (!entry.isFile()) continue;
    const filePath = join(root, directory, entry.parentPath.slice(join(root, directory).length + 1), entry.name);
    const body = await readFile(filePath, 'utf8');
    scanned++;
    if (privatePatterns.some(pattern => pattern.test(body))) fail(`known private credential pattern found in ${filePath.slice(root.length)}`);
  }
}
if (!process.exitCode) pass(`scanned ${scanned} source and built files for common private credential patterns`);
