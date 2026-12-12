const WINDOW_MS = 10_000;
const REQUEST_LIMIT = 30;
const BLOCK_MS = 30 * 60 * 1000;

export class IpRateLimiter {
  constructor(ctx) {
    this.ctx = ctx;
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS ip_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        blocked_until INTEGER NOT NULL
      );
      INSERT OR IGNORE INTO ip_state (id, blocked_until) VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS request_times (created_at INTEGER NOT NULL);
    `);
  }

  async fetch(request) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/check') {
      return new Response('Not found.', { status: 404 });
    }

    const now = Date.now();
    const state = this.ctx.storage.sql.exec('SELECT blocked_until FROM ip_state WHERE id = 1').one();

    if (state.blocked_until > now) {
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': String(Math.max(1, Math.ceil((state.blocked_until - now) / 1000))) }
      });
    }

    this.ctx.storage.sql.exec('DELETE FROM request_times WHERE created_at <= ?', now - WINDOW_MS);
    const requestCount = this.ctx.storage.sql.exec(
      'SELECT COUNT(*) AS request_count FROM request_times'
    ).one().request_count;
    if (requestCount >= REQUEST_LIMIT) {
      this.ctx.storage.sql.exec(
        'UPDATE ip_state SET blocked_until = ? WHERE id = 1',
        now + BLOCK_MS
      );
      return new Response(null, { status: 429, headers: { 'Retry-After': String(BLOCK_MS / 1000) } });
    }

    this.ctx.storage.sql.exec('INSERT INTO request_times (created_at) VALUES (?)', now);
    return new Response(null, { status: 204 });
  }
}

export default {
  async fetch() {
    return new Response('Not found.', { status: 404 });
  }
};
