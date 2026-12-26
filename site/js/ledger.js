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

function transactionRow(t, actions, includeDate) {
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
  const date = includeDate ? `<td>${esc(t.date)}${recordedTime(t)}</td>` : '';
  const category = esc(t.category);
  const detail = `<span class="tx-short-category">${category} · </span>${account}`;
  const title = `<strong>${esc(t.description)}</strong><small>${detail}</small>${includeDate ? '' : recordedTime(t)}`;
  return `<tr class="tx-${t.type}">
    <td><div class="tx-item"><span class="tx-icon">${ledgerIcon(icon)}</span><div>${title}</div></div></td>${date}
    <td class="tx-category">${category}</td>
    <td class="tx-amount">${sign}${money(t.amount)}</td>${controls}
  </tr>`;
}

function table(tx, actions = true, includeDate = true) {
  if (!tx.length) return '<div class="empty">No transactions to display.</div>';
  return `<div class="tx-list"><table class="tx-table${includeDate ? ' tx-dated' : ''}${actions ? ' tx-editable' : ''}" aria-label="Transactions">
    <thead><tr><th scope="col">Transaction</th>${includeDate ? '<th scope="col">Date</th>' : ''}
    <th scope="col" class="tx-category">Category</th><th scope="col" class="tx-amount">Amount</th>
    ${actions ? '<th scope="col" class="tx-controls">Actions</th>' : ''}</tr></thead>
    <tbody>${tx.map(t => transactionRow(t, actions, includeDate)).join('')}</tbody>
  </table></div>`;
}

function transactions(s) {
  const period = new Date(month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const categoryChoices = new Set([...categories, 'Income', 'Transfer', ...s.tx.map(t => t.category)]);
  if (filters.category !== 'all') categoryChoices.add(filters.category);
  const types = ['income', 'expense', 'transfer'].map(type =>
    `<option value="${type}" ${filters.type === type ? 'selected' : ''}>${type[0].toUpperCase() + type.slice(1)}</option>`);
  return `<section class="card ledger-card">
    <div class="ledger-tools">
      <h2>${esc(period)}</h2>
      <button type="button" class="primary" data-action="add-transaction">${ledgerIcon('add')} Add transaction</button>
    </div>
    <div class="ledger-filters">
      <label>${ledgerIcon('search')}<input id="search" type="search" aria-label="Search transactions" placeholder="Search transactions" value="${esc(filters.search)}"></label>
      <select id="typeFilter" aria-label="Transaction type"><option value="all">All types</option>${types.join('')}</select>
      <select id="categoryFilter" aria-label="Category"><option value="all">All categories</option>${options([...categoryChoices], filters.category)}</select>
    </div>
    <div class="ledger-summary">
      <span id="ledgerCount" role="status"></span>
      <button type="button" id="clearFilters" hidden>Clear filters</button>
      <button type="button" data-action="csv-filtered" id="exportMatches" disabled>${ledgerIcon('download')}<span>Export CSV</span></button>
    </div>
    <div id="ledger"></div>
  </section>`;
}

// Apply the same period, search and dropdowns to the displayed and exported data.
function matchingTransactions() {
  const term = filters.search.trim().toLowerCase();
  return sorted(state.transactions.filter(t =>
    t.date.slice(0, 7) === month &&
    (filters.type === 'all' || t.type === filters.type) &&
    (filters.category === 'all' || t.category === filters.category) &&
    (!term || `${t.description} ${t.category} ${t.method} ${t.account}`.toLowerCase().includes(term))
  ));
}

function filterLedger() {
  const rows = matchingTransactions();
  const filtering = !!filters.search.trim() || filters.type !== 'all' || filters.category !== 'all';
  const count = `${rows.length} ${rows.length === 1 ? 'transaction' : 'transactions'}`;
  $('#ledgerCount').textContent = count;
  const exporter = $('#exportMatches');
  exporter.disabled = !rows.length;
  exporter.setAttribute('aria-label', `Export ${count} as CSV`);
  $('#exportMatches span').textContent = `Export CSV (${rows.length})`;
  const clear = $('#clearFilters');
  clear.hidden = !filtering;
  clear.onclick = () => {
    filters = { search: '', type: 'all', category: 'all' };
    $('#search').value = '';
    $('#typeFilter').value = $('#categoryFilter').value = 'all';
    filterLedger();
    $('#search').focus();
  };
  const empty = filtering
    ? 'No matches. Change the search or clear your filters.'
    : month > today().slice(0, 7) ? 'This month hasn’t started yet.'
    : 'No transactions this month. Add one or choose another month.';
  $('#ledger').innerHTML = rows.length ? table(rows) : `<div class="empty">${empty}</div>`;
}

function revealTransaction(date, id) {
  month = date.slice(0, 7);
  reportYear = Number(date.slice(0, 4));
  $('#month').value = month;
  filters = { search: '', type: 'all', category: 'all' };
  navigate('transactions');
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
  const keys = ['date', 'createdAt', 'type', 'description', 'category', 'method', 'account', 'amount'];
  const lines = rows.map(t => keys.map(key => key === 'amount' ? t[key] : quote(t[key])).join(','));
  const filename = filtered ? `money-manager-by-mw-${month}-transactions.csv` : 'money-manager-by-mw-transactions.csv';
  download(filename, '\ufeff' + [keys.join(','), ...lines].join('\r\n'), 'text/csv;charset=utf-8');
}
