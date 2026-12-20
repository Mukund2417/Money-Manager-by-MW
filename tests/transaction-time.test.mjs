import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../site/app.js', import.meta.url), 'utf8');

function app() {
  const elements = new Map();
  const element = () => ({
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, close() {}, setAttribute() {}
  });
  const document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, element());
      return elements.get(selector);
    },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({
    document, window: { FINFLOW_CONFIG: {} },
    localStorage: { getItem() { return null; }, setItem() {} },
    FormData: class { constructor(values) { this.values = values; } get(key) { return this.values[key] ?? null; } },
    setTimeout, clearTimeout
  });
  vm.runInContext(source.replace(/\ninit\(\);\s*$/, '\n'), context);
  vm.runInContext('commit=async change=>{const next=copy(state);change(next);state=validate(next);return true}', context);
  return { context, run: code => vm.runInContext(code, context) };
}

test('new expenses record their entry time and edits preserve it', async () => {
  const { context, run } = app();
  context.form = { type: 'expense', description: 'Lunch', amount: '120', date: run('today()'), category: 'Food & beverages', method: 'UPI', account: 'bank' };
  run("currentEditor={kind:'transaction',id:null}");
  const before = Date.now();
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  const created = JSON.parse(run('JSON.stringify(state.transactions[0])'));
  assert.ok(Date.parse(created.createdAt) >= before && Date.parse(created.createdAt) <= Date.now());
  context.recordId = created.id;
  context.form.description = 'Lunch edited';
  run("currentEditor={kind:'transaction',id:recordId}");
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('state.transactions[0].createdAt'), created.createdAt);
  assert.equal(run('state.transactions[0].description'), 'Lunch edited');
});

test('dates show local entry time and legacy records remain without a time', async () => {
  const { context, run } = app();
  context.transaction = { id: 'old', type: 'expense', description: 'Tea', amount: 20, date: run('today()'), category: 'Other', method: 'UPI', account: 'bank' };
  run('state.transactions=[transaction]');
  assert.match(run('table([transaction])'), /Time not recorded/);
  context.form = { ...context.transaction };
  run("currentEditor={kind:'transaction',id:'old'}");
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('state.transactions[0].createdAt'), undefined);
  context.transaction.createdAt = new Date().toISOString();
  assert.match(run('table([transaction])'), /<td>\d{4}-\d{2}-\d{2}<small class="transaction-time"><time datetime=/);
  assert.match(run('table([transaction],false,false)'), /<time datetime=/);
  context.transaction.date = '2000-01-01';
  assert.match(run('recordedTime(transaction)'), /Added .*\d{4}/);
});

test('a missed December expense opens December in the ledger and appears in that day’s spending', async () => {
  const { context, run } = app();
  run(`state.profile.openingDate='2023-01-01';state.profile.opening=1000;
       month='2024-01';filters.search='irrelevant';filters.type='income';filters.category='Travel';
       currentEditor={kind:'transaction',id:null}`);
  context.form = { type: 'expense', description: 'Dinner', amount: '180', date: '2023-12-31', category: 'Other', method: 'UPI', account: 'bank' };
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('view'), 'transactions');
  assert.equal(run('reportYear'), 2023);
  assert.equal(run("$('#month').value"), '2023-12');
  assert.equal(run('stats().spent'), 180);
  assert.equal(run('stats().periodBalance'), 820);
  assert.equal(run('stats().balance'), 820);
  assert.equal(run("stats(state,'2024-01').spent"), 0);
  assert.equal(run('stats().daily'), 0);
  assert.match(run("$('#ledger').innerHTML"), /Dinner.*2023-12-31.*Added /);
  run("showDailyExpenses('2023-12-31')");
  assert.match(run("$('#dailyDetail').innerHTML"), /Dinner/);
  run("showDailyExpenses('2023-12-30')");
  assert.doesNotMatch(run("$('#dailyDetail').innerHTML"), /Dinner/);
  const createdAt = run('state.transactions[0].createdAt');
  run('currentEditor.id=state.transactions[0].id');
  context.form.date = '2024-01-01';
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('month'), '2024-01');
  assert.equal(run('state.transactions[0].createdAt'), createdAt);
  assert.equal(run('state.transactions.length'), 1);
  assert.equal(run("stats(state,'2023-12').spent"), 0);
  assert.equal(run('stats().spent'), 180);
});

test('expenses before the opening balance count only in spending and never deduct twice', async () => {
  const { context, run } = app();
  run(`state.profile.openingDate='2024-03-01';state.profile.opening=1000;state.profile.cash=500;
       currentEditor={kind:'transaction',id:null}`);
  context.form = { type: 'expense', description: 'Books', amount: '120', date: '2024-02-29', category: 'Other', method: 'Cash', account: 'cash' };
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('stats().spent'), 120);
  assert.equal(run('stats().balance'), 1500);
  assert.equal(run('state.profile.openingDate'), '2024-03-01');
  assert.equal(run("stats(state,'2024-03').periodBalance"), 1500);
  assert.match(run('dashboard(stats())'), /Before your opening date/);
  assert.throws(() => run("validate({...state,transactions:[{...state.transactions[0],date:localDate(1)}]})"));
  assert.throws(() => run("validate({...state,transactions:[{...state.transactions[0],date:'2024-02-30'}]})"));
});

test('a failed save leaves the active month and the open editor alone', async () => {
  const { context, run } = app();
  run("month='2024-07';currentEditor={kind:'transaction'};commit=async()=>false;$('#editor').close=()=>{throw Error('unexpected close')}");
  context.form = { type: 'expense', date: '2024-06-30' };
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('month'), '2024-07');
  assert.equal(run('view'), 'home');
});
