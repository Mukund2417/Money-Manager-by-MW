const WINDOW_MS = 60_000;
const BLOCK_MS = 30 * WINDOW_MS;
const MAX_EXCESSES = 10;

// Pages calls these fixed paths over a private Durable Object binding.
// The pre-authentication limit protects Supabase on very busy shared networks.
const quotas = new Map([
  ['/check', 60],    // page requests per IP, also supports the previous Pages build
  ['/api', 600],     // total API requests per IP, before token verification
  ['/account', 120]  // workspace requests per verified account, across devices
]);

function throttled(until, now, blocked = false) {
  return new Response(null, {
    status: 429,
    headers: {
      'Retry-After': String(Math.max(1, Math.ceil((until - now) / 1000))),
      'X-Limit-Reason': blocked ? 'ip_block' : 'window'
    }
  });
}

export class IpRateLimiter {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    // Keep the existing block state. Old mixed asset counts never enter the new windows.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS ip_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        blocked_until INTEGER NOT NULL
      );
      INSERT OR IGNORE INTO ip_state (id, blocked_until) VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS events (bucket TEXT NOT NULL, at_ms INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS events_by_bucket ON events(bucket, at_ms);
      CREATE INDEX IF NOT EXISTS events_by_time ON events(at_ms);
    `);
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST' || (!quotas.has(path) && path !== '/excess')) {
      return new Response('Not found.', { status: 404 });
    }
    return this.storage.transactionSync(() => this.check(path, Date.now()));
  }

  check(path, now) {
    const { blocked_until } = this.sql.exec('SELECT blocked_until FROM ip_state WHERE id = 1').one();
    if (blocked_until > now) return throttled(blocked_until, now, true);

    this.sql.exec('DELETE FROM events WHERE at_ms <= ?', now - WINDOW_MS);
    if (path === '/excess') return this.recordExcess(now);
    const { total, oldest } = this.sql.exec(
      'SELECT COUNT(*) AS total, MIN(at_ms) AS oldest FROM events WHERE bucket = ?', path
    ).one();

    if (total >= quotas.get(path)) {
      // Account overages are attributed to the requesting IP by the Pages Function.
      if (path !== '/account') {
        const penalty = this.recordExcess(now);
        if (penalty.status === 429) return penalty;
      }
      return throttled(oldest + WINDOW_MS, now);
    }
    this.sql.exec('INSERT INTO events (bucket, at_ms) VALUES (?, ?)', path, now);
    return new Response(null, { status: 204 });
  }

  recordExcess(now) {
    this.sql.exec("INSERT INTO events (bucket, at_ms) VALUES ('excess', ?)", now);
    const { total } = this.sql.exec("SELECT COUNT(*) AS total FROM events WHERE bucket = 'excess'").one();
    if (total < MAX_EXCESSES) return new Response(null, { status: 204 });

    const until = now + BLOCK_MS;
    this.sql.exec('UPDATE ip_state SET blocked_until = ? WHERE id = 1', until);
    return throttled(until, now, true);
  }
}

export default {
  async fetch() {
    return new Response('Not found.', { status: 404 });
  }
};
