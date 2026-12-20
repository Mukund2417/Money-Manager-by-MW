const MAX_BODY_BYTES = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const METHODS = new Set(['UPI', 'Cash', 'Card', 'Bank transfer']);
const TRANSACTION_TYPES = new Set(['expense', 'income', 'transfer']);

function json(data, status = 200, requestId = '') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'Pragma': 'no-cache',
      'Vary': 'Authorization',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Strict-Transport-Security': 'max-age=31536000',
      'X-Request-ID': requestId
    }
  });
}

function fail(status, code, message, requestId) {
  return json({ error: { code, message }, requestId }, status, requestId);
}

function date(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function timestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function amount(value, allowNegative = false) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e10 &&
    (allowNegative || value >= 0) && Math.round((value + Number.EPSILON) * 100) / 100 === value;
}

function text(value, max = 120, nonempty = false) {
  return typeof value === 'string' && value.length <= max && (!nonempty || Boolean(value.trim()));
}

function uniqueIds(items) {
  return new Set(items.map(item => item.id)).size === items.length;
}

function validWorkspace(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 ||
      !value.profile || typeof value.profile !== 'object' || Array.isArray(value.profile) ||
      !Array.isArray(value.transactions) || !Array.isArray(value.budgets) || !Array.isArray(value.goals)) return false;
  const profile = value.profile;
  if (!text(profile.name) || !text(profile.avatar || '', 350000) ||
      (profile.avatar && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(profile.avatar)) ||
      !date(profile.openingDate) ||
      !['opening', 'cash', 'monthlyIncome', 'fixed', 'dailyBudget', 'savingsTarget']
        .every(key => amount(profile[key], key === 'opening'))) return false;
  if (value.transactions.length > 20000 || value.budgets.length > 500 || value.goals.length > 500) return false;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  if (!value.transactions.every(item => item && text(item.id, 120, true) && text(item.description, 120, true) &&
      TRANSACTION_TYPES.has(item.type) && amount(item.amount) && item.amount > 0 && date(item.date) &&
      (item.type === 'expense' || item.date >= profile.openingDate) && item.date <= today && text(item.category) &&
      METHODS.has(item.method) && ['bank', 'cash'].includes(item.account) &&
      (item.createdAt === undefined || timestamp(item.createdAt))) || !uniqueIds(value.transactions)) return false;
  if (!value.budgets.every(item => item && text(item.id, 120, true) && text(item.name, 120, true) &&
      amount(item.amount) && item.amount > 0 && text(item.category) &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(item.month)) || !uniqueIds(value.budgets)) return false;
  if (!value.goals.every(item => item && text(item.id, 120, true) && text(item.name, 120, true) &&
      amount(item.target) && item.target > 0 && amount(item.saved) && (!item.date || date(item.date))) ||
      !uniqueIds(value.goals)) return false;
  return true;
}

async function authenticate(request, env) {
  const authorization = request.headers.get('Authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(authorization)) return null;
  const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const apiKey = env.SUPABASE_PUBLISHABLE_KEY;
  if (!/^https:\/\//i.test(base) || !apiKey) throw new Error('configuration');
  const response = await fetch(`${base}/auth/v1/user`, {
    headers: { apikey: apiKey, Authorization: authorization },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return null;
  const user = await response.json();
  return user && typeof user.id === 'string' && UUID.test(user.id) ? { id: user.id, base, apiKey, authorization } : null;
}

async function readLimitedBody(request) {
  const declaredLength = Number(request.headers.get('Content-Length') || 0);
  if (declaredLength > MAX_BODY_BYTES) throw new RangeError('too_large');
  if (!request.body) throw new SyntaxError('empty');
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new RangeError('too_large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function logFailure(requestId, phase, status) {
  console.warn(JSON.stringify({ event: 'workspace_api_failure', request_id: requestId, phase, status }));
}

export async function onRequest({ request, env }) {
  const requestId = crypto.randomUUID();
  if (!['GET', 'POST', 'PATCH'].includes(request.method)) {
    return fail(405, 'method_not_allowed', 'Method not allowed.', requestId);
  }
  if (request.method !== 'GET' && Number(request.headers.get('Content-Length') || 0) > MAX_BODY_BYTES) {
    return fail(413, 'request_too_large', 'Request body exceeds the supported limit.', requestId);
  }
  if (request.method !== 'GET' && !/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) {
    return fail(415, 'unsupported_media_type', 'Send a JSON request.', requestId);
  }

  let identity;
  try { identity = await authenticate(request, env); }
  catch {
    logFailure(requestId, 'authentication_service', 503);
    return fail(503, 'service_unavailable', 'Cloud service is temporarily unavailable.', requestId);
  }
  if (!identity) return fail(401, 'unauthorized', 'Sign in again to continue.', requestId);

  const url = new URL(`${identity.base}/rest/v1/finance_workspaces`);
  url.searchParams.set('select', 'data,revision');
  url.searchParams.set('user_id', `eq.${identity.id}`);
  const headers = {
    apikey: identity.apiKey,
    Authorization: identity.authorization,
    Accept: 'application/json'
  };
  let init = { method: 'GET', headers, signal: AbortSignal.timeout(10000) };
  let requestBody;

  if (request.method === 'GET') {
    url.searchParams.set('limit', '1');
  } else {
    try { requestBody = await readLimitedBody(request); }
    catch (error) {
      if (error instanceof RangeError) return fail(413, 'request_too_large', 'Request body exceeds the supported limit.', requestId);
      return fail(400, 'invalid_json', 'Request body must contain valid JSON.', requestId);
    }
    if (!requestBody || typeof requestBody !== 'object' || Array.isArray(requestBody) || !validWorkspace(requestBody.data)) {
      return fail(400, 'invalid_workspace', 'Workspace data is invalid.', requestId);
    }
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'return=representation';
    if (request.method === 'POST') {
      if (Object.keys(requestBody).some(key => key !== 'data')) return fail(400, 'invalid_request', 'Request fields are invalid.', requestId);
      init = { ...init, method: 'POST', body: JSON.stringify({ user_id: identity.id, data: requestBody.data, revision: 1 }) };
    } else {
      const expected = requestBody.expectedRevision;
      if (Object.keys(requestBody).some(key => !['data', 'expectedRevision'].includes(key)) ||
          !Number.isSafeInteger(expected) || expected < 1) return fail(400, 'invalid_request', 'Request fields are invalid.', requestId);
      url.searchParams.set('revision', `eq.${expected}`);
      init = { ...init, method: 'PATCH', body: JSON.stringify({ data: requestBody.data, revision: expected + 1 }) };
    }
  }

  try {
    const response = await fetch(url, init);
    if (response.status === 409) return fail(409, 'revision_conflict', 'Workspace changed; reload before saving.', requestId);
    if (!response.ok) {
      logFailure(requestId, 'database', response.status);
      return fail(503, 'service_unavailable', 'Cloud service is temporarily unavailable.', requestId);
    }
    const rows = await response.json();
    if (request.method === 'GET') {
      if (!Array.isArray(rows) || rows.length > 1) return fail(503, 'invalid_database_response', 'Cloud service returned an invalid response.', requestId);
      const row = rows[0];
      return json(row ? { data: row.data, revision: Number(row.revision) } : { data: null, revision: null }, 200, requestId);
    }
    if (!Array.isArray(rows) || rows.length !== 1) return fail(409, 'revision_conflict', 'Workspace changed; reload before saving.', requestId);
    return json({ revision: Number(rows[0].revision) }, 200, requestId);
  } catch {
    logFailure(requestId, 'database_network', 503);
    return fail(503, 'service_unavailable', 'Cloud service is temporarily unavailable.', requestId);
  }
}
