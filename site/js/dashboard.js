'use strict';

// UI state is transient. Never persist account data or amount visibility here.
let calendarMonth='',weekStart=1,selectedDay='',balanceHidden=false,skippedSetup=false;
let undoRecord=null;
function resetDashboard(){
 calendarMonth='';selectedDay='';weekStart=1;balanceHidden=false;skippedSetup=false;
 undoRecord=null;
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

function dashboard(s){
 const now=today(),current=now.slice(0,7),past=month<current,p=state.profile;
 const label=new Date(month+'-01T00:00:00').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
 if(month>current||past&&!s.tx.length){
  return `<section class="card empty-period"><h2>${month>current?'Month has not started yet':'No activity recorded'}</h2>
   <p>${month>current?'No expenses or transactions are available for':'No transactions were recorded in'} ${label}.</p>
   <button data-action="jump-current-month">Return to current month</button></section>`;
 }
 const fresh=!past&&revision===null&&!skippedSetup&&!state.transactions.length&&!state.budgets.length&&!state.goals.length&&
  !p.opening&&!p.cash&&!p.monthlyIncome&&!p.savingsTarget&&!p.dailyBudget&&!p.fixed;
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
 const eye=balanceHidden?'M3 3l18 18M9 5a10 10 0 0 1 12 7l-2 3M5 6l-2 6s4 7 9 7c2 0 4-1 5-2':'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0';
 const balance=`<section class="card balance-card">
   <div class="lineitem"><h2>${past?'Month-end balance':'Available balance'}</h2>
    ${before?'':`<button class="eye" data-action="toggle-balance" aria-label="${balanceHidden?'Show':'Hide'} balance"><svg class="navicon" viewBox="0 0 24 24" aria-hidden="true"><path d="${eye}"/></svg></button>`}</div>
   <div class="balance-value">${before?'—':balanceHidden?'••••••':money(balanceValue)}</div>
   <p>${before?'Before your opening date':balanceHidden?'Bank and cash balances hidden':`Bank ${money(past?s.periodBank:s.bank)} · Cash ${money(past?s.periodCash:s.cash)}`}</p>
   <dl class="flow"><div><dt>Income</dt><dd class="positive">+${money(s.income)}</dd></div><div><dt>Expenses</dt><dd>−${money(s.spent)}</dd></div><div><dt>Net flow</dt><dd class="${s.income<s.spent?'negative':'positive'}">${money(round(s.income-s.spent))}</dd></div></dl>
  </section>`;
 const recent=`<section class="card recent">${heading('Recent transactions','', '<button data-action="nav-transactions" class="text-button">View all</button>')}
   ${s.tx.length?table(sorted(s.tx).slice(0,5),false):'<div class="empty">No transactions yet.</div><button data-action="add-transaction">Add transaction</button>'}</section>`;
 return `<div class="overview">
   <div class="summary-grid ${past?'historic':''}">${hero}${balance}</div>
   <div class="activity-grid"><section class="card daily-card" id="weekly">${weekPanel(s)}</section>${recent}</div>
   <div class="plan-grid"><section class="card">${heading('Monthly budgets','','<button data-action="nav-budgets" class="text-button">Manage</button>') }${budgetRows(s)}</section>
   <section class="card">${heading('Savings goals','','<button data-action="nav-goals" class="text-button">Manage</button>')}
    ${state.goals.length?state.goals.slice(0,3).map(g=>`<div class="budgetrow"><div class="lineitem"><strong>${esc(g.name)}</strong><small>${money(g.saved)} / ${money(g.target)}</small></div>${progress(g.saved,g.target,'Savings progress')}</div>`).join(''):'<div class="empty">Create a savings goal to track your progress.</div>'}
   </section></div></div>`;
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
  const p=amounts(),estimate=adaptiveDailyBudget({balance:p.opening+p.cash,daily:0},today(),p);
  $('#startEstimate').textContent=money(estimate.todayLimit)+' per day after savings, starting today.';
 };
 form.onsubmit=async event=>{
  event.preventDefault();
  const p=amounts();
  await commit(n=>{Object.assign(n.profile,p,{openingDate:today()});},'Budget set up');
 };
}
