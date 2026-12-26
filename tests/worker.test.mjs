import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/api/workspace.js';

const userId = '91c8da9c-7d56-4a2a-8b26-a48ed6ff1090';
const env = {
  SUPABASE_URL: 'https://sample-project.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_value',
  IP_RATE_LIMITER: {
    idFromName: key => key,
    get: () => ({ fetch: async () => new Response(null, { status: 204 }) })
  }
};
const workspace = {
  version: 1,
  profile: { name: 'Synthetic', opening: 0, cash: 0, monthlyIncome: 0, fixed: 0, dailyBudget: 0, savingsTarget: 0, openingDate: '2026-12-01' },
  transactions: [{ id: 'synthetic-1', type: 'expense', description: 'Test only', amount: 12.34, date: '2026-12-12', category: 'Other', method: 'UPI', account: 'bank' }],
  budgets: [],
  goals: []
};

function request(method, { token = 'synthetic-user-token', body, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (token) requestHeaders.set('Authorization', `Bearer ${token}`);
  if (body !== undefined && !requestHeaders.has('Content-Type')) requestHeaders.set('Content-Type', 'application/json');
  return new Request('https://finflow.example/api/workspace', {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  });
}

async function run(req) {
  return onRequest({ request: req, env });
}

test('rejects missing authentication before querying the database', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => { throw new Error('fetch should not run'); };
  const response = await run(request('GET', { token: null }));
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, 'unauthorized');
});

test('GET verifies the user and derives the row filter from the verified identity', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    if (String(input).endsWith('/auth/v1/user')) return Response.json({ id: userId });
    return Response.json([{ data: workspace, revision: 7 }]);
  };
  const response = await run(request('GET'));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.revision, 7);
  assert.deepEqual(body.data, workspace);
  assert.match(calls[1].url, new RegExp(`user_id=eq\\.${userId}`));
  assert.equal(calls[1].init.headers.Authorization, 'Bearer synthetic-user-token');
  assert.equal(response.headers.get('Cache-Control'), 'no-store, private');
});

test('returns generic database errors without provider details', async t => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  t.after(() => { globalThis.fetch = originalFetch; console.warn = originalWarn; });
  const logs = [];
  console.warn = message => logs.push(String(message));
  globalThis.fetch = async input => {
    if (String(input).endsWith('/auth/v1/user')) return Response.json({ id: userId });
    return Response.json({ message: 'private connection string must not escape' }, { status: 500 });
  };
  const response = await run(request('GET'));
  const body = await response.text();
  assert.equal(response.status, 503);
  assert.doesNotMatch(body, /private connection string/);
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /synthetic-user-token|private connection string/);
});

test('POST assigns ownership from verified auth and never accepts client identity', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let inserted;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/auth/v1/user')) return Response.json({ id: userId });
    inserted = JSON.parse(init.body);
    return Response.json([{ revision: 1 }]);
  };
  const response = await run(request('POST', { body: { data: workspace } }));
  assert.equal(response.status, 200);
  assert.deepEqual(inserted, { user_id: userId, data: workspace, revision: 1 });
});

test('rejects malformed workspace and unauthorized fields', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let databaseCalls = 0;
  globalThis.fetch = async input => {
    if (String(input).endsWith('/auth/v1/user')) return Response.json({ id: userId });
    databaseCalls++;
    return Response.json([]);
  };
  const malformed = await run(request('POST', { body: { data: { ...workspace, transactions: [{ ...workspace.transactions[0], amount: -4 }] } } }));
  assert.equal(malformed.status, 400);
  const massAssigned = await run(request('POST', { body: { data: workspace, user_id: '11111111-1111-4111-8111-111111111111' } }));
  assert.equal(massAssigned.status, 400);
  assert.equal(databaseCalls, 0);
});

test('stores valid entry times and rejects malformed timestamps', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let saved;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/auth/v1/user')) return Response.json({ id: userId });
    saved = JSON.parse(init.body);
    return Response.json([{ revision: 1 }]);
  };
  const createdAt = '2026-12-12T09:30:00.000Z';
  const data = { ...workspace, transactions: [{ ...workspace.transactions[0], createdAt }] };
  assert.equal((await run(request('POST', { body: { data } }))).status, 200);
  assert.equal(saved.data.transactions[0].createdAt, createdAt);
  for (const invalid of ['not a time', '2026-02-30T09:30:00.000Z', null]) {
    const malformed = { ...data, transactions: [{ ...data.transactions[0], createdAt: invalid }] };
    assert.equal((await run(request('POST', { body: { data: malformed } }))).status, 400);
  }
});

test('allows earlier expenses while rejecting future dates and pre-opening income or transfers', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let saved;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/auth/v1/user')) return Response.json({ id: userId });
    saved = JSON.parse(init.body);
    return Response.json([{ revision: 2 }]);
  };
  const patch = (type, date) => run(request('PATCH', { body: {
    expectedRevision: 1,
    data: { ...workspace, transactions: [{ ...workspace.transactions[0], type, date }] }
  } }));
  assert.equal((await patch('expense', '2024-02-29')).status, 200);
  assert.equal(saved.data.transactions[0].date, '2024-02-29');
  for (const type of ['income', 'transfer']) assert.equal((await patch(type, '2024-02-29')).status, 400);
  for (const date of ['2024-02-30', '2999-12-31', '']) assert.equal((await patch('expense', date)).status, 400);
});

test('PATCH scopes revision updates and returns a conflict when no row matches', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let updateUrl;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/auth/v1/user')) return Response.json({ id: userId });
    updateUrl = String(input);
    assert.equal(init.method, 'PATCH');
    return Response.json([]);
  };
  const response = await run(request('PATCH', { body: { data: workspace, expectedRevision: 4 } }));
  assert.equal(response.status, 409);
  assert.match(updateUrl, /revision=eq\.4/);
  assert.match(updateUrl, new RegExp(`user_id=eq\\.${userId}`));
});

test('rejects unsupported methods, media types, and oversized bodies', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async input => String(input).endsWith('/auth/v1/user') ? Response.json({ id: userId }) : Response.json([]);
  assert.equal((await run(request('DELETE'))).status, 405);
  assert.equal((await run(request('POST', { headers: { 'Content-Type': 'text/plain' }, body: '{}' }))).status, 415);
  const oversized = new Request('https://finflow.example/api/workspace', {
    method: 'POST',
    headers: { Authorization: 'Bearer synthetic-user-token', 'Content-Type': 'application/json' },
    body: new Uint8Array(10 * 1024 * 1024 + 1)
  });
  assert.equal((await run(oversized)).status, 413);
});

test('record PATCH validates changed rows and passes the verified session to the revision RPC',async t=>{
 const original=globalThis.fetch;
 t.after(()=>{globalThis.fetch=original;});
 let writes=0;
 const changes={transactions:{remove:['old'],upsert:[{...workspace.transactions[0],note:'sample'}]},
  categories:{remove:[],upsert:[{id:'p',name:'Pets'}]}};
 globalThis.fetch=async (input,init)=>{
  if(String(input).endsWith('/auth/v1/user'))return Response.json({id:userId});
  writes++;
  assert.equal(String(input),env.SUPABASE_URL+'/rest/v1/rpc/finance_apply');
  assert.equal(init.headers.Authorization,'Bearer synthetic-user-token');
  assert.deepEqual(JSON.parse(init.body),{expected_revision:5,changes});
  return writes===1?Response.json(6):new Response(null,{status:409});
 };
 const patch=body=>run(request('PATCH',{body:{expectedRevision:5,...body}}));
 for(const invalid of [{changes,user_id:userId},{changes:{profile:{remove:[],upsert:[]}}},
  {changes:{transactions:{remove:['synthetic-1'],upsert:workspace.transactions}}},
  {changes:{transactions:{remove:[],upsert:[{...workspace.transactions[0],note:'x'.repeat(351)}]}}},
  {changes:{recurring:{remove:[],upsert:[{id:'bad'}]}}},{changes:{}}]){
   assert.equal((await patch(invalid)).status,400);
 }
 assert.equal(writes,0);
 assert.deepEqual(await (await patch({changes})).json(),{revision:6});
 assert.equal((await patch({changes})).status,409);
});
