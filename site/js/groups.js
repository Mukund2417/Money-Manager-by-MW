'use strict';

const groupWorkspace=(()=>{
 let list=[],current=null,tab='activity',page=1,loading=false,failure='',generation=0,saving=false;
 let invitation='',qrLibrary;
 const inviteKey='mw-pending-invitation';
 const preference=()=>'mw-workspace-'+user.id;
 const moneyOf=value=>money(value/100);
 const decimals=value=>(value/100).toFixed(2);
 const day=date=>entryDay.format(new Date(date));
 const member=id=>current.members.find(m=>m.id===id);
 const name=id=>member(id).name+(id===current.me?' (you)':'');
 const period=g=>[g.starts,g.ends].filter(Boolean).map(day).join(' – ');
 const remaining=n=>n>0?'To receive':n<0?'You owe':'Settled';
 const net=n=>`<b class="${balanceHidden?'':n<0?'negative':'positive'}">${balanceHidden?'Balance':remaining(n)} · ${moneyOf(Math.abs(n))}</b>`;
 const icons={
  trip:'M3 10l7 2 8-8c2-2 4 0 2 2l-7 9 1 6-2 1-4-6-5-4z',
  group:'M12 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 21v-2a6 5 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m1 3q5 1 5 6',
  refresh:'M21 10a9 9 0 1 0-2 8M21 4v6h-6',
  invite:'M12 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 21v-2a6 5 0 0 1 12 0v2M16 9h6m-3-3v6',
  receipt:'M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6m-6 5h4',
  settle:'M3 8h17l-4-4M21 16H4l4 4',
  back:'M21 12H3m7-7-7 7 7 7',add:'M5 12h14M12 5v14'
 };
 const icon=key=>`<svg class="group-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[key]}"/></svg>`;
 const button=(action,text,id='',style='',symbol='')=>`<button type="button" class="${style}" data-group="${action}" data-id="${esc(id)}">${symbol?icon(symbol):''}${text}</button>`;
 const aliasField=()=>field('Your name in this group','nickname','text','','required maxlength="48" placeholder="A name your friends know"');
 const amountField=(label,key,value='',extra='')=>field(label,key,'number',value,'min="0.01" max="1000000000" step="0.01" inputmode="decimal" required '+extra);
 const dateField=(value=today())=>field('Date (IST)','date','date',value,`required min="1900-01-01" max="${today()}"`);
 const errorMessages={
  invalid_invite:'This invite expired, was used or was revoked. Ask for a new link.',
  confirmation_required:'Type DELETE to confirm.',
  already_joined:'You already belong to this group. Open it from Groups & trips.',
  group_unavailable:'This group is no longer available to your account.',
  owner_only:'Only the group owner can do that.',group_archived:'This group is archived.',
  invalid_split:'Check the participants and amounts. Shares must equal the total.',
  invalid_payment:'Check the outstanding balances before recording this payment.',
  former_member:'This record includes a former member and can no longer be changed.',
  unsettled_member:'Settle the member’s balance first.',stale_group:'The group changed. Refresh and review it before saving again.',
  not_editable:'You cannot change this entry.',invalid_date:'Check the date.',
  sign_in_required:'Sign in again and complete two-step verification.',
  member_limit:'This group already has 50 members.',group_limit:'You can own up to 100 groups.',
  entry_limit:'This group has reached the limit of 5,000 entries.',invalid_name:'Enter a name.'
 };

 function rpc(operation,payload={}){
  return callGroupFunction('finance_groups',{operation,payload});
 }
 async function callGroupFunction(method,args){
  const epoch=authEpoch;
  const {data,error}=await db.rpc(method,args).abortSignal(AbortSignal.timeout(18000));
  if(epoch!==authEpoch||!user)throw Error('Account changed.');
  if(error){
   const message=error.code==='PGRST202'?'Group Finance needs a database update. Personal Finance is still available.':
    error.code==='23505'?'That display name is taken. Try a different name.':
    errorMessages[error.message]||'Couldn’t sync the group. Check your connection and refresh.';
   throw Object.assign(Error(message),{reason:error.message});
  }
  return data;
 }

 function dismiss(){
  if($('#groupDialog').open)$('#groupDialog').close();
  $('#groupTitle').textContent='';
  $('#groupFields').oninput=null;
  $('#groupFields').textContent='';
  $('#groupError').textContent='';
  $('#groupForm').onsubmit=null;
 }
 function reset(){
  generation++;
  list=[];current=null;tab='activity';page=1;loading=false;saving=false;failure='';
  dismiss();
 }
 function remember(group){
  if(user)try{localStorage.setItem(preference(),group?'groups':'personal');}catch{}
 }
 function captureInvite(){
  const match=/^#join=([a-f0-9-]{36})$/i.exec(location.hash);
  if(match){
   invitation=match[1];
   history.replaceState(history.state,'',location.pathname+location.search);
   try{sessionStorage.setItem(inviteKey,invitation);}catch{}
  }
 }
 function restore(){
  let useGroups=false;
  try{useGroups=localStorage.getItem(preference())==='groups';}catch{}
  try{invitation=invitation||sessionStorage.getItem(inviteKey);sessionStorage.removeItem(inviteKey);}catch{}
  const token=invitation;
  invitation='';
  if(useGroups||token)navigate('groups');
  if(token)joinForm(token);
 }
 function shell(){
  const shared=view==='groups';
  $('#shell').classList.toggle('group-mode',shared);
  $('#groupNav').hidden=!shared;
  $('#workspaceCaption').textContent=shared?'GROUP FINANCE':'PERSONAL FINANCE';
  for(const b of $$('#workspaceSwitch button'))b.setAttribute('aria-pressed',String(shared===(b.dataset.view==='groups')));
 }
 async function load(id,keep=false){
  const ticket=++generation;
  loading=true;failure='';
  if(!keep){current=null;list=[];page=1;tab='activity';}
  render();
  try{
   const result=await rpc(id?'get':'list',id?{id}:{});
   if(ticket!==generation||view!=='groups')return;
   if(id)current=result;else list=result;
  }catch(e){
   if(ticket!==generation)return;
   failure=e.message;current=null;list=[];
  }finally{
   if(ticket===generation&&view==='groups'){loading=false;render();}
  }
 }
 function refresh(){
  if(view==='groups'&&!loading&&!saving&&!$('#groupDialog').open&&!$('#confirmDialog').open&&
    !$('#shell').classList.contains('hidden')&&!document.hidden&&!reportUrl)load(current?.id,true);
 }
 function renderList(){
  const actions=button('join','Join group','','','invite')+button('create','New group','','primary','add');
  return `<section class="card group-intro">
   <div><span class="group-kicker">GROUP FINANCE</span><h2>Shared expenses</h2>
    <p>Split costs with friends and see who owes whom. Your personal balance stays private.</p></div>
   <div class="group-actions">${actions}</div>
  </section>
  <div class="group-line group-heading"><h2>Your groups (${list.length})</h2>${button('refresh','Refresh','','text-button','refresh')}</div>
  ${list.length?`<div class="group-grid">${list.map(g=>`<button class="card group-tile" data-group="open" data-id="${esc(g.id)}">
   <span class="group-line"><span class="group-mark">${icon(g.kind)}</span><small>${g.archived?'Archived':g.kind==='trip'?'Trip':'Group'} · ${g.count} ${g.count===1?'member':'members'}</small></span>
   <strong>${esc(g.title)}</strong>
   ${period(g)?`<small>${esc(period(g))}</small>`:''}
   <span class="group-line"><span>${moneyOf(g.total)} spent</span>${net(g.balance)}</span>
  </button>`).join('')}</div>`:`<div class="card group-empty">${icon('group')}<h3>No groups yet</h3><p>Create a trip, share an invite or join with a link from a friend.</p></div>`}`;
 }

 function activity(g){
  const size=20,pages=Math.ceil(g.entries.length/size);
  if(!pages)return `<div class="group-empty">${icon('receipt')}<h3>No expenses yet</h3>
   <p>${g.archived?'There are no records in this group.':'Add a shared expense to start tracking everyone’s share.'}</p></div>`;
  page=Math.min(page,pages);
  return g.entries.slice((page-1)*size,page*size).map(e=>{
   const editable=!g.archived&&(e.creator===g.me||(g.owner&&!e.recipient));
   const share=e.shares[g.me],copied=state.transactions.some(t=>t.id==='group-share-'+e.id);
   return `<details class="group-entry">
    <summary><span class="group-mark">${icon(e.recipient?'settle':'receipt')}</span>
     <span><strong>${esc(e.label)}</strong><small>${esc(day(e.date))} · ${esc(name(e.payer))} paid${e.recipient?' '+esc(name(e.recipient)):''}</small></span>
     <span class="group-amount"><b>${moneyOf(e.amount)}</b>${!e.recipient?`<small>Your share ${moneyOf(share||0)}</small>`:''}</span></summary>
    <div class="group-details"><p>Recorded by ${esc(name(e.creator))}</p>
     ${Object.entries(e.shares).map(([id,value])=>`<div class="group-line"><span>${esc(name(id))}</span><b>${moneyOf(value)}</b></div>`).join('')}
     <div class="group-actions">
      ${share?button('copy-share',copied?'Review personal copy':'Copy my share',e.id):''}
      ${editable&&!e.recipient?button('edit-expense','Edit',e.id):''}
      ${editable?button('delete','Delete',e.id,'negative'):''}
     </div>
    </div></details>`;
  }).join('')+(pages>1?`<div class="group-line group-heading">${page>1?button('prev','Newer'):'<span></span>'}<small>${page} / ${pages}</small>${page<pages?button('next','Older'):''}</div>`:'');
 }

 function balances(g,s){
  return `<h3>Who pays whom</h3><p>These suggestions combine all shared expenses. Only the person who receives money can confirm a payment.</p>
   ${s.payments.map(p=>`<div class="group-line group-row">
    <span><strong>${esc(name(p.from))} → ${esc(name(p.to))}</strong><small>${moneyOf(p.amount)}</small></span>
    ${p.to===g.me&&!g.archived?button('settle','Record received',p.from):''}
   </div>`).join('')||'<p class="group-row positive">Everyone is settled up.</p>'}
   <h3 class="group-heading">Spending by person</h3>
   ${s.members.map(m=>`<div class="group-line group-row"><span><strong>${esc(name(m.id))}</strong>
    <small>Paid ${moneyOf(m.paid)} · Share ${moneyOf(m.share)}</small></span>
    <b class="${balanceHidden?'':m.net<0?'negative':'positive'}">${balanceHidden?'Balance':m.net<0?'Owes':m.net>0?'Gets back':'Settled'} ${moneyOf(Math.abs(m.net))}</b>
   </div>`).join('')}`;
 }

 function people(g){
  return `<div class="group-line"><h3>Members</h3>${g.owner&&!g.archived?button('invite','Invite','','primary','invite'):''}</div>
   ${g.members.map(m=>`<div class="group-line group-row"><span><strong>${esc(name(m.id))}</strong>
    <small>${!m.active?'Former member':m.owner?'Owner':'Member'}</small></span>
    ${m.active&&g.owner&&!g.archived&&m.id!==g.me?button('remove','Remove',m.id,'text-button negative'):''}</div>`).join('')}
   <div class="group-actions group-heading">
    ${g.owner&&!g.archived?button('update','Edit details'):''}
    ${g.owner&&g.inviteOpen?button('revoke','Revoke invitation'):''}
    ${g.owner?button(g.archived?'restore':'archive',g.archived?'Reopen group':'Archive group'):button('leave','Leave group','','negative')}
   </div>
   ${g.owner?`<div class="group-line group-row group-delete">
    <p>Remove this group and its shared history for everyone.</p>
    ${button('delete-group','Delete group','','negative')}
   </div>`:''}`;
 }

 function detail(g){
  const s=groupLedger.summary(g);
  const count=g.members.filter(m=>m.active).length;
  const content=tab==='activity'?activity(g):tab==='balances'?balances(g,s):people(g);
  return `<div class="group-line group-tools">${button('list','All groups','','text-button','back')}
   <div class="group-actions">${button('refresh','Refresh','','text-button','refresh')}
    ${button('export','PDF')}</div></div>
   <div id="reportExport" role="status" hidden></div>
   <section class="card group-overview">
    <div class="group-line"><div><span class="group-kicker">${g.archived?'ARCHIVED · ':''}${g.kind==='trip'?'TRIP':'GROUP'} · ${count} ${count===1?'MEMBER':'MEMBERS'}</span>
     <h2>${esc(g.title)}</h2>${period(g)?`<p>${esc(period(g))}</p>`:''}</div>
     <div class="group-actions">${!g.archived&&g.owner?button('invite','Invite','','','invite'):''}
      ${!g.archived?button('expense','Add expense','','primary','add'):''}</div>
    </div>
    <div class="group-metrics">
     <div><small>Total spent</small><strong>${moneyOf(s.total)}</strong></div>
     <div><small>Your share</small><strong>${moneyOf(s.me.share)}</strong></div>
     <div><small>${balanceHidden?'Your balance':remaining(s.me.net)}</small><strong class="${balanceHidden?'':s.me.net<0?'negative':'positive'}">${moneyOf(Math.abs(s.me.net))}</strong></div>
    </div>
   </section>
   <nav class="group-tabs" aria-label="Group sections">${['activity','balances','members'].map(key=>`<button data-group="tab" data-id="${key}" aria-pressed="${tab===key}">${key[0].toUpperCase()+key.slice(1)}</button>`).join('')}</nav>
   <section class="card group-panel">${content}</section>`;
 }

 function html(){
  if(loading&&!current)return '<p role="status" class="card">Loading groups…</p>';
  if(failure)return `<section class="card stack"><p role="alert">${esc(failure)}</p>${button('list','Reload groups')}${button('personal','Back to Personal')}</section>`;
  return `<div class="group-page" aria-busy="${loading}">${current?detail(current):renderList()}</div>`;
 }

 function form(title,markup,submitLabel,submit,destructive=false){
  const dialog=$('#groupDialog');
  $('#groupTitle').textContent=title;
  $('#groupFields').innerHTML=markup;
  $('#groupError').textContent='';
  $('#groupSubmit').textContent=submitLabel;
  $('#groupSubmit').classList.toggle('primary',!destructive);
  $('#groupSubmit').classList.toggle('danger-fill',destructive);
  $('#groupSubmit').disabled=false;
  $('#groupForm').onsubmit=async e=>{
   e.preventDefault();
   if(saving)return;
   const epoch=authEpoch;
   saving=true;
   $('#groupSubmit').disabled=true;
   $('#groupError').textContent='';
   try{await submit(Object.fromEntries(new FormData(e.target)));}
   catch(error){
    if(epoch===authEpoch){
     $('#groupError').textContent=error.message;
     if(error.reason==='stale_group'||error.reason==='group_unavailable'){
      $('#groupError').insertAdjacentHTML('beforeend',button('reload','Discard draft and refresh','','text-button'));
     }
     $('#groupError').scrollIntoView?.({block:'nearest'});
    }
   }finally{
    if(epoch===authEpoch){saving=false;$('#groupSubmit').disabled=false;}
   }
  };
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
 }

 function deleteGroupForm(g){
  if(!g.owner)return;
  const outstanding=groupLedger.summary(g).payments.length>0;
  form('Delete group?',`<p>This permanently deletes <strong>${esc(g.title)}</strong> for every member, including all shared expenses, settlements and invitations. Personal copies stay in each member’s ledger.</p>
   ${outstanding?'<p class="negative">There are outstanding balances. Deleting the records won’t settle them.</p>':''}
   <p>You can’t undo this. To keep the history, ${g.archived?'leave this group archived':'archive the group instead'}.</p>
   ${field('Type DELETE to confirm','confirmation','text','','required autocomplete="off" autocapitalize="characters" spellcheck="false"')}`,
   'Delete group',async values=>{
    const confirmation=values.confirmation.trim().toUpperCase();
    if(confirmation!=='DELETE')throw Error(errorMessages.confirmation_required);
    if(current!==g||view!=='groups')return;
    const deleted=await callGroupFunction('finance_delete_group',{
     target_group:g.id,expected_revision:g.revision,confirmation
    });
    if(deleted!==g.id)throw Error('Couldn’t confirm deletion. Refresh your groups.');
    if(current!==g||view!=='groups')return;
    dismiss();
    window.scrollTo?.({top:0});
    toast('Group deleted');
    await load();
   },true);
  const input=$('#groupFields [name=confirmation]');
  $('#groupSubmit').disabled=true;
  input.oninput=()=>{$('#groupSubmit').disabled=saving||input.value.trim().toUpperCase()!=='DELETE';};
 }

 async function save(operation,fields={},message='Group updated'){
  const ticket=++generation;
  const request=current&&!['create','join'].includes(operation)?{id:current.id,revision:current.revision,...fields}:fields;
  const result=await rpc(operation,request);
  if(ticket!==generation||view!=='groups')return;
  dismiss();
  if(result.left)return load();
  const token=result.token;
  delete result.token;
  current=result;loading=false;failure='';
  if(['create','join','expense','settle'].includes(operation)){
   tab='activity';page=1;window.scrollTo?.({top:0});
  }
  render();
  if(token)showInvitation(token);else toast(message);
 }

 function groupForm(g){
  const bounds='min="1900-01-01" max="9999-12-31"';
  const dates=`<div class="formgrid">${field('Start date','starts','date',g?.starts||'',bounds)+field('End date','ends','date',g?.ends||'',bounds)}</div>`;
  form(g?'Edit details':'New group',`${!g?'<label>Type<select name="kind"><option value="trip">Trip</option><option value="group">Ongoing group</option></select></label>':''}
   ${field('Name','title','text',g?.title||'','required maxlength="80" placeholder="Goa weekend"')}
   ${g?'':aliasField()}
   <details class="group-dates" ${g?.starts||g?.ends?'open':''}><summary>Dates (optional)</summary>${dates}</details>
   <p>Only the name you choose here and shared group records will be visible to members.</p>`,
   g?'Save changes':'Create group',values=>{
    if(!values.title.trim()||(!g&&!values.nickname.trim()))throw Error('Enter a name.');
    if(values.starts&&values.ends&&values.ends<values.starts)throw Error('The end date must be on or after the start date.');
    return save(g?'update':'create',values,g?'Details saved':'Group created');
   });
 }

 function joinForm(token=''){
  form('Join a group',`<p>Paste the private link or code from the group owner.</p>${field('Invitation','invite','text',token,'required maxlength="300" autocomplete="off"')}`,
   'Review invite',async values=>{
    const match=/(?:^|#join=)([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(values.invite.trim());
    if(!match)throw Error('Enter the complete link or invitation code.');
    const token=match[1],preview=await rpc('preview',{token});
    form('Join '+preview.title,aliasField()+'<p>Your display name and shared expenses will be visible to everyone in the group.</p>','Join group',
     data=>save('join',{nickname:data.nickname,token},'You joined the group'));
   });
 }

 async function showInvitation(token){
  const url=location.origin+'/#join='+token;
  form('Invite one person',`<p>Anyone with this link can join and see this group’s history. It expires in seven days or after one use.</p>
   <div id="inviteQr"></div>${field('Private invitation link','url','text',url,'readonly')}
   <div class="group-actions">${button('copy-link','Copy link')}${navigator.share?button('share-link','Share…'):''}</div>`,'Done',()=>{
    dismiss();
    return load(current.id,true);
   });
  const slot=$('#inviteQr');
  try{
   qrLibrary??=loadScriptAsset('js/qrcode.js');
   await qrLibrary;
   if(!slot.isConnected)return;
   const qr=window.qrcode(0,'M');
   qr.addData(url);qr.make();
   slot.innerHTML=qr.createSvgTag({cellSize:5,margin:20,scalable:true,alt:'Scan this invitation'});
  }catch{qrLibrary=null;slot.textContent='Use the invitation link below.';}
 }

 function splitForm(g,entry){
  const members=g.members.filter(m=>m.active);
  if(entry&&[entry.payer,...Object.keys(entry.shares)].some(id=>!member(id).active))return toast('This expense includes a former member.');
  const paidBy=entry?.payer||g.me;
  const membersHtml=members.map(m=>`<div class="split-row">
   <label><input type="checkbox" name="person" value="${m.id}" ${!entry||entry.shares[m.id]?'checked':''}><span>${esc(name(m.id))}</span></label>
   <output></output><input type="number" aria-label="${esc(name(m.id))} share in rupees" name="${m.id}" step=".01" min="0" max="1000000000" placeholder="0.00" inputmode="decimal" value="${entry?decimals(entry.shares[m.id]||0):''}">
  </div>`).join('');
  form(entry?'Edit shared expense':'Add shared expense',`
   ${field('Description','label','text',entry?.label||'','required maxlength="120" placeholder="Dinner, taxi, hotel…"')}
   <div class="formgrid">${amountField('Total (₹)','amount',entry?decimals(entry.amount):'')}${dateField(entry?.date)}</div>
   <label>Paid by<select name="payer">${members.map(m=>`<option value="${m.id}" ${paidBy===m.id?'selected':''}>${esc(name(m.id))}</option>`).join('')}</select></label>
   <label>Split<select name="mode"><option value="equal">Equally among selected people</option><option value="exact" ${entry?'selected':''}>Exact amounts (₹)</option></select></label>
   <div class="split-rows">${membersHtml}</div><p id="splitSummary" role="status"></p>`,
   'Save expense',values=>{
    if(!values.label.trim())throw Error('Enter an expense description.');
    const amount=groupLedger.paise(values.amount);
    const shares=groupLedger.split(amount,participants(),values.mode==='exact'?values:null);
    return save('expense',{label:values.label,amount,shares,payer:values.payer,date:values.date,entry:entry?.id},'Shared expense saved');
   });
  const rows=$$('#groupFields .split-row'),fields=$('#groupForm').elements;
  const participants=()=>rows.map(row=>row.querySelector('[type=checkbox]')).filter(el=>el.checked).map(el=>el.value);
  const update=()=>{
   const exact=fields.mode.value==='exact';
   let total=0,sum=0,parts={};
   try{total=groupLedger.paise(fields.amount.value||'0');}catch{}
   const ids=participants();
   if(!exact&&total&&ids.length)parts=groupLedger.split(total,ids);
   for(const row of rows){
    const check=row.querySelector('[type=checkbox]'),input=row.querySelector('[type=number]'),output=row.querySelector('output');
    input.hidden=input.disabled=!exact||!check.checked;
    output.hidden=exact&&check.checked;
    output.textContent=check.checked?moneyOf(parts[check.value]||0):'—';
    if(!input.disabled)try{sum+=groupLedger.paise(input.value||'0');}catch{}
   }
   $('#splitSummary').textContent=exact?
    (sum===total&&total?'Shares match the total.':moneyOf(Math.abs(total-sum))+(sum>total?' over the total':' left to assign')):
    `${ids.length} selected · Your share ${moneyOf(parts[g.me]||0)}`;
  };
  $('#groupFields').oninput=update;
  update();
 }

 function settlement(g,id){
  const payment=groupLedger.summary(g).payments.find(p=>p.from===id&&p.to===g.me);
  if(!payment)return;
  form('Record payment received',`<p>Confirm only money already received from <strong>${esc(name(id))}</strong>. This records a settlement and sends no money.</p>
   ${amountField('Received (₹)','amount',decimals(payment.amount))}${dateField()}`,'Confirm receipt',values=>{
   const amount=groupLedger.paise(values.amount);
   if(!amount||amount>payment.amount)throw Error('Enter an amount up to '+moneyOf(payment.amount)+'.');
   return save('settle',{amount,payer:id,date:values.date},'Payment recorded');
  });
 }

 function copyShare(g,entry){
  const share=moneyOf(entry.shares[g.me]);
  const old=state.transactions.find(t=>t.id==='group-share-'+entry.id);
  const note=old?'Your existing personal copy of '+money(old.amount)+' will be replaced.':'This adds a personal expense for your share only.';
  form('Copy my share',`<p><strong>${esc(entry.label)} · ${share}</strong> · ${day(entry.date)}</p>
   <p>${note} Group edits and settlements won’t change the copy automatically.</p>
   ${entry.date<state.profile.openingDate?'<p>This predates your opening balance and counts toward spending only.</p>':''}
   ${selectField('Payment method','method',methods,old?.method||'UPI')}`,old?'Update personal copy':'Add to Personal',async values=>{
   const item=groupLedger.personalItem(g,entry,values.method,old?.createdAt||new Date().toISOString());
   const latest=await rpc('get',{id:g.id});
   if(latest.revision!==g.revision)throw Object.assign(Error(errorMessages.stale_group),{reason:'stale_group'});
   const ok=await commit(n=>{
    const i=n.transactions.findIndex(t=>t.id===item.id);
    if(i<0)n.transactions.push(item);else n.transactions[i]=item;
   },'Saved to Personal Finance');
   if(ok)dismiss();else throw Error('Check your connection and personal records, then try again.');
  });
 }

 function report(g){
  const s=groupLedger.summary(g);
  const sections=[
   {title:'Spending by person',columns:['Member','Paid','Share','Net'],widths:['*',100,100,100],numeric:1,
    rows:s.members.map(m=>[name(m.id),moneyOf(m.paid),moneyOf(m.share),moneyOf(m.net)])},
   {title:'Who pays whom',columns:['From','To','Amount'],widths:['*','*',110],numeric:2,
    rows:s.payments.map(p=>[name(p.from),name(p.to),moneyOf(p.amount)])},
   {title:'Activity',columns:['Date','Description','Paid by','Your share','Amount'],widths:[58,'*',90,84,86],numeric:3,
    rows:g.entries.map(e=>[e.date,e.recipient?'Payment to '+name(e.recipient):e.label,name(e.payer),e.recipient?'—':moneyOf(e.shares[g.me]||0),moneyOf(e.amount)])}
  ].filter(section=>section.rows.length);
  return {title:g.title,key:'group-'+today(),summary:['Total spent','Your share','You paid','Your net'],
   values:[s.total,s.me.share,s.me.paid,s.me.net].map(moneyOf),sections};
 }

 async function action(el){
  const {group:key,id}=el.dataset;
  if(key==='cancel'){if(!saving)dismiss();return;}
  if(saving||view!=='groups')return;
  if(key==='reload'){dismiss();return load(current?.id);}
  if(key==='copy-link'||key==='share-link'){
   const input=$('#groupFields [name=url]');
   try{
    if(key==='share-link')await navigator.share({title:'Join my group',url:input.value});
    else{await navigator.clipboard.writeText(input.value);el.textContent='Copied';}
   }catch(e){
    if(e.name!=='AbortError'){input.select();$('#groupError').textContent='Copy the selected link.';}
   }
   return;
  }
  setSidebarOpen(false,false);
  if(key==='personal')return navigate('home');
  if(key==='list')return load();
  if(key==='refresh')return load(current?.id,true);
  if(key==='create')return groupForm();
  if(key==='join')return joinForm();
  if(key==='open'){window.scrollTo?.({top:0});return load(id);}
  const g=current;
  if(!g||loading)return;
  if(key==='tab'){tab=id;return render();}
  if(key==='prev'||key==='next'){page+=key==='prev'?-1:1;render();$('.group-tabs').scrollIntoView?.();return;}
  if(key==='update')return groupForm(g);
  if(key==='delete-group')return deleteGroupForm(g);
  if(key==='export')return downloadReport(el,()=>report(g));
  const entry=g.entries.find(e=>e.id===id);
  if(balanceHidden&&['copy-share','expense','edit-expense','settle','delete'].includes(key))return toast('Show amounts to work with group expenses.');
  if(key==='copy-share')return copyShare(g,entry);
  if(key==='expense'||key==='edit-expense')return splitForm(g,entry);
  if(key==='settle')return settlement(g,id);
  const prompts={
   invite:['Create invitation?',g.inviteOpen?'The previous link will stop working. Create a new single-use invitation?':'The person joining will see the full group history. Share this link privately.','Create link'],
   revoke:['Revoke invitation?','The unused link will stop working.','Revoke'],
   archive:['Archive this group?','Members can still view this group. Reopen it to add expenses or settle balances.','Archive'],
   restore:['Reopen this group?','Members will be able to record expenses again.','Reopen'],
   delete:['Delete this record?',(entry?.label||'')+' will be removed for everyone. Personal copies remain unchanged.','Delete'],
   remove:['Remove this member?',(key==='remove'?name(id):'')+' will lose access. Their recorded history will stay.','Remove'],
   leave:['Leave this group?','You’ll need a new invitation to rejoin. Your group history will stay.','Leave']
  };
  if(!Object.hasOwn(prompts,key)||!await confirmAction(...prompts[key])||g!==current)return;
  const epoch=authEpoch;
  try{
   saving=true;
   await save(key,key==='delete'?{entry:id}:key==='remove'?{member:id}:{});
  }catch(e){if(g===current)toast(e.message);}
  finally{if(epoch===authEpoch)saving=false;}
 }

 function bind(){
  const handle=e=>{
   const el=e.target.closest('button[data-group]');
   if(el)action(el).catch(error=>{if(view==='groups')toast(error.message);});
  };
  $('#shell').addEventListener('click',handle);
  $('#groupDialog').addEventListener('click',handle);
  $('#groupDialog').addEventListener('cancel',e=>{e.preventDefault();if(!saving)dismiss();});
  $('#workspaceSwitch').onclick=e=>{
   const target=e.target.closest('button')?.dataset.view;
   if(target&&(target==='groups')!==(view==='groups'))navigate(target);
  };
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener?.('hashchange',()=>{
   captureInvite();
   if(invitation&&user&&!$('#shell').classList.contains('hidden')&&!saving)restore();
  });
 }
 return {bind,captureInvite,restore,remember,reset,html,shell,load};
})();
