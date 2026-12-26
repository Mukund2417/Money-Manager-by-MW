// Only trusted edge metadata and a user ID verified by Supabase can choose a bucket.
async function limiter(env, scope, identity) {
  if (!identity || !env.IP_RATE_LIMITER) throw new Error('missing_rate_limiter');
  const bytes = new TextEncoder().encode(`md-finance-${scope}:${identity}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const key = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  const binding = env.IP_RATE_LIMITER;
  return binding.get(binding.idFromName(key));
}

async function check(stub, path) {
  const result = await stub.fetch('https://ip-rate-limiter.internal/' + path, { method: 'POST' });
  if (result.status === 429) return result;
  if (result.status !== 204) throw new Error('unexpected_rate_limit_response');
  return null;
}

function reply(api, status, code, message, seconds) {
  const headers = {
    'Cache-Control': 'no-store, private',
    'Retry-After': String(seconds),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000'
  };
  if (api) return Response.json({ error: { code, message, retryAfter: seconds } }, { status, headers });
  const title = status === 429 ? 'Please wait before retrying' : 'Please try again shortly';
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} | Money Manager by MW</title>
    <style>body{font:16px/1.55 system-ui;color:#132c24;background:#f5f8f6;margin:0;padding:12vh 5vw}
    main{max-width:27rem;margin:auto;border:1px solid #dce6e0;background:white;padding:2rem;border-radius:20px}
    h1{font-size:1.5rem}strong,a{color:#146450}</style></head>
    <body><main><strong>Money Manager by MW</strong><h1>${title}</h1><p>${message}</p>
    <a href="/">Return to Money Manager</a></main></body></html>`,
    { status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
}

function limited(api, response) {
  const seconds = Math.max(1, Math.ceil(Number(response.headers.get('Retry-After')) || 60));
  const minutes = Math.ceil(seconds / 60);
  const wait = seconds < 60 ? `${seconds} second${seconds === 1 ? '' : 's'}` :
    `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const blocked = response.headers.get('X-Limit-Reason') === 'ip_block';
  const reason = blocked ? 'Repeated requests temporarily blocked this network.' : 'Too many requests in a short time.';
  return reply(api, 429, blocked ? 'ip_temporarily_blocked' : 'rate_limited', `${reason} Try again in ${wait}.`, seconds);
}

function unavailable(api) {
  console.error(JSON.stringify({ event: 'rate_limiter_unavailable', api }));
  return reply(api, 503, 'rate_limiter_unavailable', 'Request protection is unavailable. Try again in 30 seconds.', 30);
}

export async function checkNetwork(request, env) {
  const path = new URL(request.url).pathname;
  const api = path === '/api' || path.startsWith('/api/');
  try {
    const ip = await limiter(env, 'ip', request.headers.get('CF-Connecting-IP'));
    const response = await check(ip, api ? 'api' : 'check');
    return response && limited(api, response);
  } catch {
    return unavailable(api);
  }
}

export async function checkAccount(request, env, verifiedUserId) {
  try {
    const account = await limiter(env, 'account', verifiedUserId);
    const response = await check(account, 'account');
    if (!response) return null;
    const ip = await limiter(env, 'ip', request.headers.get('CF-Connecting-IP'));
    return limited(true, await check(ip, 'excess') || response);
  } catch {
    return unavailable(true);
  }
}
