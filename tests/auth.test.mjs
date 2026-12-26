import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = ['ledger.js', 'dashboard.js', 'app.js']
  .map(name => readFileSync(new URL('../site/js/' + name, import.meta.url), 'utf8')).join('\n');
const redirect = 'https://money.example.test/';

function element() {
  const classes = new Set();
  return {
    value: '', textContent: '', style: {}, open: false, required: false, disabled: false,
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
      toggle(name, active = !classes.has(name)) {
        if (active) classes.add(name);
        else classes.delete(name);
      }
    },
    addEventListener() {}, setAttribute() {}, focus() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    reportValidity() { return this.disabled || !this.required || !!this.value; }
  };
}

function app(auth = {}, fetchSettings) {
  const nodes = new Map();
  const get = selector => {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  };
  const form = get('#authForm');
  const fields = form.elements = {
    fullName: get('#fullName'), email: get('#email'), password: get('#passwordField'), confirmPassword: get('#confirmPassword')
  };
  fields.email.required = fields.password.required = true;
  fields.fullName.disabled = fields.confirmPassword.disabled = true;
  get('#fullNameLabel').classList.add('hidden');
  get('#googleOption').classList.add('hidden');
  form.reset = () => { for (const field of Object.values(fields)) field.value = ''; };
  form.reportValidity = () => Object.values(fields).every(field => field.reportValidity());
  const requests = [];
  const context = vm.createContext({
    window: { FINFLOW_CONFIG: { supabaseUrl: 'https://demo.example.test', supabaseKey: 'sb_publishable_test' } },
    location: new URL(redirect + '?code=ignore#discard'), URL, AbortSignal,
    document: {
      documentElement: { dataset: {} }, addEventListener() {},
      querySelector: get, querySelectorAll() { return []; }
    },
    localStorage: { getItem() { return null; }, setItem() {} },
    fetch: async (url, options) => {
      requests.push(String(url));
      if (fetchSettings) return fetchSettings(options);
      throw Error('Unexpected network request');
    },
    auth, setTimeout, clearTimeout
  });
  const run = code => vm.runInContext(code, context);
  run(source.replace(/\ninit\(\);\s*$/, '\n'));
  run('db={auth}');
  return { get, fields, run, requests };
}

function credentials(fields) {
  fields.email.value = 'demo@example.test';
  fields.password.value = fields.confirmPassword.value = 'test-only-password';
}

test('email signup requires a name and sends the trimmed name to Supabase', async () => {
  const calls = [];
  const { fields, get, run } = app({ signUp: async input => {
    calls.push(input);
    return { data: { session: null }, error: null };
  } });
  run("setAuthMode('signup')");
  assert.equal(fields.fullName.required, true);
  assert.equal(fields.fullName.disabled, false);
  assert.equal(get('#fullNameLabel').classList.contains('hidden'), false);
  credentials(fields);
  fields.fullName.value = '    ';
  await run("authAction('signup')");
  assert.equal(calls.length, 0);
  fields.fullName.value = '  Mira Patel  ';
  await run("authAction('signup')");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.data.full_name, 'Mira Patel');
  assert.equal(calls[0].options.emailRedirectTo, redirect);
  assert.equal(run('authMode'), 'signin');
  assert.equal(fields.email.value, 'demo@example.test');
  assert.equal(fields.password.value, '');
  assert.equal(fields.fullName.required, false);
  assert.equal(fields.fullName.disabled, true);
  assert.equal(get('#fullNameLabel').classList.contains('hidden'), true);
});

test('invalid credentials offer signup with the email retained and both passwords cleared', async () => {
  let attempts = 0;
  const { fields, get, run, requests } = app({ signInWithPassword: async () => {
    attempts++;
    return { error: { code: 'invalid_credentials', message: 'Invalid login credentials' } };
  } });
  run("setAuthMode('signin')");
  credentials(fields);
  await run("authAction('signin')");
  assert.equal(attempts, 1);
  assert.deepEqual(requests, [], 'No extra account lookup');
  assert.equal(get('#accountHelp').open, true);
  get('#createFromHelp').onclick();
  assert.equal(get('#accountHelp').open, false);
  assert.equal(run('authMode'), 'signup');
  assert.equal(fields.email.value, 'demo@example.test');
  assert.equal(fields.password.value, '');
  assert.equal(fields.confirmPassword.value, '');
});

test('retry stays on sign-in and unrelated errors do not suggest creating an account', async () => {
  let error = { code: 'invalid_credentials', message: 'Invalid login credentials' };
  const { fields, get, run } = app({ signInWithPassword: async () => ({ error }) });
  run("setAuthMode('signin')");
  credentials(fields);
  await run("authAction('signin')");
  assert.equal(get('#accountHelp').open, true);
  get('#retrySignIn').onclick();
  assert.equal(get('#accountHelp').open, false);
  assert.equal(run('authMode'), 'signin');
  credentials(fields);
  error = { code: 'over_request_rate_limit', message: 'Too many requests' };
  await run("authAction('signin')");
  assert.equal(get('#accountHelp').open, false);
  assert.ok(get('#authMsg').textContent);
});

test('Google sign-in is offered only for an explicitly enabled Supabase provider', async () => {
  let response = () => Response.json({ external: { google: true } });
  const { get, run, requests } = app({}, options => {
    assert.equal(options.headers.apikey, 'sb_publishable_test');
    return response();
  });
  const hidden = () => get('#googleOption').classList.contains('hidden');
  assert.equal(hidden(), true);
  await run('refreshGoogleProvider()');
  assert.deepEqual(requests, ['https://demo.example.test/auth/v1/settings']);
  assert.equal(hidden(), false);
  for (const unavailable of [
    () => Response.json({ external: { google: false } }),
    () => Response.json({ external: { google: 'true' } }),
    () => Response.json({}),
    () => Response.json({ external: { google: true } }, { status: 503 }),
    () => { throw Error('Offline'); }
  ]) {
    get('#googleOption').classList.remove('hidden');
    response = unavailable;
    await run('refreshGoogleProvider()');
    assert.equal(hidden(), true);
  }
});

test('Google OAuth works without email form fields and drops the callback query and fragment', async () => {
  for (const mode of ['signin', 'signup']) {
    const calls = [];
    const { run, get } = app({ signInWithOAuth: async input => {
      calls.push(input);
      return { data: { provider: 'google', url: 'https://example.test/oauth' }, error: null };
    } });
    run(`setAuthMode('${mode}')`);
    await get('#googleAuth').onclick();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].provider, 'google');
    assert.equal(calls[0].options.redirectTo, redirect);
  }
});

test('password reset needs only an email, with no account lookup', async () => {
  const calls = [];
  const { fields, run, requests } = app({ resetPasswordForEmail: async (email, options) => {
    calls.push({ email, redirectTo: options.redirectTo });
    return { data: {}, error: null };
  } });
  run("setAuthMode('signin')");
  fields.email.value = 'demo@example.test';
  await run("authAction('reset')");
  assert.deepEqual(calls, [{ email: 'demo@example.test', redirectTo: redirect }]);
  assert.deepEqual(requests, []);
});

test('a new workspace uses the account name and a saved profile keeps its custom name', async () => {
  const { run } = app();
  run("user={user_metadata:{full_name:'Mira Patel'}};apiRequest=async()=>({data:null,revision:null})");
  await run('loadCloud()');
  assert.equal(run('state.profile.name'), 'Mira Patel');
  run("user={user_metadata:{name:'Kai Chen'}}");
  await run('loadCloud()');
  assert.equal(run('state.profile.name'), 'Kai Chen');
  run("const saved=blank();saved.profile.name='Custom';apiRequest=async()=>({data:saved,revision:3})");
  await run('loadCloud()');
  assert.equal(run('state.profile.name'), 'Custom');
});

test('a late workspace response cannot replace a newer account’s profile or revision', async () => {
  const { run } = app();
  const loading = run(`
    let finishLoad;
    const previous=blank();
    previous.profile.name='First profile';
    apiRequest=()=>new Promise(resolve=>{finishLoad=resolve;});
    loadCloud()
  `);
  run("authEpoch++;state=blank();state.profile.name='Second profile';revision=5;finishLoad({data:previous,revision:1})");
  await loading;
  assert.equal(run('state.profile.name'), 'Second profile');
  assert.equal(run('revision'), 5);
});

test('a changed Supabase session blocks saving data to the wrong account', async () => {
  const { run, requests } = app({
    getSession: async () => ({ data: { session: { access_token: 'test-only', user: { id: 'second' } } } })
  });
  run("user={id:'first'}");
  await assert.rejects(run("apiRequest('POST',{data:blank()})"), /Account changed/);
  assert.deepEqual(requests, []);
});

test('sign out clears drafts, stale workspace content, filters and pending undo', async () => {
  const { get, run } = app({signOut: async () => ({error:null})});
  get('#editor').showModal();
  get('#fields').textContent = 'private draft';
  get('#sidebarUserEmail').textContent = 'sample@example.test';
  get('#content').textContent = 'transactions';
  run("user={id:'one'};view='transactions';filters.search='lunch';undoRecord={};state.profile.name='Sample';currentEditor={kind:'transaction'}");
  await run('signOut()');
  assert.equal(get('#editor').open, false);
  assert.equal(get('#shell').classList.contains('hidden'), true);
  for (const id of ['#fields','#sidebarUserEmail','#content']) assert.equal(get(id).textContent, '');
  assert.equal(run('filters.search+state.profile.name'), '');
  assert.equal(run('user===null && currentEditor===null && undoRecord===null'), true);
});

test('a failed workspace load offers a retry and keeps the sign-in form hidden', async () => {
  const { get, run } = app();
  run("apiRequest=async()=>{throw Error('Offline')}");
  await run("sessionChanged({user:{id:'one'}},'SIGNED_IN')");
  assert.equal(get('#setupMsg').textContent, 'Offline');
  assert.equal(get('#workspaceActions').classList.contains('hidden'), false);
  assert.equal(get('#authForm').classList.contains('hidden'), true);
  run('apiRequest=async()=>({data:null,revision:null})');
  await get('#workspaceRetry').onclick();
  assert.equal(get('#shell').classList.contains('hidden'), false);
  assert.equal(get('#workspaceActions').classList.contains('hidden'), true);
  assert.match(get('#content').innerHTML, /Set up my budget/);
});

test('a delayed response for an old account cannot populate the next account', async () => {
  const { get, run } = app();
  run("let finish;apiRequest=()=>new Promise(ok=>{finish=ok})");
  const delayed = run("sessionChanged({user:{id:'old'}},'SIGNED_IN')");
  run("apiRequest=async()=>({revision:null,data:null})");
  await run("sessionChanged({user:{id:'new',user_metadata:{full_name:'New User'}}},'SIGNED_IN')");
  run("finish({revision:9,data:{...blank(),profile:{...blank().profile,name:'Old User'}}})");
  await delayed;
  assert.equal(run('state.profile.name'), 'New User');
  assert.equal(run('revision'), null);
  assert.doesNotMatch(get('#content').innerHTML, /Old User/);
});

test('unfinished profile edits survive a section switch but are cleared on sign out', async () => {
  const { get, run } = app();
  const form=get('#profileForm');
  run("user={id:'demo'};state.profile.name='Saved name'");
  form.elements=Object.fromEntries(Object.entries(run('state.profile')).map(([key,value])=>[key,{value:String(value),name:key}]));
  run("navigate('settings')");
  form.elements.name.value='Unsaved name';
  form.oninput({target:form.elements.name});
  form.elements.name.value='';
  run("settingsTab='theme';render();settingsTab='profile';render()");
  assert.equal(form.elements.name.value,'Unsaved name');
  assert.equal(get('#profileDraftNote').hidden,false);
  assert.equal(run('state.profile.name'),'Saved name');
  await run("sessionChanged(null,'SIGNED_OUT')");
  assert.equal(run('profileDraft'),null);
});

test('password recovery keeps the dashboard closed and validates the repeated password', async () => {
  const updates=[];
  const { get, run }=app({
    updateUser:async input=>{updates.push(input);return {error:null};},
    signOut:async()=>({error:null})
  });
  await run("sessionChanged({user:{id:'recover'}},'PASSWORD_RECOVERY')");
  assert.equal(get('#recoveryDialog').open,true);
  assert.equal(get('#shell').classList.contains('hidden'),true);
  const form=get('#recoveryForm');
  form.reset=()=>{};
  form.elements={newPassword:{value:'example-only'},repeatPassword:{value:'mismatch'}};
  const submit=()=>form.onsubmit({preventDefault(){},target:form});
  await submit();
  assert.equal(updates.length,0);
  assert.match(get('#recoveryMessage').textContent,/match/);
  form.elements.repeatPassword.value=form.elements.newPassword.value;
  await submit();
  assert.equal(updates.length,1);
  assert.equal(get('#recoveryDialog').open,false);
  assert.equal(run('user'),null);
  assert.match(get('#authMsg').textContent,/Password updated/);
});
