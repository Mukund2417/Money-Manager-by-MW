import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = ['planning.js', 'ledger.js', 'dashboard.js', 'offline.js', 'security.js', 'reports.js', 'group-ledger.js', 'groups.js', 'app.js']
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
  run(`db={auth:{mfa:{
    getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal1',nextLevel:'aal1'}}),
    listFactors:async()=>({data:{totp:[]}})
  },...auth}}`);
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
  await new Promise(resolve=>setImmediate(resolve));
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

test('automatic retry keeps new records made on another device and uses the latest revision',async()=>{
  const {run}=app();
  run(`user={id:'demo'};revision=2;render=()=>{};toast=()=>{};
    const remote=copy(state);remote.profile.name='Other device';
    remote.goals=[{id:'trip',name:'Trip',target:800,saved:10,date:''}];
    const calls=[];
    apiRequest=async(method,body)=>{
      calls.push({method,body});
      if(calls.length===1)throw Object.assign(Error('stale'),{status:409});
      if(method==='GET')return {data:remote,revision:3};
      return {revision:4};
    }`);
  assert.equal(await run("commit(d=>{d.profile.cash=150})"),true);
  assert.equal(run("calls.map(c=>c.method).join()"),'PATCH,GET,PATCH');
  assert.equal(run('calls[2].body.expectedRevision'),3);
  assert.equal(run('revision'),4);
  assert.equal(run('state.goals[0].name'),'Trip');
  assert.equal(run('state.profile.name'),'Other device');
  assert.equal(run('state.profile.cash'),150);
});

test('conflicting edits require a choice and cancelling keeps the local draft',async()=>{
  const {run}=app();
  run(`user={id:'demo'};revision=2;render=()=>{};toast=()=>{};profileDraft={cash:'150'};
    const other=copy(state);other.profile.cash=300;other.profile.name='Mobile';
    let writes=0;apiRequest=async(method,body)=>{
      if(method==='GET')return {data:other,revision:3};
      if(body.expectedRevision===2)throw Object.assign(Error('stale'),{status:409});
      writes++;return {revision:4};
    };confirmAction=async()=>false`);
  assert.equal(await run("commit(d=>{d.profile.cash=150})"),false);
  assert.equal(run('profileDraft.cash'),'150');
  assert.equal(run('revision'),2);
  assert.equal(run('writes'),0);
  run('confirmAction=async()=>true');
  assert.equal(await run("commit(d=>{d.profile.cash=150})"),true);
  assert.equal(run('writes'),1);
  assert.equal(run('state.profile.name'),'Mobile');
  assert.equal(run('state.profile.cash'),150);
});

test('conflict resolution checks deletions and never silently replaces a whole workspace',async()=>{
  const {run}=app();
  run(`const before=blank();before.goals=[{id:'trip',name:'Trip',target:800,saved:10,date:''}];
    const newer=copy(before);newer.goals[0].saved=50;
    user={id:'demo'};revision=2;let prompted=false;
    apiRequest=async(method)=>{if(method==='GET')return {data:newer,revision:5};
      throw Object.assign(Error('stale'),{status:409});};
    confirmAction=async()=>{prompted=true;return false}`);
  assert.equal(run("mergeWorkspace(before,blank(),newer).conflicts.join()"),'goals');
  assert.equal(await run("commit(n=>Object.assign(n,blank()),'Clear',true)"),false);
  assert.equal(run('prompted'),true);
  assert.equal(run('revision'),2);
});

test('each password toggle works independently and password advice clears on switching modes',()=>{
  const {run,fields,get}=app();
  run("setAuthMode('signup')");
  get('#confirmToggle').onclick();
  assert.equal(fields.confirmPassword.type,'text');
  assert.equal(fields.password.type,'password');
  fields.password.oninput({target:{value:'password123'}});
  assert.match(get('#passwordHint').textContent,/Weak/);
  fields.password.oninput({target:{value:'Cedar Falcon 2026!'}});
  assert.match(get('#passwordHint').textContent,/Strong/);
  run("setAuthMode('signin')");
  assert.equal(fields.confirmPassword.type,'password');
  assert.equal(get('#passwordHint').textContent,'');
});

test('setup values survive a month switch and are removed on account change',async()=>{
  const {run,get}=app();
  run(`user={id:'demo'};window.FormData=class {constructor(form){this.el=form.elements}get(key){return this.el[key].value}};this.FormData=window.FormData`);
  const form=get('#startForm');
  form.elements=Object.fromEntries(['opening','cash','monthlyIncome','savingsTarget'].map(key=>[key,{value:''}]));
  run('render()');
  form.elements.opening.value='3250';
  form.oninput();
  form.elements.opening.value='';
  run('shiftMonth(-1);shiftMonth(1)');
  assert.equal(form.elements.opening.value,'3250');
  await run("sessionChanged(null,'SIGNED_OUT')");
  assert.equal(run('setupDraft'),null);
});

function factorAuth(){
 return {
  getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal1',nextLevel:'aal2'}}),
  listFactors:async()=>({data:{totp:[{id:'device',status:'verified'}]}}),
  challengeAndVerify:async({code,factorId})=>code==='123456'&&factorId==='device'?{data:{}}:{error:{message:'Incorrect code'}}
 };
}
test('MFA protects the workspace before any financial read and allows retry',async()=>{
 const {get,run}=app({mfa:factorAuth()});
 run('let reads=0;apiRequest=async()=>{reads++;return {data:null,revision:null}}');
 const opening=run("sessionChanged({user:{id:'test'}},'SIGNED_IN')");
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get('#protectionDialog').open,true);
 assert.equal(run('reads'),0);
 const form=get('#securityForm');
 form.elements={code:{value:'999999'}};
 await form.onsubmit({preventDefault(){}});
 assert.equal(get('#securityMessage').textContent,'Incorrect code');
 assert.equal(run('reads'),0);
 form.elements.code.value='123456';
 await form.onsubmit({preventDefault(){}});
 await opening;
 assert.equal(run('reads'),1);
 assert.equal(get('#protectionDialog').open,false);
});

test('canceling MFA signs out locally without opening the workspace',async()=>{
 let scope;
 const {get,run}=app({mfa:factorAuth(),signOut:async input=>{scope=input.scope;return {error:null};}});
 const opening=run("sessionChanged({user:{id:'test'}},'SIGNED_IN')");
 await new Promise(resolve=>setImmediate(resolve));
 get('#securityCancel').onclick();
 await opening;
 assert.equal(scope,'local');
 assert.equal(run('user'),null);
 assert.equal(get('#shell').classList.contains('hidden'),true);
});

test('a failed factor check blocks both password reset and financial data',async()=>{
 const {get,run}=app({mfa:{getAuthenticatorAssuranceLevel:async()=>({error:{message:'Factor unavailable'}})}});
 for(const event of ['SIGNED_IN','PASSWORD_RECOVERY']){
  await run(`sessionChanged({user:{id:'test'}},'${event}')`);
  assert.equal(get('#setupMsg').textContent,'Factor unavailable');
  assert.equal(get('#shell').classList.contains('hidden'),true);
  assert.equal(get('#recoveryDialog').open,false);
 }
});

test('switching workspaces preserves personal records and ignores group data after sign-out',async()=>{
 const {run,get}=app();
 run(`user={id:'demo'};state.profile.opening=100;const writes=[];
  localStorage.setItem=(key,value)=>writes.push([key,value]);
  let finishRequest;
  db.rpc=()=>({abortSignal:()=>new Promise(resolve=>{finishRequest=resolve})});
  navigate('groups')`);
 assert.equal(run('view'),'groups');
 assert.equal(run('writes.at(-1)[1]'),'groups');
 assert.equal(get('#periodNav').classList.contains('hidden'),true);
 assert.match(get('#content').innerHTML,/Loading groups/);
 run("navigate('home');finishRequest({data:[{title:'Private trip'}]})");
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(run('view'),'home');
 assert.equal(run('writes.at(-1)[1]'),'personal');
 assert.equal(run('stats().balance'),100);
 assert.doesNotMatch(get('#content').innerHTML,/Private trip/);
 run("navigate('groups');authEpoch++;clearWorkspaceUI();user=null;finishRequest({data:[{title:'Private trip'}]})");
 await new Promise(resolve=>setImmediate(resolve));
 assert.doesNotMatch(get('#content').innerHTML,/Private trip/);
 assert.equal(get('#groupFields').textContent,'');
});

test('group cards escape titles and keep hidden amounts out of the HTML',async()=>{
 const {run,get}=app();
 await run(`user={id:'demo'};view='groups';balanceHidden=true;
  db.rpc=()=>({abortSignal:async()=>({data:[{title:'<test>',kind:'trip',count:2,total:567800,balance:34000,id:'test'}]})});
  groupWorkspace.load()`);
 assert.match(get('#content').innerHTML,/&lt;test&gt;/);
 assert.doesNotMatch(get('#content').innerHTML,/<test>|5,678|340|To receive/);
 run('balanceHidden=false;render()');
 assert.match(get('#content').innerHTML,/5,678/);
});

test('group owners must confirm deletion and members only see Leave group',async()=>{
 const {run,get}=app();
 run(`
  user={id:'demo'};view='groups';
  const demoGroup={id:'trip',title:'Beach <break>',kind:'trip',revision:4,owner:false,me:'a',
   members:[{id:'a',name:'Alex',active:true},{id:'b',name:'Bina',active:true}],
   entries:[{id:'e',label:'Food',payer:'a',creator:'a',date:'2024-01-01',amount:100,shares:{a:50,b:50}}]};
  const calls=[];
  db.rpc=(name,args)=>({abortSignal:async()=>{
   calls.push({name,args});
   return {data:name==='finance_delete_group'?'trip':args.operation==='list'?[]:demoGroup};
  }});
  let click;
  $('#shell').addEventListener=(type,handler)=>{if(type==='click')click=handler};
  groupWorkspace.bind();
  const press=(group,id)=>click({target:{closest:()=>({dataset:{group,id}})}});
  globalThis.FormData=class extends Map{constructor(input){super([['confirmation',input.value]])}};
  const submit=value=>$('#groupForm').onsubmit({preventDefault(){},target:{value}});
  toast=message=>$('#toast').textContent=message;
 `);
 await run("groupWorkspace.load('trip')");
 run("press('tab','members')");
 assert.match(get('#content').innerHTML,/Leave group/);
 assert.doesNotMatch(get('#content').innerHTML,/Delete group/);
 run("press('delete-group')");
 assert.equal(get('#groupDialog').open,false);
 run("demoGroup.owner=true;render()");
 assert.match(get('#content').innerHTML,/data-group="delete-group"/);
 run("demoGroup.archived=true;render();press('delete-group')");
 assert.equal(get('#groupDialog').open,true);
 assert.match(get('#groupFields').innerHTML,/Beach &lt;break&gt;/);
 assert.match(get('#groupFields').innerHTML,/outstanding balances/);
 assert.equal(get('#groupSubmit').disabled,true);
 run("press('cancel')");
 assert.equal(get('#groupDialog').open,false);
 run("press('delete-group')");
 await run("submit('NO')");
 assert.equal(run("calls.some(c=>c.name==='finance_delete_group')"),false);
 const input=get('#groupFields [name=confirmation]');
 input.value='DELETE';input.oninput();
 assert.equal(get('#groupSubmit').disabled,false);
 await run("submit('DELETE')");
 assert.deepEqual(JSON.parse(run("JSON.stringify(calls.find(c=>c.name==='finance_delete_group').args)")),
  {target_group:'trip',expected_revision:4,confirmation:'DELETE'});
 assert.equal(get('#groupDialog').open,false);
 assert.match(get('#content').innerHTML,/No groups yet/);
 assert.equal(get('#toast').textContent,'Group deleted');
});
