import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import pdfMake from 'pdfmake/build/pdfmake.min.js';
import fonts from 'pdfmake/build/vfs_fonts.js';

pdfMake.addVirtualFileSystem(fonts);

const source = ['planning.js', 'ledger.js', 'dashboard.js', 'offline.js', 'security.js', 'reports.js', 'group-ledger.js', 'groups.js', 'app.js']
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

test('the server and client share the same midnight in India, including leap dates', () => {
  const {run}=app();
  assert.equal(run("accountDate(new Date('2024-12-31T18:29:59Z'))"),'2024-12-31');
  assert.equal(run("accountDate(new Date('2024-12-31T18:30:00Z'))"),'2025-01-01');
  assert.equal(run("defaultEntryDate('2024-02','2024-03-01')"),'2024-02-29');
  assert.equal(run("defaultEntryDate('2025-01','2024-12-17')"),'2024-12-17');
  assert.equal(run("defaultEntryDate('2024-12','2024-12-17')"),'2024-12-17');
});

test('income and transfers reveal the saved date after crossing a year boundary', async () => {
  for(const type of ['income','transfer']){
    const {context,run}=app();
    run("state.profile.openingDate='2023-01-01';month='2024-01';currentEditor={kind:'transaction'}");
    context.form={type,description:'Bank entry',amount:'145',date:'2023-12-31',method:'Bank transfer',account:'bank'};
    await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
    assert.equal(run('month'),'2023-12');
    assert.equal(run('matchingTransactions()[0].type'),type);
    assert.equal(run('reportYear'),2023);
  }
});

test('history uses inclusive ranges, all-time search and amount, date and category order', () => {
  const {run}=app();
  run(`month='2024-01';const t={type:'expense',account:'bank',category:'Food',method:'UPI',description:'Lunch'};
    state.transactions=[{...t,id:'a',amount:20,date:'2023-12-31'},{...t,id:'b',category:'Other',amount:50,date:'2024-01-03'},{...t,id:'c',amount:30,date:'2024-02-01'}];
    filters.scope='all';filters.search='lunch';const ids=()=>matchingTransactions().map(t=>t.id).join('')`);
  assert.equal(run('ids()'),'cba');
  assert.equal(run("filters.sort='largest';ids()"),'bca');
  assert.equal(run("filters.sort='smallest';ids()"),'acb');
  assert.equal(run("filters.sort='oldest';ids()"),'abc');
  assert.equal(run("filters.sort='category';ids()"),'cab');
  assert.equal(run("Object.assign(filters,{sort:'newest',scope:'range',from:'2023-12-31',to:'2024-01-03'});ids()"),'ba');
  run("filterLedger()");
  assert.match(run("$('#ledger').innerHTML"),/history-date/);
  assert.equal(run("filters.from='2024-02-01';filterLedger();$('#exportMatches').disabled"),true);
  assert.match(run("$('#ledger').innerHTML"),/end date/);
  assert.equal(run("filters=defaultFilters();ids()"),'b');
});

test('duplicate prompt preserves the draft and can be explicitly overridden', async () => {
  const {context,run}=app();
  context.form={type:'expense',description:'Cafe tea',amount:61,date:run('today()'),method:'UPI',account:'bank',category:'Food & beverages'};
  run("currentEditor={kind:'transaction'};state.transactions=[{...form,id:'one'}];confirmAction=async()=>false");
  assert.equal(run("possibleDuplicate({...form,description:' CAFE   TEA '})"),true);
  assert.equal(run("possibleDuplicate({...form,id:'one'})"),false);
  assert.equal(run("possibleDuplicate({...form,amount:62})"),false);
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('state.transactions.length'),1);
  assert.equal(run("$('#dialogSave').disabled"),false);
  run('confirmAction=async()=>true');
  await run("$('#editForm').onsubmit({preventDefault(){},target:form})");
  assert.equal(run('state.transactions.length'),2);
});

test('swipe only accepts decisive horizontal gestures',()=>{
  const {run}=app();
  assert.equal(run('swipeAction(-95,3)'),'delete');
  assert.equal(run('swipeAction(98,4)'),'edit');
  assert.equal(run('swipeAction(44,3)'),'');
  assert.equal(run('swipeAction(-90,99)'),'');
});

test('global amount hiding covers the allowance explanation, ledger, reports, goals and profile',()=>{
  const {run}=app();
  run(`state.profile.opening=12345;state.profile.savingsTarget=1000;
    state.transactions=[{date:today(),type:'expense',description:'Lunch',amount:430,account:'bank',method:'UPI',category:'Food'}];
    state.goals=[{id:'1',target:20000,saved:3500,name:'Trip'}];balanceHidden=true`);
  for(const code of ['dashboard(stats())','reports()','goals()','budgets(stats())','historyTable(state.transactions)','settings()']){
    assert.doesNotMatch(run(code),/₹|12,345|11,915|value="12345"|3,500|20,000/);
  }
  assert.match(run("balanceHidden=false;dashboard(stats())"),/₹11,915/);
});

test('dashboard compares like periods and only projects the remainder after opening',()=>{
  const {run}=app();
  const info=run(`state.profile.openingDate='2024-01-05';state.profile.opening=1000;
   const tx=(date,amount)=>({type:'expense',amount,date,category:'Other',account:'bank'});
   state.transactions=[tx('2023-12-02',100),tx('2023-12-27',200),tx('2024-01-01',40),tx('2024-01-05',60)];
   outlook(stats(state,'2024-01'),'2024-01-10')`);
  assert.equal(info.previous,100);
  assert.equal(info.delta,0);
  assert.equal(info.elapsed,6);
  assert.equal(info.projection,730);
  assert.equal(run("outlook(stats(state,'2024-01'),'2024-01-31').projection"),940);
  assert.equal(run("[74,75,90,100,101].map(n=>budgetLevel(n)[0]).join(',')"),',watch,close,limit,limit');
});

test('a paginated history exports all matches and can reveal a record on a later page',()=>{
  const {run}=app();
  run(`month=today().slice(0,7);state.transactions=Array.from({length:53},(_,i)=>({
   id:String(i),date:today(),amount:10,type:'income',account:'bank',method:'UPI',category:'Income',description:'Entry '+i
  }));let text;download=(_,body)=>{text=body};filterLedger()`);
  assert.equal(run("$('#pageNumber').textContent"),'1 / 2');
  assert.equal(run("$('#ledger').innerHTML.match(/tx-income/g).length"),50);
  run("revealTransaction(today(),'0')");
  assert.equal(run("$('#pageNumber').textContent"),'2 / 2');
  assert.match(run("$('#ledger').innerHTML"),/>Entry 0</);
  run('csv(true)');
  assert.equal(run('text.split("\\r\\n").length'),54);
});

test('the saved dashboard layout is scoped to the account and cleared on sign out',()=>{
  const {run}=app();
  run(`const storage=new Map();localStorage.getItem=k=>storage.get(k);localStorage.setItem=(k,v)=>storage.set(k,v);
    user={id:'one'};localStorage.setItem(cardKey(),JSON.stringify({weekly:false,recent:true}));`);
  assert.equal(run("cardEnabled('weekly')"),false);
  assert.equal(run("cardEnabled('recent')"),true);
  run('balanceHidden=true;resetDashboard()');
  assert.equal(run('balanceHidden'),true);
  run("resetDashboard(true);user={id:'two'}");
  assert.equal(run("cardEnabled('weekly')"),true);
  assert.equal(run('balanceHidden'),false);
});

test('monthly and yearly schedules stay anchored across February and the new year',()=>{
 const {run}=app();
 run("const rule={frequency:'Monthly',start:'2024-01-31',next:'2024-01-31'}");
 for(const date of ['2024-02-29','2024-03-31','2024-04-30'])assert.equal(run('advanceRule(rule);rule.next'),date);
 run("rule.start=rule.next='2024-02-29';rule.frequency='Yearly'");
 for(const date of ['2025-02-28','2026-02-28','2027-02-28','2028-02-29'])assert.equal(run('advanceRule(rule);rule.next'),date);
 run("rule.start=rule.next='2024-12-28';rule.frequency='Weekly'");
 assert.equal(run('advanceRule(rule);rule.next'),'2025-01-04');
});

test('catch-up is idempotent, respects manual entries and leaves reminders for review',()=>{
 const {run}=app();
 run(`const rent={id:'rent',name:'Rent',type:'expense',amount:200,method:'UPI',account:'bank',category:'Other',
  frequency:'Monthly',start:'2024-12-31',next:'2024-12-31',active:true,automatic:true};
  state.recurring=[rent,{...rent,id:'reminder',automatic:false},{...rent,id:'paused',active:false}];
  const previous=copy(state)`);
 assert.equal(run("catchUp(state,'2025-02-28')"),3);
 assert.equal(run("catchUp(state,'2025-02-28')"),0);
 assert.equal(run('state.notifications.length'),3);
 assert.equal(run('rent.next'),'2025-03-31');
 assert.equal(run("state.transactions.map(t=>t.date).join(',')"),'2024-12-31,2025-01-31,2025-02-28');
 assert.equal(run("Object.keys(changedRecords(previous,state)).join(',')"),'transactions,recurring,notifications');
 run("state.transactions.push({...scheduledEntry(rent),id:'manual'})");
 assert.equal(run("catchUp(state,'2025-03-31')"),0);
 run("settleRule(state,rent,'skipped');validate(state)");
 assert.equal(run('state.transactions.length'),4);
 assert.equal(run('rent.next'),'2025-04-30');
 assert.equal(run("state.notifications.at(-1).status"),'skipped');
});

test('calendar totals, category comparison and note search use the selected month',()=>{
 const {run}=app();
 run(`month='2024-03';state.profile.openingDate='2024-01-01';state.categories.push({name:'Pets',id:'p'});
  const sample={id:'1',type:'expense',description:'Food',amount:30,date:'2024-03-03',method:'UPI',category:'Pets',account:'bank',note:'<litter>'};
  state.transactions=[sample,{...sample,id:'2',amount:10,date:'2024-02-29'}];validate(state);filters.search='litter'`);
 assert.equal(run("expenseCategories().includes('Pets')"),true);
 assert.match(run('monthlyInsights(stats())'),/Pets, up ₹20/);
 assert.match(run('monthlyInsights(stats())'),/2024-03-03, ₹30 spent/);
 assert.equal(run('matchingTransactions().length'),1);
 assert.match(run("dayDetails('2024-03-03')"),/&lt;litter&gt;/);
 assert.throws(()=>run("sample.note='x'.repeat(351);validate(state)"),/350/);
});

test('older exports get empty planning collections and monthly savings give an estimate',()=>{
 const {run}=app();
 assert.equal(run('delete state.recurring;delete state.categories;delete state.notifications;validate(state).recurring.length'),0);
 assert.match(run('goalForecast({target:100,saved:25,monthly:30})'),/Estimated .*₹30/);
 assert.equal(run('goalForecast({target:100,saved:100})'),'Target reached');
 assert.throws(()=>run("state.categories=[{id:'1',name:'a'},{id:'1',name:'b'}];validate(state)"),/categories/);
});

test('reports export the selected period, escape print text and exclude transfers from net',()=>{
 const {run}=app();
 run(`month='2024-12';reportYear=2024;
  const purchase={date:'2024-12-10',type:'expense',description:'<Tea>',category:'Food',method:'Cash',account:'cash',amount:45.25,note:'A & B'};
  state.transactions=[purchase,{...purchase,type:'income',category:'Income',amount:500},
   {...purchase,type:'transfer',amount:80},{...purchase,date:'2025-01-01',amount:2500,description:'Outside period'}];`);
 assert.equal(run('reportData().title'),'December 2024');
 assert.equal(run('reportData().values.join("|")'),'₹45.25|₹500|₹454.75|3');
 const paper=run('printableReport(reportData())');
 assert.match(paper,/&lt;Tea&gt;\s*A &amp; B/);
 assert.doesNotMatch(paper,/Outside period|<Tea>|<button/);
 assert.match(paper,/Cash to bank/);
 run("reportMode='year'");
 assert.equal(run('reportData().key'),'2024');
 assert.equal(run('reportData().sections[0].rows.length'),12);
 assert.equal(run('reportData().sections[0].rows[11].slice(1).join("|")'),'₹45.25|₹500|₹454.75|3');
 assert.equal(run('reportData().sections[0].rows[0][4]'),'0');
});

test('the bundled PDF engine produces empty, multi-page and annual files',async()=>{
 const {run}=app();
 for(const mode of ['empty','month','year']){
  if(mode==='month')run(`state.transactions=Array.from({length:35},(_,i)=>({
   date:month+'-01',type:'expense',description:'X'.repeat(108),category:'Other',method:'UPI',amount:i+1
  }))`);
  if(mode==='year')run("reportMode='year'");
  const definition=run('reportPdf(reportData())');
  const blob=await pdfMake.createPdf(definition).getBlob();
  assert.equal(blob.type,'application/pdf');
  const bytes=Buffer.from(await blob.arrayBuffer()).toString('latin1');
  assert.match(bytes,/^%PDF-/);
  assert.match(bytes,/%%EOF\s*$/);
  if(mode==='month')assert.ok(bytes.match(/\/Type \/Page\b/g).length>1);
 }
});

test('PDF download offers a working save action, clears its URL and discards stale results',async()=>{
 const {run,context}=app();
 const downloads=[],released=[],created=[];
 const status=context.document.querySelector('#reportExport');
 status.append=(...items)=>{status.items=items};
 context.document.createElement=()=>({click(){downloads.push(this.download)}});
 context.URL={createObjectURL:blob=>{created.push(blob);return 'blob:mock'},revokeObjectURL:url=>released.push(url)};
 context.pdf=pdfMake;
 run("month='2024-09';pdfLibrary=Promise.resolve(pdf)");
 await run('downloadReport({})');
 assert.deepEqual(downloads,['money-manager-2024-09.pdf']);
 assert.equal(created[0].type,'application/pdf');
 assert.equal(status.items[2].href,'blob:mock');
 assert.equal(status.items[2].target,'_blank');
 run('clearReportExport()');
 assert.deepEqual(released,['blob:mock']);
 await run('const pending=downloadReport({});authEpoch++;pending');
 assert.equal(created.length,1);
 run("balanceHidden=true;toast=()=>{};printReport()");
 await run('downloadReport({})');
 assert.equal(created.length,1);
});

test('Planner provides separate mobile schedule controls for due and paused entries',()=>{
 const {run}=app();
 run(`const rule={name:'<Phone>',next:today(),type:'expense',amount:300,frequency:'Monthly'};
  state.recurring=[{...rule,id:'due',active:true},{...rule,id:'paused',active:false}]`);
 const html=run('planningPage()');
 assert.match(html,/Manage &lt;Phone&gt;/);
 assert.match(html,/Due today/);
 assert.match(html,/Paused or complete/);
 assert.equal(html.match(/data-action="settle"/g).length,1);
 assert.equal(html.match(/data-action="edit-schedule"/g).length,2);
 assert.match(run('scheduleFields()'),/schedule-fields/);
});

test('Print prepares the selected report before opening the print dialog and explains the fallback',()=>{
 const {context,run}=app();
 let sheet='',printed=false;
 context.document.getElementById=()=>null;
 context.document.querySelector('#content').insertAdjacentHTML=(_,html)=>{sheet=html};
 context.window.print=()=>{assert.match(sheet,/December 2024/);printed=true};
 run("month='2024-12';printReport()");
 assert.equal(printed,true);
 delete context.window.print;
 run("let message='';toast=text=>message=text;printReport()");
 assert.match(run('message'),/Download PDF/);
});
