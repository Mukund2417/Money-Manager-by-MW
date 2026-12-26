'use strict';

// A single set of rows backs the ledger, monthly report, home and daily details.
function ledgerIcon(name) {
  const paths = {
    add: 'M5 12h14M12 5v14',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6',
    edit: 'm14 6 4 4M4 20l4-1L21 6l-4-4L4 15l-1 5Z',
    delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    income: 'M19 5 5 19M5 6v13h13',
    transfer: 'M3 7h18l-4-4m4 14H3l4 4',
    food: 'M4 3v5c0 4 6 4 6 0V3M7 3v18M19 3c-3 1-5 5-5 10h5m0-10v18',
    shopping: 'M5 7h14l2 14H3ZM9 9V6a3 3 0 1 1 6 0v3',
    transport: 'M4 11l2-6h12l2 6v8h-3v-2H7v2H4ZM4 11h16M7 14h1m8 0h1',
    home: 'M3 11l9-8 9 8m-2-2v12h-5v-7h-4v7H5V9',
    health: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',
    expense: 'M5 19 19 5M6 5h13v13'
  };
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}

function transactionRow(t, actions, includeDate, grouped = false) {
  const iconByCategory = {
    'Food & beverages': 'food', Groceries: 'shopping', Shopping: 'shopping',
    'Travel & petrol': 'transport', 'Rent & electricity': 'home', Healthcare: 'health'
  };
  const icon = t.type === 'expense' && Object.hasOwn(iconByCategory, t.category)
    ? iconByCategory[t.category] : t.type;
  const sign = t.type === 'income' ? '+' : t.type === 'expense' ? '−' : '';
  const source = t.account === 'bank' ? 'Bank' : 'Cash';
  const account = t.type === 'transfer'
    ? (t.account === 'bank' ? 'Bank → Cash' : 'Cash → Bank')
    : (t.method === source ? source : `${esc(t.method)} · ${source}`);
  const controls = actions ? `<td class="tx-controls"><div>
    <button type="button" aria-label="Edit ${esc(t.description)}" title="Edit" data-action="edit-transaction" data-id="${esc(t.id)}">${ledgerIcon('edit')}</button>
    <button type="button" aria-label="Delete ${esc(t.description)}" title="Delete" data-action="delete-transaction" data-id="${esc(t.id)}">${ledgerIcon('delete')}</button>
  </div></td>` : '';
  const date = !includeDate ? '' : grouped
    ? `<td data-date="${esc(t.date)}">${recordedTime(t)}</td>`
    : `<td>${esc(t.date)}${recordedTime(t)}</td>`;
  const category = esc(t.category);
  const detail = `<span class="tx-short-category">${category} · </span>${account}`;
  const title = `<strong>${esc(t.description)}</strong>${t.note?`<small class="record-note">${esc(t.note)}</small>`:''}<small>${detail}</small>${includeDate ? '' : recordedTime(t)}`;
  return `<tr class="tx-${t.type}">
    <td><div class="tx-item"><span class="tx-icon">${ledgerIcon(icon)}</span><div>${title}</div></div></td>${date}
    <td class="tx-category">${category}</td>
    <td class="tx-amount">${sign}${money(t.amount)}</td>${controls}
  </tr>`;
}

function table(tx, actions = true, includeDate = true, grouped = '') {
  if (!tx.length) return '<div class="empty">No transactions to display.</div>';
  return `<div class="tx-list"><table class="tx-table${includeDate ? ' tx-dated' : ''}${actions ? ' tx-editable' : ''}${grouped ? ' tx-grouped' : ''}" aria-label="Transactions">
    <thead><tr><th scope="col">Transaction</th>${includeDate ? `<th scope="col">${grouped ? 'Recorded' : 'Date'}</th>` : ''}
    <th scope="col" class="tx-category">Category</th><th scope="col" class="tx-amount">Amount</th>
    ${actions ? '<th scope="col" class="tx-controls">Actions</th>' : ''}</tr></thead>
    <tbody>${grouped || tx.map(t => transactionRow(t, actions, includeDate)).join('')}</tbody>
  </table></div>`;
}

const historyPageSize=50;
let historyPage=1;
function defaultFilters(){
  return {search:'',type:'all',category:'all',scope:'month',from:'',to:'',sort:'newest'};
}
function possibleDuplicate(candidate,transactions=state.transactions){
  const normalized = value => value.trim().replace(/\s+/g,' ').toLowerCase();
  return transactions.some(t => t.id !== candidate.id && t.date === candidate.date &&
    t.type === candidate.type && t.account === candidate.account && t.amount === candidate.amount &&
    normalized(t.description) === normalized(candidate.description));
}
function historyPeriod(){
  if(filters.scope==='all')return 'All dates';
  if(filters.scope==='range')return 'Custom dates';
  return new Date(month+'-01T00:00:00').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
}
function transactions() {
  const choices = new Set([...expenseCategories(),'Income','Transfer',...state.transactions.map(t=>t.category)]);
  if(filters.category!=='all')choices.add(filters.category);
  const select=(id,label,items,value)=>`<select id="${id}" aria-label="${label}">${items.map(([key,text])=>
    `<option value="${key}" ${key===value?'selected':''}>${text}</option>`).join('')}</select>`;
  return `<section class="card ledger-card">
    <div class="ledger-tools"><h2>${historyPeriod()}</h2>
     <button class="primary" data-action="add-transaction">${ledgerIcon('add')} Add transaction</button>
    </div>
    <div class="history-period" role="group" aria-label="History period">
      ${[['month','Month'],['all','All dates'],['range','Date range']].map(([key,label])=>
       `<button type="button" data-scope="${key}" aria-pressed="${(filters.scope||'month')===key}">${label}</button>`).join('')}
    </div>
    ${filters.scope==='range'?`<div class="date-range">
     <label>From<input type="date" id="fromDate" max="${today()}" value="${esc(filters.from)}"></label>
     <label>To<input type="date" id="toDate" max="${today()}" value="${esc(filters.to)}"></label>
    </div>`:''}
    <div class="ledger-filters">
      <label>${ledgerIcon('search')}<input id="search" type="search" aria-label="Search transactions" placeholder="Search transactions" value="${esc(filters.search)}"></label>
      ${select('typeFilter','Transaction type',[['all','All types'],['income','Income'],['expense','Expense'],['transfer','Transfer']],filters.type)}
      <select id="categoryFilter" aria-label="Category"><option value="all">All categories</option>${options([...choices],filters.category)}</select>
      ${select('orderFilter','Sort transactions',[['newest','Newest first'],['oldest','Oldest first'],['largest','Highest amount'],['smallest','Lowest amount'],['category','Category A–Z']],filters.sort)}
    </div>
    <div class="ledger-summary">
      <span id="ledgerCount" role="status"></span>
      <button type="button" id="clearFilters" hidden>Clear filters</button>
      <button type="button" data-action="csv-filtered" id="exportMatches" disabled>${ledgerIcon('download')}<span>Export CSV</span></button>
    </div>
    <div id="ledger"></div>
    <nav id="historyPager" aria-label="Transaction pages" hidden>
      <button id="olderPage" type="button">Previous</button>
      <span id="pageNumber" aria-live="polite"></span>
      <button id="newerPage" type="button">Next</button>
    </nav>
  </section>`;
}
function inHistoryPeriod(date){
  if(filters.scope==='all')return true;
  if(filters.scope==='range')return (!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to);
  return date.slice(0,7)===month;
}
function matchingTransactions(){
  const term=filters.search.trim().toLowerCase();
  const rows=sorted(state.transactions.filter(t=>
    inHistoryPeriod(t.date) &&
    (filters.type==='all'||t.type===filters.type) &&
    (filters.category==='all'||t.category===filters.category) &&
    (!term||`${t.description} ${t.category} ${t.method} ${t.account} ${t.date} ${t.note||''}`.toLowerCase().includes(term))
  ));
  switch(filters.sort){
    case 'oldest': return rows.reverse();
    case 'largest': return rows.sort((a,b)=>b.amount-a.amount);
    case 'smallest': return rows.sort((a,b)=>a.amount-b.amount);
    case 'category': return rows.sort((a,b)=>a.category.localeCompare(b.category));
    default: return rows;
  }
}
function historyTable(rows){
  if(['largest','smallest','category'].includes(filters.sort))return table(rows);
  const now=today(),yesterday=localDate(-1);
  let previous='';
  const contents=rows.map(t=>{
    let label='';
    if(previous!==t.date){
      previous=t.date;
      const date=new Date(t.date+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
      const title=t.date===now?'Today · ':t.date===yesterday?'Yesterday · ':'';
      label=`<tr class="history-date"><th colspan="5">${title}${date}</th></tr>`;
    }
    return label+transactionRow(t,true,true,true);
  }).join('');
  return table(rows,true,true,contents);
}
function bindLedger(){
  for(const [selector,key] of [['#typeFilter','type'],['#categoryFilter','category'],['#orderFilter','sort'],['#fromDate','from'],['#toDate','to']]){
    const field=$(selector);
    if(field)field.onchange=()=>{filters[key]=field.value;filterLedger();};
  }
  $('#search').oninput=e=>{filters.search=e.target.value;filterLedger();};
  for(const button of $$('#content [data-scope]'))button.onclick=()=>{
    historyPage=1;
    filters.scope=button.dataset.scope;
    render();
    $('#content [aria-pressed="true"][data-scope]')?.focus({preventScroll:true});
  };
  $('#clearFilters').onclick=()=>{
    historyPage=1;
    filters=defaultFilters();
    render();
    $('#search').focus();
  };
  bindRowSwipes($('#ledger'));
  for(const [selector,offset] of [['#olderPage',-1],['#newerPage',1]]){
    $(selector).onclick=()=>{
      filterLedger(historyPage+offset);
      $('#ledger').scrollIntoView({block:'start'});
      $('#ledger [data-action="edit-transaction"]')?.focus({preventScroll:true});
    };
  }
  filterLedger(historyPage);
}
function filterLedger(page=1){
  const invalid=filters.scope==='range'&&filters.from&&filters.to&&filters.from>filters.to;
  const rows=matchingTransactions();
  const pages=Math.max(1,Math.ceil(rows.length/historyPageSize));
  historyPage=Math.min(pages,Math.max(1,page));
  const offset=(historyPage-1)*historyPageSize;
  $('#historyPager').hidden=pages===1;
  $('#pageNumber').textContent=`${historyPage} / ${pages}`;
  $('#olderPage').disabled=historyPage===1;
  $('#newerPage').disabled=historyPage===pages;
  const count=`${rows.length} ${rows.length===1?'transaction':'transactions'}`;
  $('#ledgerCount').textContent=count;
  const exporter=$('#exportMatches');
  exporter.disabled=!rows.length;
  exporter.setAttribute('aria-label',`Export ${count} as CSV`);
  $('#exportMatches span').textContent=`Export CSV (${rows.length})`;
  const defaults=defaultFilters();
  $('#clearFilters').hidden=!Object.entries(filters).some(([k,v])=>v!==defaults[k]);
  const empty=invalid?'Choose an end date on or after the start date.':
    filters.scope==='month'&&month>today().slice(0,7)?'This month hasn’t started yet.':
    filters.scope==='month'?'No matches in this month. Try All dates or clear the filters.':'No matches. Adjust the dates or clear the filters.';
  $('#ledger').innerHTML=rows.length?historyTable(rows.slice(offset,offset+historyPageSize)):`<div class="empty">${empty}</div>`;
}

// Swipes open the same editor or confirmation as the visible buttons.
function swipeAction(dx,dy){
  if(Math.abs(dx)<76||Math.abs(dx)<2*Math.abs(dy))return '';
  return dx>0?'edit':'delete';
}
function bindRowSwipes(list){
  let start;
  function reset(){
    start?.row.classList.remove('swipe-edit','swipe-delete');
    start=null;
  }
  list.addEventListener('touchstart',e=>{
    reset();
    const row=e.target.closest('tr');
    if(e.touches.length!==1||e.target.closest('button')||!row?.querySelector('.tx-controls button'))return;
    start={row,x:e.touches[0].clientX,y:e.touches[0].clientY};
  },{passive:true});
  list.addEventListener('touchmove',e=>{
    if(!start)return;
    const dx=e.touches[0].clientX-start.x,dy=e.touches[0].clientY-start.y;
    if(e.touches.length!==1||Math.abs(dy)>35){reset();return;}
    const action=swipeAction(dx,dy);
    for(const kind of ['edit','delete'])start.row.classList.toggle('swipe-'+kind,action===kind);
  },{passive:true});
  list.addEventListener('touchcancel',reset);
  list.addEventListener('touchend',e=>{
    if(!start)return;
    const {row,x,y}=start;
    reset();
    const touch=e.changedTouches[0];
    const action=swipeAction(touch.clientX-x,touch.clientY-y);
    if(action&&row.isConnected)row.querySelector(`[data-action="${action}-transaction"]`)?.click();
  });
}

function revealTransaction(date, id) {
  month = date.slice(0, 7);
  reportYear = Number(date.slice(0, 4));
  $('#month').value = month;
  filters = defaultFilters();
  historyPage=1;
  navigate('transactions');
  const index=matchingTransactions().findIndex(t=>t.id===id);
  if(index>=historyPageSize)filterLedger(Math.floor(index/historyPageSize)+1);
  const button = $$('#ledger [data-action="edit-transaction"]').find(item => item.dataset.id === id);
  const row = button?.closest('tr');
  if (row) {
    row.classList.add('saved-transaction');
    row.scrollIntoView({ block: 'center', inline: 'nearest' });
  }
}

function csv(filtered = false) {
  const rows = filtered ? matchingTransactions() : sorted(state.transactions);
  if (filtered && !rows.length) return;
  const quote = value => '"' + String(value ?? '').replace(/^([\t\r\n]|\s*[=+@-])/, "'$&").replace(/"/g, '""') + '"';
  const keys = ['date', 'createdAt', 'type', 'description', 'category', 'method', 'account', 'amount', 'note'];
  const lines = rows.map(t => keys.map(key => key === 'amount' ? t[key] : quote(t[key])).join(','));
  const period=filters.scope==='all'?'all-dates':filters.scope==='range'?`${filters.from||'start'}-to-${filters.to||'today'}`:month;
  const filename = filtered ? `money-manager-by-mw-${period}-transactions.csv` : 'money-manager-by-mw-transactions.csv';
  download(filename, '\ufeff' + [keys.join(','), ...lines].join('\r\n'), 'text/csv;charset=utf-8');
}
