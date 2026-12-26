import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = ['ledger.js', 'dashboard.js', 'app.js']
  .map(name => readFileSync(new URL('../site/js/' + name, import.meta.url), 'utf8')).join('\n');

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

test('daily allowance protects savings and leaves today’s unspent amount available', () => {
  const { run } = app();
  run('state.profile.savingsTarget=1000;state.profile.monthlyIncome=36000');
  const budget = run("adaptiveDailyBudget({balance:6800,daily:200},'2026-12-26')");
  assert.equal(budget.todayLimit, 1000);
  assert.equal(budget.remainingToday, 800);
  assert.equal(budget.perDayAfterToday, 1000);
  assert.equal(budget.daysAfterToday, 5);
  assert.equal(budget.available, 5800);
  const over = run("adaptiveDailyBudget({balance:5500,daily:1500},'2026-12-26')");
  assert.equal(over.remainingToday, -500);
  assert.equal(over.perDayAfterToday, 900);
});

test('allowance respects caps, leap day, exhausted reserves and fractional rupees', () => {
  const { run } = app();
  run('state.profile.dailyBudget=250');
  const capped = run("adaptiveDailyBudget({balance:3000,daily:220},'2024-02-28')");
  assert.equal(capped.remainingToday, 30);
  assert.equal(capped.daysAfterToday, 1);
  assert.equal(capped.perDayAfterToday, 250);
  const end = run("adaptiveDailyBudget({balance:33.31,daily:0},'2024-02-29')");
  assert.equal(end.remainingToday, 33.31);
  assert.equal(end.perDayAfterToday, 0);
  const small = run("adaptiveDailyBudget({balance:100,daily:0},'2024-02-27')");
  assert.equal(small.todayLimit, 33.33);
  assert.equal(small.perDayAfterToday, 33.33);
  run('state.profile.savingsTarget=5000');
  const exhausted = run("adaptiveDailyBudget({balance:2500,daily:500},'2024-02-27')");
  assert.equal(exhausted.perDayAfterToday, 0);
  assert.equal(exhausted.remainingToday, -500);
});

test('daily chart passes through a whole month in either direction without gaps or duplicates', () => {
  const { run } = app();
  run("month='2024-01'; $('#weekly [aria-pressed=\"true\"]').focus=()=>{}");
  const dates = html => Array.from(html.matchAll(/data-daily-date="2024-01-(\d+)"/g), match => Number(match[1]));
  const last = dates(run('weekPanel(stats())'));
  const all = [...last];
  for (let i=0; i<4; i++) all.unshift(...dates(run("changeWeek(-1);$('#weekly').innerHTML")));
  assert.deepEqual(all, Array.from({length:31}, (_, i) => i+1));
  const forward = dates(run("$('#weekly').innerHTML"));
  for (let i=0; i<4; i++) forward.push(...dates(run("changeWeek(1);$('#weekly').innerHTML")));
  assert.deepEqual(forward, all);
});

test('CSV matches the displayed period and filters, while full export includes older months', () => {
  const { run } = app();
  run(`month='2024-02';const row={date:'2024-02-01',description:'=Tea',amount:95,type:'expense',method:'UPI',account:'bank',category:'Food'};
    state.transactions=[row,{...row,description:'Tea with lunch',category:'Other'},{...row,description:'Tea in January',date:'2024-01-01'},{...row,description:'Coffee'}];
    filters={type:'expense',category:'Food',search:' tEa '};
    let exported='';download=(name,body)=>{exported=body};csv(true)`);
  assert.equal(run('matchingTransactions().length'), 1);
  assert.match(run('exported'), /"'=Tea"/);
  assert.doesNotMatch(run('exported'), /January|lunch|Coffee/);
  run('csv()');
  assert.match(run('exported'), /Tea in January/);
  assert.equal(run('exported').split('\r\n').length, 5);
});

test('reports sort category totals, escape labels and handle an empty month', () => {
  const { run } = app();
  const markup = run('categoryBreakdown({spent:100,group:{"<books>":30,Groceries:70}})');
  assert.ok(markup.indexOf('Groceries') < markup.indexOf('&lt;books&gt;'));
  assert.match(markup, /70%/);
  assert.doesNotMatch(markup, /<books>/);
  assert.equal(run('categoryBreakdown({spent:0})'), '');
});

test('resuming Home across New Year advances the current month and preserves history browsing', () => {
  const { run } = app();
  run(`user={id:'demo'};
    const find=document.querySelector;
    document.querySelector=s=>s==='#startForm'?null:find(s);
    localDate=()=>'2024-01-01';
    lastLocalDay='2023-12-31';month='2023-12';refreshHomeDate()`);
  assert.equal(run('month'),'2024-01');
  assert.equal(run('reportYear'),2024);
  run("lastLocalDay='2023-12-31';month='2023-11';refreshHomeDate()");
  assert.equal(run('month'),'2023-11');
});
