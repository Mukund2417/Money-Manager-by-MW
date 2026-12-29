'use strict';

const recordSets=['transactions','budgets','goals','recurring','notifications','categories'];
function expenseCategories(data=state){
 return [...new Set([...categories,...(data.categories||[]).map(x=>x.name)])];
}
function validatePlans(data){
 for(const [key,max] of [['recurring',500],['notifications',2000],['categories',500]]){
  if(data[key]===undefined)data[key]=[];
  const rows=data[key];
  if(!Array.isArray(rows)||rows.length>max||rows.some(r=>!r||typeof r.id!=='string'||!r.id.trim()||r.id.length>120)||
    new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Invalid '+key+' in backup.');
 }
 const named=r=>typeof r.name==='string'&&r.name.trim()&&r.name.length<=120;
 if(!data.categories.every(named))throw Error('Enter a category name.');
 if(!data.recurring.every(r=>named(r)&&r.id.length<=90&&validDate(r.next)&&validDate(r.start)&&r.next>=r.start&&
  ['Once','Weekly','Monthly','Yearly'].includes(r.frequency)&&typeof r.automatic==='boolean'&&typeof r.active==='boolean'&&
  ['expense','income'].includes(r.type)&&typeof r.category==='string'&&r.category.length<=120&&methods.includes(r.method)&&
  ['bank','cash'].includes(r.account)&&typeof r.amount==='number'&&r.amount>0&&r.amount<=1e10&&round(r.amount)===r.amount&&
  (r.type==='expense'||!r.active||r.next>=data.profile.openingDate)))throw Error('Check the schedule, amount and opening date.');
 if(!data.notifications.every(n=>validDate(n.date)&&['recorded','skipped'].includes(n.status)&&typeof n.name==='string'&&n.name.length<=120))throw Error('Invalid reminders.');
 if(data.transactions.some(t=>t.note!==undefined&&(typeof t.note!=='string'||t.note.length>350)))throw Error('Notes can contain up to 350 characters.');
}
function changedRecords(base,next){
 const changes={};
 for(const key of recordSets){
  const before=new Map((base[key]||[]).map(item=>[item.id,item]));
  const upsert=[];
  for(const row of next[key]||[]){
   if(JSON.stringify(row)!==JSON.stringify(before.get(row.id)))upsert.push(row);
   before.delete(row.id);
  }
  if(upsert.length||before.size)changes[key]={upsert,remove:[...before.keys()]};
 }
 return changes;
}
function advanceRule(rule){
 if(rule.frequency==='Once'){rule.active=false;return;}
 const [year,month,day]=rule.next.split('-').map(Number);
 const [,anchorMonth,anchorDay]=rule.start.split('-').map(Number);
 if(rule.frequency==='Weekly'){
  rule.next=new Date(Date.UTC(year,month-1,day+7)).toISOString().slice(0,10);
  return;
 }
 const y=year+(rule.frequency==='Yearly'?1:0),m=rule.frequency==='Yearly'?anchorMonth:month+1;
 const last=new Date(Date.UTC(y,m,0)).getUTCDate();
 rule.next=new Date(Date.UTC(y,m-1,Math.min(anchorDay,last))).toISOString().slice(0,10);
}
const scheduleId=r=>'scheduled-'+r.id+'-'+r.next;
function scheduledEntry(r){
 return {id:scheduleId(r),type:r.type,amount:r.amount,date:r.next,account:r.account,category:r.category,
  description:r.name,method:r.method,createdAt:new Date().toISOString()};
}
function settleRule(data,r,status){
 const id=scheduleId(r);
 if(data.notifications.some(n=>n.id===id)){advanceRule(r);return;}
 if(status==='recorded'&&!data.transactions.some(t=>t.id===id))data.transactions.push(scheduledEntry(r));
 data.notifications.push({id,name:r.name,date:r.next,status});
 if(data.notifications.length>2000)data.notifications.shift();
 advanceRule(r);
}
function catchUp(data,now=today()){
 let count=0;
 for(const r of data.recurring){
  while(r.active&&r.automatic&&r.next<=now&&count<120){
   const item=scheduledEntry(r);
   // Leave a manually entered match for the user to reconcile in Planner.
   if(possibleDuplicate(item,data.transactions))break;
   settleRule(data,r,'recorded');count++;
  }
 }
 return count;
}
async function runSchedules(){
 if(!user||busy||!state.recurring?.some(r=>r.active&&r.automatic&&r.next<=today())||globalThis.navigator?.onLine===false)return;
 const next=copy(state),count=catchUp(next);
 if(count)await commit(n=>Object.assign(n,next),`Recorded ${count} scheduled ${count===1?'entry':'entries'}`);
}
function dueItems(){
 return state.recurring.filter(r=>r.active&&r.next<=localDate(7)).sort((a,b)=>a.next.localeCompare(b.next));
}
function reminderPanel(){
 const items=dueItems();
 if(!items.length)return '';
 const due=items.filter(r=>r.next<=today()).length;
 return `<section class="card upcoming lineitem"><div><h2>${due?due+' due now':'Coming up this week'}</h2>
  <p>${esc(items[0].name)} · ${money(items[0].amount)} · ${items[0].next}${items.length>1?' and '+(items.length-1)+' more':''}</p></div>
  <button data-action="nav-planner">Review</button></section>`;
}
function planningPage(){
 const list=[...state.recurring].sort((a,b)=>Number(b.active)-Number(a.active)||a.next.localeCompare(b.next));
 return `<section class="card planner">
  ${heading('Bills & recurring entries','See reminders seven days ahead. Automatic entries are recorded when you open the app online. No money is moved.','<button class="primary" data-action="add-schedule">New schedule</button>')}
  ${list.map(r=>{
   const due=r.active&&r.next<=today(),id=esc(r.id);
   const label=!r.active?'Paused or complete':r.next<today()?'Overdue':due?'Due today':r.next<=localDate(7)?'Upcoming':'Scheduled';
   return `<article class="schedule-row">
    <div class="schedule-title"><strong>${esc(r.name)}</strong><b>${money(r.amount)}</b></div>
    <p>${r.type==='income'?'Income':'Expense'} · ${esc(r.frequency)} · ${r.automatic?'Automatic entry':'Reminder only'}</p>
    <div class="lineitem schedule-details">
     <div class="schedule-date"><small class="${due?'negative':''}">${label}</small>
      <time datetime="${r.next}">${entryDay.format(new Date(r.next))}</time></div>
     <div class="inline-actions" role="group" aria-label="Manage ${esc(r.name)}">
      ${due?`<button class="primary" data-action="settle" data-id="${id}">Record</button><button data-action="skip-rule" data-id="${id}">Skip</button>`:''}
      <button data-action="edit-schedule" data-id="${id}">Edit</button>
      ${r.active?`<button data-action="pause-rule" data-id="${id}">Pause</button>`:''}
      <button class="negative" data-action="delete-schedule" data-id="${id}">Delete</button>
     </div></div></article>`;
  }).join('')||'<p class="empty">Add rent, a subscription or a recurring income to get started.</p>'}
 </section>
 <div class="plan-grid planner-lower">
  <section class="card">${heading('Expense categories','Use these in transactions, schedules and budgets.','<button data-action="add-category">Add category</button>')}
   ${state.categories.map(r=>`<div class="lineitem"><strong>${esc(r.name)}</strong><button class="text-button" data-action="delete-category" data-id="${esc(r.id)}">Remove</button></div>`).join('')||'<p>No custom categories yet.</p>'}</section>
  <section class="card">${heading('Recent reminders')}
   ${state.notifications.slice(-8).reverse().map(n=>`<div class="lineitem reminder-row"><strong>${esc(n.name)}</strong><small>${n.date} · ${n.status}</small></div>`).join('')||'<p>Recorded and skipped reminders appear here.</p>'}</section>
 </div>`;
}
function scheduleFields(r){
 const item=r||{name:'',amount:'',next:today(),frequency:'Monthly',type:'expense',method:'UPI',category:categories[0]};
 return `<div class="formgrid schedule-fields"><div class="wide">${field('Description','name','text',item.name,'required maxlength="120"')}</div>
  ${field('Amount (₹)','amount','number',item.amount,'required min="0.01" max="10000000000" step="0.01"')}
  ${selectField('Entry type','type',['expense','income'],item.type)}
  ${field('Next date (IST)','next','date',item.next,'required')}
  ${selectField('Frequency','frequency',['Once','Weekly','Monthly','Yearly'],item.frequency)}
  ${selectField('Expense category','category',[...new Set([...expenseCategories(),item.category].filter(v=>v!=='Income'))],item.category)}
  ${selectField('Payment method','method',methods,item.method)}
  <div class="wide">${selectField('When due','mode',['Remind me','Record automatically'],item.automatic?'Record automatically':'Remind me')}</div>
  <p class="wide">Saving activates the schedule. Automatic mode records past due dates too. It never sends money.</p></div>`;
}
function saveSchedule(n,id,val,num){
 const before=n.recurring.find(r=>r.id===id);
 const next=val('next'),frequency=val('frequency');
 const start=before?.next===next&&before.frequency===frequency?before.start:next;
 const rule={id,name:val('name'),amount:num('amount'),category:val('type')==='income'?'Income':val('category'),
   type:val('type'),frequency,start,next,method:val('method'),account:val('method')==='Cash'?'cash':'bank',
   automatic:val('mode')==='Record automatically',active:true};
 if(before)Object.assign(before,rule);else n.recurring.push(rule);
}
async function ruleAction(action,id){
 const r=state.recurring.find(r=>r.id===id);
 if(!r||!r.active)return;
 const due=r.next;
 if(action==='pause-rule')return commit(n=>{n.recurring.find(r=>r.id===id).active=false;},'Schedule paused');
 if(due>today())return;
 const skip=action==='skip-rule',duplicate=possibleDuplicate(scheduledEntry(r));
 if(!await confirmAction(skip?'Skip this occurrence?':duplicate?'Possible duplicate':'Record this entry?',
  `${r.name} · ${due} · ${money(r.amount)}. ${skip?'No transaction will be created.':duplicate?'A similar transaction exists. Add another?':'This only updates your records.'}`,skip?'Skip':'Record'))return;
 await commit(n=>{
  const rule=n.recurring.find(r=>r.id===id);
  if(!rule?.active||rule.next!==due)throw Error('Schedule changed. Review it again.');
  settleRule(n,rule,skip?'skipped':'recorded');
 },skip?'Occurrence skipped':'Entry recorded');
}
function monthlyInsights(s){
 if(!s.tx.length)return '';
 const groups=Object.entries(s.group).sort((a,b)=>b[1]-a[1]);
 const [year,mo]=month.split('-').map(Number);
 const prior=new Date(Date.UTC(year,mo-2,1)).toISOString().slice(0,7);
 const cutoff=month===today().slice(0,7)?Number(today().slice(8)):31;
 const previous=state.transactions.filter(t=>t.type==='expense'&&t.date.startsWith(prior)&&Number(t.date.slice(8))<=cutoff);
 const totals=new Map(),byDay=new Map();
 for(const t of previous)totals.set(t.category,round((totals.get(t.category)||0)+t.amount));
 for(const t of s.expenses)byDay.set(t.date,round((byDay.get(t.date)||0)+t.amount));
 const biggest=groups.map(([k,v])=>[k,round(v-(totals.get(k)||0))]).sort((a,b)=>b[1]-a[1])[0];
 const days=new Date(year,mo,0).getDate(),offset=(new Date(year,mo-1,1).getDay()+6)%7;
 const labels=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
 return `<section class="card monthly-insights"><h2>Spending insights</h2>
  ${groups.length?`<p><strong>${esc(groups[0][0])}</strong> leads at ${money(groups[0][1])} · ${Math.round(100*groups[0][1]/s.spent)}% of expenses.</p>`:''}
  ${previous.length&&biggest?.[1]>0?`<p>Largest increase vs the same period last month · ${esc(biggest[0])}, up ${money(biggest[1])}.</p>`:''}
  <p>${byDay.size} spending days${byDay.size?' · '+money(s.spent/byDay.size)+' per spending day':''}.</p>
  <div class="spending-calendar">${labels.map(label=>`<small>${label}</small>`).join('')}
   ${Array.from({length:days},(_,i)=>{
    const date=month+'-'+String(i+1).padStart(2,'0'),amount=byDay.get(date);
    return `<button type="button" data-action="calendar-day" data-date="${date}" aria-label="${date}, ${money(amount||0)} spent"
      ${i===0?'style="grid-column-start:'+(offset+1)+'"':''} ${date>today()?'disabled':''} class="${amount?'has-spend':''}">
      <strong>${i+1}</strong><small>${amount?money(amount):'–'}</small></button>`;
   }).join('')}</div><div id="calendarDetails" aria-live="polite"></div>
 </section>`;
}
function goalForecast(g){
 if(g.saved>=g.target)return 'Target reached';
 if(!g.monthly)return '';
 const periods=Math.ceil((g.target-g.saved)/g.monthly);
 if(periods>1200)return 'More than 100 years at the planned pace';
 const [year,mo]=today().split('-').map(Number);
 const date=new Date(year,mo-1+periods,1).toLocaleDateString('en-IN',{month:'short',year:'numeric'});
 return `Estimated ${date} at ${money(g.monthly)} / month`;
}
