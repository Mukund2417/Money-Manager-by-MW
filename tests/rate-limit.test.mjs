import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import worker, { IpRateLimiter } from '../rate-limiter/src/index.js';
import { onRequest as middleware } from '../functions/_middleware.js';
import { onRequest as workspace } from '../functions/api/workspace.js';

const routes = JSON.parse(readFileSync(new URL('../site/_routes.json', import.meta.url), 'utf8'));
const site = 'https://example.test';
const ip = '192.0.2.10', other = '192.0.2.20';
const alice = '12345678-1234-4234-9234-123456789abc';
const bob = '87654321-1234-4234-9234-123456789abc';
const key = (scope, value) => createHash('sha256').update('md-finance-' + scope + ':' + value).digest('hex');

// Run the Worker's actual queries in SQLite. No live network or production clock changes.
function instance(t, existingBlock = 0) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  if (existingBlock) {
    db.exec('CREATE TABLE ip_state (id INTEGER PRIMARY KEY, blocked_until INTEGER NOT NULL)');
    db.prepare('INSERT INTO ip_state VALUES (1, ?)').run(existingBlock);
  }
  const sql = {
    exec(query, ...params) {
      if (query.startsWith('SELECT')) return { one: () => db.prepare(query).get(...params) };
      if (!params.length) return db.exec(query);
      return db.prepare(query).run(...params);
    }
  };
  const storage = { sql, transactionSync(fn) {
    db.exec('BEGIN');
    try { const value = fn(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }};
  return new IpRateLimiter({ storage });
}

function mockEdge(t) {
  const instances = new Map();
  const binding = {
    idFromName(name) { assert.match(name, /^[a-f0-9]{64}$/); return name; },
    get(name) {
      if (!instances.has(name)) instances.set(name, instance(t));
      return { fetch: (path, options) => instances.get(name).fetch(new Request(path, options)) };
    }
  };
  const env = { IP_RATE_LIMITER: binding, SUPABASE_URL: 'https://sample.example.test', SUPABASE_PUBLISHABLE_KEY: 'public' };
  const counts = { verify: 0, reads: 0 };
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/auth/v1/user')) {
      counts.verify++;
      if (init.headers.Authorization === 'Bearer invalid') return new Response(null, {status: 401});
      return Response.json({ id: init.headers.Authorization === 'Bearer bob' ? bob : alice });
    }
    counts.reads++;
    return Response.json([]);
  };
  const visit = async (path, address = ip, token = '') => {
    const headers = { 'CF-Connecting-IP': address };
    if (token) headers.Authorization = 'Bearer ' + token;
    const request = new Request(site + path, { headers });
    const next = () => path.startsWith('/api/workspace') ? workspace({ request, env }) : new Response('page');
    return middleware({ request, env, next });
  };
  return { instances, visit, counts, env };
}

test('Cloudflare excludes static app assets while keeping HTML and API paths protected', () => {
  const excluded = path => routes.exclude.some(rule =>
    rule.endsWith('*') ? path.startsWith(rule.slice(0, -1)) : path === rule);
  assert.deepEqual(routes.include, ['/*']);
  const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  const assets = [...html.matchAll(/<(?:link|script)\b[^>]*?\b(?:href|src)="([^"]+)"/g)];
  assert.ok(assets.length >= 12);
  for (const [, url] of assets) assert.ok(excluded(new URL(url, site).pathname), url);
  for (const url of ['/sw.js', '/favicon.ico', '/icons/icon-512.png']) assert.ok(excluded(url));
  for (const url of ['/', '/index.html', '/guide', '/offline', '/api/workspace', '/api/file.js']) assert.ok(!excluded(url));
});

test('60 page requests are allowed and the rolling limit expires at the exact boundary', t => {
  const limiter = instance(t);
  const begin = 2_000_000;
  for (let i = 0; i < 60; i++) assert.equal(limiter.check('/check', begin + i * 500).status, 204);
  const refusal = limiter.check('/check', begin + 30_001);
  assert.equal(refusal.status, 429);
  assert.equal(refusal.headers.get('Retry-After'), '30');
  assert.equal(limiter.check('/check', begin + 59_999).headers.get('Retry-After'), '1');
  assert.equal(limiter.check('/check', begin + 60_000).status, 204);
  assert.equal(limiter.check('/check', begin + 60_001).status, 429);
  assert.equal(limiter.check('/check', begin + 60_500).status, 204);
});

test('a single overage does not create a long ban, ten within one minute do', t => {
  const limiter = instance(t), now = 1_000_000;
  for (let i = 0; i < 60; i++) limiter.check('/check', now);
  for (let i = 1; i < 10; i++) {
    const retry = limiter.check('/check', now);
    assert.equal(retry.headers.get('X-Limit-Reason'), 'window');
    assert.equal(retry.headers.get('Retry-After'), '60');
  }
  assert.equal(limiter.check('/api', now).status, 204);
  const ban = limiter.check('/check', now);
  assert.equal(ban.headers.get('Retry-After'), '1800');
  assert.equal(ban.headers.get('X-Limit-Reason'), 'ip_block');
  assert.equal(limiter.check('/api', now + 12_000).headers.get('Retry-After'), '1788');
  assert.equal(limiter.check('/check', now + 1_799_999).headers.get('Retry-After'), '1');
  assert.equal(limiter.check('/check', now + 1_800_000).status, 204);
});

test('old overages age out and existing network blocks retain their original expiry', t => {
  const until = 2_000_000;
  const limiter = instance(t, until);
  assert.equal(limiter.check('/api', until - 100).status, 429);
  for (let i = 0; i < 9; i++) assert.equal(limiter.check('/excess', until).status, 204);
  assert.equal(limiter.check('/excess', until + 60_000).status, 204);
  assert.equal(limiter.check('/check', until + 60_000).status, 204);
});

test('high pre-authentication traffic is limited without spending the browsing quota', t => {
  const limiter = instance(t);
  for (let i = 0; i < 600; i++) assert.equal(limiter.check('/api', 250_000).status, 204);
  assert.equal(limiter.check('/api', 250_001).status, 429);
  assert.equal(limiter.check('/check', 250_001).status, 204);
});

test('the verified account quota follows the user across networks and separates shared Wi-Fi users', async t => {
  const { visit, counts, instances } = mockEdge(t);
  const path = '/api/workspace?user_id=' + bob;
  assert.equal((await visit(path, ip, 'invalid')).status, 401);
  assert.equal((await visit(path)).status, 401);
  assert.equal(instances.size, 1);
  for (let i = 0; i < 120; i++) assert.equal((await visit(path, i % 2 ? ip : other, 'alice')).status, 200);
  assert.equal(instances.has(key('account', alice)), true);
  assert.equal(instances.has(key('account', bob)), false);
  assert.equal(instances.has(key('ip', ip)), true);
  const refusal = await visit(path, ip, 'alice');
  assert.equal(refusal.status, 429);
  assert.equal((await refusal.json()).error.code, 'rate_limited');
  assert.equal(counts.reads, 120);
  assert.equal((await visit('/', ip)).status, 200);
  assert.equal((await visit(path, ip, 'bob')).status, 200);
  for (let i = 0; i < 9; i++) assert.equal((await visit(path, ip, 'alice')).status, 429);
  const before = counts.verify;
  const blocked = await visit(path, ip, 'bob');
  assert.equal((await blocked.json()).error.code, 'ip_temporarily_blocked');
  assert.equal(counts.verify, before);
  assert.equal((await visit(path, other, 'bob')).status, 200);
  const page = await visit('/');
  assert.equal(page.status, 429);
  assert.match(page.headers.get('Content-Type'), /text\/html/);
  assert.match(await page.text(), /30 minutes/);
  assert.match(page.headers.get('Cache-Control'), /no-store/);
});

test('untrusted requests cannot call the internal counter, and limiter errors fail closed', async t => {
  const { env, visit } = mockEdge(t);
  const request = new Request(site + '/excess', { method: 'POST' });
  assert.equal((await worker.fetch(request)).status, 404);
  assert.equal((await instance(t).fetch(new Request(site + '/reset', { method: 'POST' }))).status, 404);
  t.mock.method(console, 'error', () => {});
  env.IP_RATE_LIMITER = undefined;
  assert.equal((await visit('/')).status, 503);
  const api = await visit('/api/workspace');
  assert.equal(api.status, 503);
  assert.equal((await api.json()).error.retryAfter, 30);
});
