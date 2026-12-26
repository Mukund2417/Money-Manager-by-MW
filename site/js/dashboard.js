'use strict';

// UI state is transient. Never persist account data or amount visibility here.
let calendarMonth='',weekStart=1,selectedDay='',balanceHidden=false,skippedSetup=false;
let undoRecord=null,setupDraft=null,cardPreferences=null;
const optionalCards={trend:'Monthly outlook',breakdown:'Category chart',weekly:'Daily spending',recent:'Recent transactions',budgets:'Monthly budgets',goals:'Savings goals'};
function cardKey(){return 'mw-dashboard-v1-'+user?.id;}
function cardEnabled(key){
 if(!cardPreferences){
  try{cardPreferences=JSON.parse(localStorage.getItem(cardKey()))||{};}catch{cardPreferences={};}
  if(typeof cardPreferences!=='object')cardPreferences={};
 }
 return cardPreferences[key]!==false;
}
function customizeDashboard(){
 const dialog=$('#customizeDialog');
 $('#cardChoices').innerHTML=Object.entries(optionalCards).map(([key,title])=>
  `<label><input type="checkbox" name="${key}" ${cardEnabled(key)?'checked':''}>${title}</label>`).join('');
 dialog.showModal();
}
function saveCardChoices(){
 cardPreferences=Object.fromEntries($$('#cardChoices input').map(el=>[el.name,el.checked]));
 try{localStorage.setItem(cardKey(),JSON.stringify(cardPreferences));}catch{toast('Layout saved for this session only.');}
 $('#customizeDialog').close();
 render();
 $('#customizeCards')?.focus({preventScroll:true});
}
function dashboardHeading(name){
 const first=(name||accountName()).trim().split(/\s+/)[0];
 const hour=Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',timeZone:accountZone,hourCycle:'h23'}).format(new Date()));
 const greeting=hour<12?'Good morning':hour<17?'Good afternoon':'Good evening';
 return `<div class="dashboard-heading"><span>${greeting}${first?', '+esc(first):''}</span>
  <button class="text-button" id="customizeCards" data-action="customize">
  <svg class="navicon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h6m4 0h8M3 17h11m4 0h3"/><circle cx="11" cy="7" r="2"/><circle cx="16" cy="17" r="2"/></svg>Customize</button></div>`;
}
function maskedForm(){
 return `<section class="card hidden-values"><h2>Amounts are hidden</h2><p>Show amounts to edit your financial details.</p><button data-action="toggle-balance">Show amounts</button></section>`;
}
function resetDashboard(newAccount=false){
 calendarMonth='';selectedDay='';weekStart=1;skippedSetup=false;
 if(newAccount)balanceHidden=false;
 undoRecord=null;setupDraft=null;cardPreferences=null;
}

// Budget in paise. First set aside the remaining allowance for today, then divide
// what is left across the other days. A cap never increases the available money.
function adaptiveDailyBudget(s, date=today(), profile=state.profile){
 const [year,mo,day]=date.split('-').map(Number);
 const daysAfterToday=new Date(year,mo,0).getDate()-day;
 const reserve=profile.savingsTarget;
 const available=Math.max(0,Math.round((s.balance-reserve)*100));
 const spent=Math.round(s.daily*100);
 const start=Math.max(0,Math.round((s.balance-reserve)*100)+spent);
 const cap=profile.dailyBudget?Math.round(profile.dailyBudget*100):Infinity;
 const limit=Math.min(cap,Math.floor(start/(daysAfterToday+1)));
 const remaining=limit-spent;
 const future=Math.max(0,available-Math.max(0,remaining));
 const perDay=daysAfterToday?Math.min(cap,Math.floor(future/daysAfterToday)):0;
 return {todayLimit:limit/100,remainingToday:remaining/100,available:available/100,reserve,
   daysAfterToday,perDayAfterToday:perDay/100};
}

function outlook(s,date=today()){
 const [year,mo,day]=date.split('-').map(Number);
 const first=new Date(Date.UTC(year,mo-2,1)).toISOString().slice(0,7);
 const lastDay=new Date(Date.UTC(year,mo-1,0)).getUTCDate();
 const cutoff=Math.min(day,lastDay);
 const baseline=state.transactions.filter(t=>t.type==='expense'&&t.date.startsWith(first)&&Number(t.date.slice(8))<=cutoff);
 const previous=sum(baseline.map(t=>t.amount));
 const elapsed=state.profile.openingDate.startsWith(date.slice(0,7))?
  Math.max(1,day-Number(state.profile.openingDate.slice(8))+1):day;
 const tracked=sum(s.expenses.filter(t=>t.date>=state.profile.openingDate).map(t=>t.amount));
 const daysLeft=new Date(Date.UTC(year,mo,0)).getUTCDate()-day;
 const projection=round(s.balance-tracked/elapsed*daysLeft);
 return {previous,cutoff,delta:round(s.spent-previous),projection,elapsed,daysLeft,
  label:new Date(first+'-01T12:00:00').toLocaleDateString('en-IN',{month:'short'})};
}
function outlookCard(s){
 const o=outlook(s);
 const direction=o.delta>0?'more':o.delta<0?'less':'the same';
 const comparison=!o.previous?'No expenses recorded in the comparison period.':
  (o.delta?`${money(Math.abs(o.delta))} ${direction}`:'Same spending')+` vs 1–${o.cutoff} ${o.label} (${money(o.previous)})`;
 return `<section class="card outlook"><h2>Monthly outlook</h2>
  <div class="outlook-block"><small>Spent so far</small><strong>${money(s.spent)}</strong><p>${comparison}</p></div>
  <div class="outlook-block"><small>${o.daysLeft?'Projected month-end balance':'Month-end balance'}</small>
   <strong class="${o.projection<0?'negative':''}">${money(o.projection)}</strong>
   <p>${o.daysLeft?`Based on the last ${o.elapsed} ${o.elapsed===1?'day':'days'} of recorded spending this month. Assumes the same pace and no new income.`:'Based on your recorded transactions.'}</p></div>
 </section>`;
}
function categoryChart(s){
 const title=heading('Spending by category','','<button class="text-button" data-action="nav-reports">Reports</button>');
 if(!s.spent)return `<section class="card distribution">${title}<div class="empty">Add an expense to see the breakdown.</div></section>`;
 const groups=Object.entries(s.group).sort((a,b)=>b[1]-a[1]);
 const top=groups.length>5?[...groups.slice(0,4),['Remaining categories',sum(groups.slice(4).map(([,v])=>v))]]:groups;
 let angle=0;
 const stops=top.map(([,value],i)=>{
  const start=angle;
  angle+=360*value/s.spent;
  return `var(--slice-${i}) ${start}deg ${angle}deg`;
 });
 const legend=top.map(([key,value],i)=>`<li><i class="legend-dot segment-${i}"></i>
  <span>${esc(key)}</span><b>${money(value)}</b><small>${Math.round(100*value/s.spent)}%</small></li>`).join('');
 return `<section class="card distribution">${title}<div class="category-visual">
  <div class="donut" aria-hidden="true" style="background:conic-gradient(${stops.join(',')})"><div><small>Spent</small><b>${money(s.spent)}</b></div></div>
  <ul class="legend">${legend}</ul></div></section>`;
}
function dashboard(s){
 const now=today(),current=now.slice(0,7),past=month<current,p=state.profile;
 const label=new Date(month+'-01T00:00:00').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
 if(month>current||past&&!s.tx.length){
  return `<section class="card empty-period"><h2>${month>current?'Month has not started yet':'No activity recorded'}</h2>
   <p>${month>current?'No expenses or transactions are available for':'No transactions were recorded in'} ${label}.</p>
   <button data-action="jump-current-month">Return to current month</button></section>`;
 }
 const fresh=!past&&revision===null&&!skippedSetup&&!state.transactions.length&&!state.recurring.length&&!state.budgets.length&&!state.goals.length&&
  !p.opening&&!p.cash&&!p.monthlyIncome&&!p.savingsTarget&&!p.dailyBudget&&!p.fixed;
 if(fresh&&balanceHidden)return maskedForm();
 if(fresh)return `<section class="card welcome" id="onboarding">
   <div class="eyebrow">Getting started</div>
   <h2>Welcome${p.name?', '+esc(p.name.split(' ')[0]):''}</h2>
   <p>Set a starting balance and a monthly savings reserve to see your daily allowance. You can update both in Profile.</p>
   <form id="startForm" class="stack">
    <div class="formgrid">
     ${field('Bank balance (₹)','opening','number','','step="0.01" placeholder="0" required')}
     ${field('Cash (₹)','cash','number','','step="0.01" min="0" placeholder="0"')}
     ${field('Monthly income plan (₹)','monthlyIncome','number','','step="0.01" min="0" placeholder="Optional"')}
     ${field('Savings reserve (₹)','savingsTarget','number','','step="0.01" min="0" placeholder="Optional"')}
    </div>
    <output id="startEstimate" aria-live="polite">Your allowance starts today. Planned income won’t increase your balance.</output>
    <div class="welcome-actions"><button class="primary">Set up my budget</button><button type="button" data-action="skip-setup">Skip for now</button></div>
   </form>
   <button type="button" class="text-button" data-action="nav-privacy">Restore a backup</button>
  </section>`;
 const budget=adaptiveDailyBudget(s);
 const over=budget.remainingToday<0;
 const hero=past?'':`<section class="allowance">
    <div class="allowance-label">${over?'Over today’s budget':'Left to spend today'}</div>
    <div class="hero-amount">${money(Math.abs(budget.remainingToday))}</div>
    <div class="spent-caption">${money(s.daily)} spent of ${money(budget.todayLimit)}</div>
    ${progress(s.daily,budget.todayLimit,'Daily allowance used')}
    <div class="forecast">${budget.daysAfterToday?
      `${money(budget.perDayAfterToday)} per day for the next ${budget.daysAfterToday} ${budget.daysAfterToday===1?'day':'days'}`:'Last day of this month'}</div>
    <details><summary>How it works</summary>
     <p>${money(budget.available)} available after your ${money(budget.reserve)} savings reserve. We allow for today’s remaining budget before splitting the rest over the remaining days.${p.dailyBudget?' Daily cap '+money(p.dailyBudget)+'.':''} Unpaid bills aren’t deducted automatically.</p>
    </details></section>`;
 const before=past&&month<p.openingDate.slice(0,7);
 const balanceValue=past?s.periodBalance:s.balance;
 const balance=`<section class="card balance-card">
   <div class="lineitem"><h2>${past?'Month-end balance':'Available balance'}</h2>
   </div>
   <div class="balance-value">${before?'—':balanceHidden?'••••••':money(balanceValue)}</div>
   <p>${before?'Before your opening date':balanceHidden?'Bank and cash balances hidden':`Bank ${money(past?s.periodBank:s.bank)} · Cash ${money(past?s.periodCash:s.cash)}`}</p>
   <dl class="flow"><div><dt>Income</dt><dd class="positive">+${money(s.income)}</dd></div><div><dt>Expenses</dt><dd>−${money(s.spent)}</dd></div><div><dt>Net flow</dt><dd class="${s.income<s.spent?'negative':'positive'}">${money(round(s.income-s.spent))}</dd></div></dl>
  </section>`;
 const recent=cardEnabled('recent')?`<section class="card recent">${heading('Recent transactions','', '<button data-action="nav-transactions" class="text-button">View all</button>')}
   ${s.tx.length?table(sorted(s.tx).slice(0,5),false):'<div class="empty">No transactions yet.</div><button data-action="add-transaction">Add transaction</button>'}</section>`:'';
 const pair=(className,...cards)=>cards.some(Boolean)?`<div class="${className}">${cards.filter(Boolean).join('')}</div>`:'';
 const weekly=cardEnabled('weekly')?`<section class="card daily-card" id="weekly">${weekPanel(s)}</section>`:'';
 const budgets=cardEnabled('budgets')?`<section class="card">${heading('Monthly budgets','','<button data-action="nav-budgets" class="text-button">Manage</button>')}${budgetRows(s)}</section>`:'';
 const goals=!past&&cardEnabled('goals')?`<section class="card">${heading('Savings goals','','<button data-action="nav-goals" class="text-button">Manage</button>')}
    ${state.goals.length?state.goals.slice(0,3).map(g=>`<div class="budgetrow"><div class="lineitem"><strong>${esc(g.name)}</strong><small>${money(g.saved)} / ${money(g.target)}</small></div>${progress(g.saved,g.target,'Savings progress')}</div>`).join(''):'<div class="empty">Create a savings goal to track your progress.</div>'}
   </section>`:'';
 return `<div class="overview">
   ${dashboardHeading(p.name)}
   ${pair('summary-grid',hero,balance)}
   ${past?'':reminderPanel()}
   ${pair('activity-grid',weekly,recent)}
   ${pair('plan-grid',!past&&cardEnabled('trend')&&outlookCard(s),cardEnabled('breakdown')&&categoryChart(s))}
   ${pair('plan-grid',budgets,goals)}</div>`;
}

function categoryBreakdown(s){
 if(!s.spent)return '';
 const rows=Object.entries(s.group).sort((a,b)=>b[1]-a[1]).map(([name,total])=>{
  const percentage=100*total/s.spent;
  const share=percentage<1?'<1%':Math.round(percentage)+'%';
  return `<div class="budgetrow"><div class="lineitem"><strong>${esc(name)}</strong>
    <small>${money(total)} · ${esc(share)}</small></div>${progress(total,s.spent,name)}</div>`;
 });
 return `<section class="card category-report"><h2>Spending by category</h2>${rows.join('')}</section>`;
}
function weekPanel(s){
 const [year,mo]=month.split('-').map(Number);
 const now=today();
 const days=month===now.slice(0,7)?Number(now.slice(8)):new Date(year,mo,0).getDate();
 const toDate=day=>month+'-'+String(day).padStart(2,'0');
 if(calendarMonth!==toDate(days)){
  calendarMonth=toDate(days);
  weekStart=Math.max(1,days-6);
  selectedDay=toDate(days);
 }
 const end=weekStart===1?(days-1)%7+1:Math.min(weekStart+6,days);
 const totals=Array.from({length:days+1},()=>0);
 for(const t of s.expenses)totals[Number(t.date.slice(8))]+=t.amount;
 const label=new Date(year,mo-1,1).toLocaleDateString('en-IN',{month:'short'});
 const max=Math.max(1,...totals.slice(weekStart,end+1));
 const bars=Array.from({length:end-weekStart+1},(_,i)=>{
  const day=weekStart+i,date=toDate(day),amount=totals[day];
  const weekday=new Date(year,mo-1,day).toLocaleDateString('en-IN',{weekday:'short'});
  return `<button type="button" class="daybar" data-daily-date="${date}" aria-label="${weekday} ${day} ${label}, ${money(amount)} spent" aria-pressed="${selectedDay===date}">
    <span>${weekday}</span><span class="daytrack"><i style="height:${amount?Math.max(3,100*amount/max):0}%"></i></span><b>${day}</b></button>`;
 }).join('');
 return `<div class="week-title"><h2>Daily spending</h2>
  <div class="week-chooser"><button aria-label="Previous week" data-week="-1" ${weekStart===1?'disabled':''}>‹</button>
  <span>${weekStart===end?end:weekStart+'–'+end} ${label}</span>
  <button aria-label="Next week" data-week="1" ${end===days?'disabled':''}>›</button></div></div>
  <div class="week-bars" role="group" aria-label="Expenses by day">${bars}</div>
  <div id="dailyDetail" class="daily-detail" aria-live="polite">${dayDetails(selectedDay)}</div>`;
}
function dayDetails(date){
 const expenses=sorted(state.transactions.filter(t=>t.type==='expense'&&t.date===date));
 const label=new Date(date+'T00:00:00').toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short'});
 return `<div class="lineitem day-total"><strong>${date===today()?'Today · ':''}${label}</strong><strong>${money(sum(expenses.map(t=>t.amount)))}</strong></div>
  ${expenses.length?table(expenses,false,false):'<div class="empty">No expenses recorded this day.</div>'}`;
}
function showDailyExpenses(date){
 selectedDay=date;
 $$('.daybar').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.dailyDate===date)));
 const panel=$('#dailyDetail');
 if(panel)panel.innerHTML=dayDetails(date);
}
function changeWeek(delta){
 const [year,mo]=month.split('-').map(Number);
 const days=month===today().slice(0,7)?Number(today().slice(8)):new Date(year,mo,0).getDate();
 const step=weekStart===1&&delta>0?(days-1)%7+1:delta*7;
 weekStart=Math.max(1,Math.min(Math.max(1,days-6),weekStart+step));
 selectedDay=month+'-'+String(weekStart===1?(days-1)%7+1:Math.min(days,weekStart+6)).padStart(2,'0');
 $('#weekly').innerHTML=weekPanel(stats());
 $('#weekly [aria-pressed="true"]')?.focus({preventScroll:true});
}
function startBudgetForm(){
 const form=$('#startForm');
 if(!form)return;
 function amounts(){
  const data=new FormData(form);
  return Object.fromEntries(['opening','cash','monthlyIncome','savingsTarget'].map(k=>[k,round(data.get(k)||0)]));
 }
 form.oninput=()=>{
  setupDraft=Object.fromEntries(['opening','cash','monthlyIncome','savingsTarget'].map(key=>[key,form.elements[key].value]));
  const p=amounts(),estimate=adaptiveDailyBudget({balance:p.opening+p.cash,daily:0},today(),p);
  $('#startEstimate').textContent=money(estimate.todayLimit)+' per day after savings, starting today.';
 };
 if(setupDraft){
  for(const [key,value] of Object.entries(setupDraft))form.elements[key].value=value;
  form.oninput();
 }
 form.onsubmit=async event=>{
  event.preventDefault();
  const p=amounts();
  if(await commit(n=>{Object.assign(n.profile,p,{openingDate:today()});},'Budget set up'))setupDraft=null;
 };
}
