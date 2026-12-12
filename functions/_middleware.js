const IP_HASH_PREFIX = 'md-finance-ip:';

async function rateLimitKey(ip) {
  const bytes = new TextEncoder().encode(`${IP_HASH_PREFIX}${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function blockedResponse(retryAfter) {
  return Response.json(
    { error: { code: 'ip_temporarily_blocked', message: 'Too many requests. Try again later.' } },
    {
      status: 429,
      headers: {
        'Cache-Control': 'no-store, private',
        'Retry-After': String(retryAfter),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Strict-Transport-Security': 'max-age=31536000'
      }
    }
  );
}

export async function onRequest({ request, env, next }) {
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || !env.IP_RATE_LIMITER) {
    console.error(JSON.stringify({ event: 'ip_rate_limiter_unavailable', path: new URL(request.url).pathname }));
    return new Response('Request protection is temporarily unavailable.', {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' }
    });
  }

  try {
    const id = env.IP_RATE_LIMITER.idFromName(await rateLimitKey(ip));
    const limiter = env.IP_RATE_LIMITER.get(id);
    const response = await limiter.fetch('https://ip-rate-limiter.internal/check', { method: 'POST' });
    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After') || '1800';
      return blockedResponse(retryAfter);
    }
    if (!response.ok) throw new Error('limiter_response');
  } catch {
    console.error(JSON.stringify({ event: 'ip_rate_limiter_failure', path: new URL(request.url).pathname }));
    return new Response('Request protection is temporarily unavailable.', {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' }
    });
  }

  return next();
}
