'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const cfg=window.FINFLOW_CONFIG||{}, cloud=Boolean(cfg.supabaseUrl&&cfg.supabaseKey);
const categories=['Food & beverages','Cigarettes','Travel & petrol','Groceries','College & education','Rent & electricity','Shopping','Electronics','Entertainment','Subscriptions','Healthcare','Other'];
const methods=['UPI','Cash','Card','Bank transfer'];
const titles={home:'Home',transactions:'Transactions',settings:'Settings'};
const rupees=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:0});
const paise=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2});
const money=n=>Number.isInteger(round(n))?rupees.format(Math.round(n)):paise.format(n);
function localDate(offset=0){
 const d=new Date();
 d.setDate(d.getDate()+offset);
 return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
const today=()=>localDate();
const uid=()=>globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const round=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const sum=a=>round(a.reduce((s,v)=>s+v,0));
const blank=()=>({version:1,profile:{name:'',avatar:'',opening:0,cash:0,monthlyIncome:0,fixed:0,dailyBudget:0,savingsTarget:0,openingDate:today()},transactions:[],budgets:[],goals:[]});
let state=blank(), view='home', homeSection='overview', settingsTab='profile', month=today().slice(0,7), reportYear=Number(today().slice(0,4)), reportMode='month', user=null, db=null, revision=null, busy=false, currentEditor=null, notice='', toastTimer, authRecovery=false, authEpoch=0;
let profileDraft=null,lastLocalDay=today();
let avatarBitmap=null,avatarRotation=0,avatarZoom=1,avatarOffsetX=0,avatarOffsetY=0,avatarDrag=null;
let filters={search:'',type:'all',category:'all'};
const copy=x=>JSON.parse(JSON.stringify(x));
function validDate(x){return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!isNaN(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;}
function validTimestamp(x){return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;}
const entryClock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
const entryDay=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',year:'numeric'});
function recordedTime(t){
 if(!validTimestamp(t.createdAt))return '<small class="transaction-time">Time not recorded</small>';
 const d=new Date(t.createdAt),[year,month,day]=t.date.split('-').map(Number);
 const sameDay=d.getFullYear()===year&&d.getMonth()+1===month&&d.getDate()===day;
 const added=(sameDay?'':entryDay.format(d)+', ')+entryClock.format(d);
 return `<small class="transaction-time"><time datetime="${esc(t.createdAt)}" title="${esc('Added '+d.toLocaleString())}">Added ${esc(added)}</time></small>`;
}
function validate(data){
 const number=(n,negative=false)=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1e10&&(negative||n>=0)&&round(n)===n;
 const str=(s,l=120)=>typeof s==='string'&&s.length<=l;
 const ids=a=>new Set(a.map(x=>x.id)).size===a.length;
 if(!data||data.version!==1||!data.profile||!Array.isArray(data.transactions)||!Array.isArray(data.budgets)||!Array.isArray(data.goals))throw Error('Invalid Money Manager by MW backup.');
 const p=data.profile;if(!str(p.name)||!str(p.avatar||'',350000)|| (p.avatar&&!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(p.avatar))||!validDate(p.openingDate)||!['opening','cash','monthlyIncome','fixed','dailyBudget','savingsTarget'].every(k=>number(p[k],k==='opening')))throw Error('Invalid financial profile.');
 if(data.transactions.length>20000||data.budgets.length>500||data.goals.length>500)throw Error('Backup exceeds supported size.');
 const lastDate=today();
 if(!data.transactions.every(t=>t&&str(t.id)&&t.id&&str(t.description)&&t.description.trim()&&['expense','income','transfer'].includes(t.type)&&number(t.amount)&&t.amount>0&&validDate(t.date)&&(t.type==='expense'||t.date>=p.openingDate)&&t.date<=lastDate&&str(t.category)&&methods.includes(t.method)&&['bank','cash'].includes(t.account)&&(t.createdAt===undefined||validTimestamp(t.createdAt)))||!ids(data.transactions))throw Error('Invalid or duplicate transaction. Check opening date and transaction dates.');
 if(!data.budgets.every(b=>b&&str(b.id)&&b.id&&str(b.name)&&b.name.trim()&&number(b.amount)&&b.amount>0&&str(b.category)&&/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month))||!ids(data.budgets))throw Error('Invalid budget.');
 if(!data.goals.every(g=>g&&str(g.id)&&g.id&&str(g.name)&&g.name.trim()&&number(g.target)&&g.target>0&&number(g.saved)&&(!g.date||validDate(g.date)))||!ids(data.goals))throw Error('Invalid savings goal.');
 return data;
}
function stats(s=state,m=month){
 const tx=s.transactions.filter(t=>t.date.startsWith(m)),expenses=tx.filter(t=>t.type==='expense'),income=sum(tx.filter(t=>t.type==='income').map(t=>t.amount)),spent=sum(expenses.map(t=>t.amount)),year=Number(m.slice(0,4)),monthNumber=Number(m.slice(5,7)),lastDay=String(new Date(year,monthNumber,0).getDate()).padStart(2,'0'),cutoff=`${m}-${lastDay}`;
 let bank=s.profile.opening,cash=s.profile.cash,periodBank=cutoff>=s.profile.openingDate?s.profile.opening:0,periodCash=cutoff>=s.profile.openingDate?s.profile.cash:0;
 for(const t of s.transactions){
  // The opening balance already includes activity before its start date.
  if(t.date<s.profile.openingDate)continue;
  const delta=t.type==='income'?t.amount:-t.amount;
  if(t.account==='bank')bank+=delta;else cash+=delta;
  if(t.type==='transfer'){if(t.account==='bank')cash+=t.amount;else bank+=t.amount;}
  if(t.date<=cutoff){
   if(t.account==='bank')periodBank+=delta;else periodCash+=delta;
   if(t.type==='transfer'){if(t.account==='bank')periodCash+=t.amount;else periodBank+=t.amount;}
  }
 }
 return{tx,expenses,income,spent,bank:round(bank),cash:round(cash),balance:round(bank+cash),periodBank:round(periodBank),periodCash:round(periodCash),periodBalance:round(periodBank+periodCash),daily:sum(s.transactions.filter(t=>t.type==='expense'&&t.date===today()).map(t=>t.amount)),group:expenses.reduce((a,t)=>(a[t.category]=round((a[t.category]||0)+t.amount),a),Object.create(null))};
}
function toast(msg){undoRecord=null;const el=$('#toast');el.textContent=msg;el.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.style.display='none',4000);}
function setNotice(msg){notice=msg;$('#notice').textContent=msg;$('#notice').classList.toggle('hidden',!msg);}
function options(arr,selected){return arr.map(x=>`<option value="${esc(x)}" ${x===selected?'selected':''}>${esc(x)}</option>`).join('');}
function theme(v){document.documentElement.dataset.theme=v;try{localStorage.setItem('finflow-theme',v)}catch{}}
try{theme(localStorage.getItem('finflow-theme')||'light')}catch{theme('light')}

function showApp(){if(!cloud||!user){showSetup('Sign in is required to view financial data.');return;}if($('#accountHelp').open)$('#accountHelp').close();$('#authForm').reset();$('#auth').classList.add('hidden');$('#shell').classList.remove('hidden');$('#month').value=month;render();}
function showAuth(){ $('#shell').classList.add('hidden');$('#auth').classList.remove('hidden');}
function showSetup(message){showAuth();$('#authForm').classList.add('hidden');$('#authMsg').textContent='';$('#setupMsg').textContent=message;$('#setupMsg').classList.remove('hidden');}
let authMode='signin',authPending=false,authRedirectFailed=false;
function setAuthMode(mode,email=''){
 authMode=mode==='signup'?'signup':'signin';
 const signingUp=authMode==='signup',form=$('#authForm');
 form.reset();
 form.elements.email.value=email;
 $('#fullNameLabel').classList.toggle('hidden',!signingUp);
 form.elements.fullName.disabled=!signingUp;
 form.elements.fullName.required=signingUp;
 $('#authTitle').textContent=signingUp?'Create your account':'Welcome back';
 $('#authSubtitle').textContent=signingUp?'Start tracking your spending in a private workspace.':'Sign in to your private finance workspace.';
 $('#authSubmit').textContent=signingUp?'Create account':'Sign in';
 $('#passwordCriteria').classList.toggle('hidden',!signingUp);
 $('#confirmPasswordLabel').classList.toggle('hidden',!signingUp);
 form.elements.confirmPassword.disabled=!signingUp;
 form.elements.confirmPassword.required=signingUp;
 form.elements.password.minLength=signingUp?8:1;
 form.elements.password.autocomplete=signingUp?'new-password':'current-password';
 $('#forgot').classList.toggle('hidden',signingUp);
 $('#authSwitchPrompt').textContent=signingUp?'Already have an account?':'New to Money Manager by MW?';
 $('#authSwitch').textContent=signingUp?'Sign in':'Create account';
 $('#passwordField').type='password';
 $('#passwordToggle').textContent='Show';
 $('#passwordToggle').setAttribute('aria-label','Show password');
 $('#passwordToggle').setAttribute('aria-pressed','false');
 $('#authMsg').textContent='';
}
async function refreshGoogleProvider(){
 // Only offer Google when this Supabase project can start the OAuth flow.
 const option=$('#googleOption');
 try{
  const response=await fetch(new URL('/auth/v1/settings',cfg.supabaseUrl),{
   headers:{apikey:cfg.supabaseKey},cache:'no-store',signal:AbortSignal.timeout(8000)
  });
  const enabled=response.ok&&(await response.json()).external?.google===true;
  option.classList.toggle('hidden',!enabled);
 }catch{option.classList.add('hidden');}
}
function showSignIn(){
 $('#setupMsg').classList.add('hidden');
 $('#authForm').classList.remove('hidden');
 setAuthMode('signin');
 if(authRedirectFailed){
  $('#authMsg').textContent='Sign-in was cancelled or the link expired. Please try again.';
  authRedirectFailed=false;
 }
 refreshGoogleProvider();
}
async function apiRequest(method,body){
 if(!user?.id)throw Error('Sign in again.');
 const accountId=user.id,epoch=authEpoch;
 const {data,error}=await db.auth.getSession();
 if(error)throw Error('Your session could not be verified. Sign in again.');
 const token=data.session?.access_token;
 if(!token)throw Error('Your session expired. Sign in again.');
 if(epoch!==authEpoch||data.session.user?.id!==accountId)throw Error('Account changed. Sign in again.');
 const headers={Authorization:`Bearer ${token}`};
 if(body)headers['Content-Type']='application/json';
 let response;
 try{
  response=await fetch('/api/workspace',{method,headers,body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(15000)});
 }catch{throw Error('Cloud service is unavailable. Try again.');}
 let result;
 try{result=await response.json();}catch{throw Error('Cloud service returned an invalid response.');}
 if(!response.ok){
  if(response.status===409)throw Error('Another device changed your data. Reload the page before saving again.');
  throw Error(result?.error?.message||'Cloud request failed.');
 }
 return result;
}
function accountName(){
 const metadata=user?.user_metadata;
 const value=[metadata?.full_name,metadata?.name].find(name=>typeof name==='string'&&name.trim());
 return value?.trim().slice(0,120)||'';
}
async function loadCloud(){
 const epoch=authEpoch;
 const r=await apiRequest('GET');
 if(epoch!==authEpoch)return;
 revision=r.revision??null;
 state=r.data?validate(r.data):blank();
 if(!r.data)state.profile.name=accountName();
}
async function persist(next){validate(next);if(!cloud||!user)throw Error('Sign in to save financial data.');
 const epoch=authEpoch,result=await apiRequest(revision===null?'POST':'PATCH',revision===null?{data:next}:{expectedRevision:revision,data:next});if(epoch!==authEpoch)throw Error('Account changed.');revision=result.revision;
}
async function commit(change,msg='Saved'){
 if(busy){toast('A save is already in progress.');return false;}
 const epoch=authEpoch;
 busy=true;
 try{
  const next=copy(state);
  change(next);
  await persist(next);
  if(epoch!==authEpoch)return false;
  state=next;
  render();
  toast(msg);
  return true;
 }catch(e){
  if(epoch!==authEpoch)return false;
  const message=e.message||'Save failed.';
  if($('#editor').open)$('#editError').textContent=message;
  else if($('#avatarEditor').open)$('#avatarError').textContent=message;
  else toast(message);
  return false;
 }finally{if(epoch===authEpoch)busy=false;}
}
const narrowScreen=window.matchMedia?.('(max-width: 860px)');
function setSidebarOpen(open,restore=true){
 const wasOpen=$('#shell').classList.contains('sidebar-open');
 const toggle=$('#sidebarToggle');
 $('#shell').classList.toggle('sidebar-open',open);
 $('#appSidebar').inert=!!narrowScreen?.matches&&!open;
 $('main').inert=open;
 $('#phoneNav').inert=open;
 toggle.setAttribute('aria-expanded',String(open));
 if(open)$('#closeSidebar').focus();
 else if(restore&&wasOpen)toggle.focus();
}
narrowScreen?.addEventListener('change',()=>setSidebarOpen(false,false));
setSidebarOpen(false,false);
function syncSidebar(){
 for(const b of $$('#appSidebar [data-view],#appSidebar [data-section],#phoneNav [data-view],#phoneNav [data-section]')){
  const active=b.dataset.view?b.dataset.view===view&&(view!=='home'||homeSection==='overview'):
    view==='home'&&(b.closest('#phoneNav')?homeSection!=='overview':b.dataset.section===homeSection);
  b.classList.toggle('active',active);
  if(active)b.setAttribute('aria-current','page');
  else b.removeAttribute('aria-current');
 }
}
function navigate(v,section='overview'){
 view=v;
 if(v==='home')homeSection=section;
 render();
 window.scrollTo?.({top:0,behavior:'instant'});
}
$('#sidebarToggle').onclick=()=>setSidebarOpen(true);
$('#sidebarScrim').onclick=$('#closeSidebar').onclick=()=>setSidebarOpen(false);
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&$('#shell').classList.contains('sidebar-open'))setSidebarOpen(false);
});
function navClick(e){
 const b=e.target.closest('button');
 if(!b||(!b.dataset.view&&!b.dataset.section))return;
 setSidebarOpen(false,false);
 if(b.dataset.view==='settings')settingsTab='profile';
 navigate(b.dataset.view||'home',b.dataset.section);
}
$('#appSidebar').onclick=$('#phoneNav').onclick=navClick;
$('#quickAdd').onclick=$('#phoneAdd').onclick=()=>edit('transaction');
function selectMonth(next){
 if(!/^(19\d\d|[2-9]\d{3})-(0[1-9]|1[012])$/.test(next)||view==='settings'){
  $('#month').value=month;
  return;
 }
 month=next;reportYear=Number(month.slice(0,4));$('#month').value=month;
 render();
}
// Refresh a resumed Home view without taking the user out of a historical month.
function refreshHomeDate(){
 const now=today();
 if(now===lastLocalDay||!user||view!=='home'||homeSection!=='overview'||busy||
    $('#shell').classList.contains('hidden')||$('#editor').open||$('#startForm'))return;
 const current=month===lastLocalDay.slice(0,7);
 lastLocalDay=now;
 if(current)selectMonth(now.slice(0,7));
 else render();
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshHomeDate();});
window.addEventListener?.('pageshow',refreshHomeDate);
function shiftMonth(delta){const [y,m]=month.split('-').map(Number);selectMonth(new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7));}
$('#month').onchange=e=>selectMonth(e.target.value);
$('#prevPeriod').onclick=()=>shiftMonth(-1);$('#nextPeriod').onclick=()=>shiftMonth(1);
function syncSidebarProfile(){const name=state.profile.name.trim()||accountName()||user?.email?.split('@')[0]||'My account',email=user?.email||'Personal finance',avatars=[$('#sidebarAvatar'),$('#sidebarToggleAvatar')];$('#sidebarUserName').textContent=name;$('#sidebarUserEmail').textContent=email;const initials=name.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase()||'MW';for(const avatar of avatars){if(state.profile.avatar)avatar.innerHTML=`<img src="${esc(state.profile.avatar)}" alt="">`;else avatar.textContent=initials;}}
async function decodeAvatar(file){if(typeof createImageBitmap==='function'){const bitmap=await createImageBitmap(file);return{source:bitmap,width:bitmap.width,height:bitmap.height,close:()=>bitmap.close?.()};}const url=URL.createObjectURL(file);try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('This image could not be opened.'));img.src=url;});return{source:img,width:img.naturalWidth,height:img.naturalHeight,close:()=>URL.revokeObjectURL(url)};}catch(error){URL.revokeObjectURL(url);throw error;}}
async function openAvatarEditor(file){if(!/^image\/(?:jpeg|png|webp)$/.test(file.type))throw Error('Choose a JPEG, PNG, or WebP image.');if(file.size>5*1024*1024)throw Error('Choose an image smaller than 5 MB.');const epoch=authEpoch;try{const image=await decodeAvatar(file);if(epoch!==authEpoch){image.close?.();return;}avatarBitmap=image;}catch{throw Error('This image could not be opened. Choose a JPEG, PNG, or WebP file.');}avatarRotation=0;avatarZoom=1;avatarOffsetX=0;avatarOffsetY=0;$('#avatarZoom').value='1';drawAvatarCrop();$('#avatarError').textContent='';$('#avatarEditor').showModal();}
function drawAvatarCrop(){if(!avatarBitmap)return;const canvas=$('#avatarCropCanvas'),ctx=canvas.getContext('2d'),size=canvas.width,angle=avatarRotation*Math.PI/180,w=avatarBitmap.width,h=avatarBitmap.height,boundsW=Math.abs(w*Math.cos(angle))+Math.abs(h*Math.sin(angle)),boundsH=Math.abs(w*Math.sin(angle))+Math.abs(h*Math.cos(angle)),scale=Math.max(size/boundsW,size/boundsH)*avatarZoom,drawW=boundsW*scale,drawH=boundsH*scale,maxX=Math.max(0,(drawW-size)/2),maxY=Math.max(0,(drawH-size)/2);avatarOffsetX=Math.max(-maxX,Math.min(maxX,avatarOffsetX));avatarOffsetY=Math.max(-maxY,Math.min(maxY,avatarOffsetY));ctx.clearRect(0,0,size,size);ctx.fillStyle='#fff';ctx.fillRect(0,0,size,size);ctx.save();ctx.translate(size/2+avatarOffsetX,size/2+avatarOffsetY);ctx.rotate(angle);ctx.scale(scale,scale);ctx.drawImage(avatarBitmap.source,-w/2,-h/2,w,h);ctx.restore();}
function closeAvatarEditor(){const dialog=$('#avatarEditor');if(dialog.open)dialog.close();avatarBitmap?.close?.();avatarBitmap=null;avatarDrag=null;}
$('#avatarEditorClose').onclick=closeAvatarEditor;$('#avatarCancel').onclick=closeAvatarEditor;$('#avatarEditor').addEventListener('click',e=>{if(e.target===$('#avatarEditor'))closeAvatarEditor();});$('#avatarEditor').addEventListener('close',()=>{avatarBitmap?.close?.();avatarBitmap=null;avatarDrag=null;});
$('#avatarRotateLeft').onclick=()=>{avatarRotation=(avatarRotation+270)%360;drawAvatarCrop();};$('#avatarRotateRight').onclick=()=>{avatarRotation=(avatarRotation+90)%360;drawAvatarCrop();};$('#avatarZoom').oninput=e=>{avatarZoom=Number(e.target.value);drawAvatarCrop();};
$('#avatarCropCanvas').onpointerdown=e=>{avatarDrag={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);};$('#avatarCropCanvas').onpointermove=e=>{if(!avatarDrag)return;const rect=e.currentTarget.getBoundingClientRect(),factor=e.currentTarget.width/rect.width;avatarOffsetX+=(e.clientX-avatarDrag.x)*factor;avatarOffsetY+=(e.clientY-avatarDrag.y)*factor;avatarDrag={x:e.clientX,y:e.clientY};drawAvatarCrop();};$('#avatarCropCanvas').onpointerup=()=>{avatarDrag=null;};$('#avatarCropCanvas').onpointercancel=()=>{avatarDrag=null;};
$('#avatarSave').onclick=async()=>{if(!avatarBitmap)return;const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;canvas.getContext('2d').drawImage($('#avatarCropCanvas'),0,0,256,256);const avatar=canvas.toDataURL('image/jpeg',.84);if(avatar.length>350000){$('#avatarError').textContent='This picture could not be resized small enough.';return;}if(await commit(n=>{n.profile.avatar=avatar;},'Profile picture updated'))closeAvatarEditor();};
$('#sidebarSearch').oninput=e=>{const query=e.target.value.trim().toLowerCase();let count=0;$$('#appSidebar button:not(#closeSidebar)').forEach(b=>{const match=b.textContent.toLowerCase().includes(query);b.classList.toggle('hidden',!match);if(match)count++;});$('#sidebarNoResults').classList.toggle('hidden',count>0);};
$('#appSidebar').addEventListener('click',e=>{if(e.target.closest('[data-action="sign-out"]'))signOut();});
const metric=(label,val,caption,cls='')=>`<div class="card ${cls}"><div class="muted">${label}</div><div class="metric">${val}</div><small class="muted">${caption}</small></div>`;
function progress(value,max,label='Progress'){let pc=max?value/max*100:value>0?101:0;return `<div class="bar ${pc>100?'over':''}" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${Math.min(100,Math.round(pc))}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.min(100,Math.max(0,pc))}%"></span></div>`;}
function heading(title,sub='',action=''){return `<div class="sectionhead"><div><h2>${title}</h2>${sub?`<p>${sub}</p>`:''}</div>${action}</div>`;}
function sorted(tx){return [...tx].reverse().sort((a,b)=>b.date.localeCompare(a.date));}
function budgetRows(s){const list=state.budgets.filter(b=>b.month===month);return list.length?list.map(b=>{const used=b.category==='All expenses'?s.spent:(s.group[b.category]||0);return `<div class="budgetrow"><div class="lineitem"><strong>${esc(b.name)}</strong><small>${money(used)} / ${money(b.amount)}</small></div>${progress(used,b.amount)}<div class="lineitem"><small class="${used>b.amount?'negative':''}">${used>b.amount?money(used-b.amount)+' over':money(b.amount-used)+' left'}</small><small>${Math.round(used/b.amount*100)}%</small></div></div>`}).join(''):'<div class="empty">No budgets for this month.</div>';}
function reports(){
 const toolbar=`<div class="reporttoolbar"><div class="reporttabs" role="group" aria-label="Report period"><button type="button" data-action="report-month" class="${reportMode==='month'?'selected':''}" aria-pressed="${reportMode==='month'}">Monthly</button><button type="button" data-action="report-year" class="${reportMode==='year'?'selected':''}" aria-pressed="${reportMode==='year'}">Yearly</button></div>${reportMode==='year'?`<div class="periodnav"><button type="button" data-action="year-prev" aria-label="Previous year">‹</button><input id="reportYear" type="number" min="2000" max="2100" value="${reportYear}" aria-label="Report year"><button type="button" data-action="year-next" aria-label="Next year">›</button></div>`:''}</div>`;
 if(reportMode==='month'){
  const s=stats(),label=new Date(Number(month.slice(0,4)),Number(month.slice(5))-1,1).toLocaleDateString('en-IN',{month:'long',year:'numeric'});
  return `${toolbar}<div class="cards">${metric('Expenses',money(s.spent),label+' · recorded expenses')}${metric('Income',money(s.income),label+' · recorded income')}${metric('Net cash flow',money(s.income-s.spent),'Income minus expenses')}${metric('Transactions',String(s.tx.length),label+' · all transaction types')}</div>${categoryBreakdown(s)}<section class="card">${heading('Transactions in '+esc(label),'Use the month controls above to move between periods.')}${table(sorted(s.tx))}</section>`;
 }
 const year=String(reportYear),yearTx=state.transactions.filter(t=>t.date.startsWith(year)),months=Array.from({length:12},(_,i)=>{const key=`${year}-${String(i+1).padStart(2,'0')}`,tx=yearTx.filter(t=>t.date.startsWith(key)),expenses=sum(tx.filter(t=>t.type==='expense').map(t=>t.amount)),income=sum(tx.filter(t=>t.type==='income').map(t=>t.amount));return{key,label:new Date(reportYear,i,1).toLocaleDateString('en-IN',{month:'short'}),expenses,income,net:income-expenses,count:tx.length};}),yearExpenses=sum(months.map(m=>m.expenses)),yearIncome=sum(months.map(m=>m.income)),max=Math.max(1,...months.map(m=>m.expenses));
 return `${toolbar}<div class="cards">${metric('Yearly expenses',money(yearExpenses),year+' · recorded expenses')}${metric('Yearly income',money(yearIncome),year+' · recorded income')}${metric('Net cash flow',money(yearIncome-yearExpenses),'Income minus expenses')}${metric('Transactions',String(yearTx.length),year+' · all transaction types')}</div><section class="card reportchartcard">${heading('Monthly spending','Expenses by month · '+year)}<div class="chart monthchart" role="img" aria-label="Monthly expenses for ${year}">${months.map(m=>`<div class="chartcol" title="${m.label}: ${money(m.expenses)}"><span style="height:${m.expenses/max*100}%"></span></div>`).join('')}</div><div class="monthlabels">${months.map(m=>`<span>${m.label}</span>`).join('')}</div></section><section class="card reporttable">${heading('Year breakdown','Select a month to review its transactions.') }<div class="tablewrap"><table><thead><tr><th>Month</th><th>Expenses</th><th>Income</th><th>Net</th><th>Transactions</th><th></th></tr></thead><tbody>${months.map(m=>`<tr><td><strong>${new Date(reportYear,Number(m.key.slice(5))-1,1).toLocaleDateString('en-IN',{month:'long'})}</strong></td><td class="negative">${money(m.expenses)}</td><td class="positive">${money(m.income)}</td><td class="${m.net<0?'negative':'positive'}">${money(m.net)}</td><td>${m.count}</td><td><button type="button" class="iconbtn" data-action="view-month" data-month="${m.key}">View transactions</button></td></tr>`).join('')}</tbody></table></div></section>`;
}
function budgets(s){const p=state.profile;return `<div class="cards">${metric('Monthly income plan',money(p.monthlyIncome),'Not automatically credited')}${metric('Fixed expenses plan',money(p.fixed),'Not automatically deducted')}${metric('Planned flexible money',money(p.monthlyIncome-p.fixed),'Before other spending')}${metric('Monthly savings target',money(p.savingsTarget),'Edit in Settings')}</div><section class="card">${heading('Budget envelopes','An expense can count toward more than one budget.','<button class="primary" data-action="add-budget">＋ New budget</button>')}${budgetRows(s)}${state.budgets.filter(b=>b.month===month).map(b=>`<div class="lineitem"><span>${esc(b.name)} · ${esc(b.category)}</span><span><button class="iconbtn" data-action="edit-budget" data-id="${esc(b.id)}">Edit</button> <button class="iconbtn negative" data-action="delete-budget" data-id="${esc(b.id)}">Delete</button></span></div>`).join('')}</section>`;}
function goals(){return `<section class="card" style="margin-bottom:16px">${heading('Plan your next milestone','Goal allocations do not change account balances. Record real cash movements separately.','<button class="primary" data-action="add-goal">＋ New goal</button>')}<p>Total tracked savings: <strong>${money(sum(state.goals.map(g=>g.saved)))}</strong></p></section><div class="goalgrid">${state.goals.map(g=>`<section class="card"><h2>${esc(g.name)}</h2><div class="metric">${money(g.saved)}</div><small>of ${money(g.target)} · ${Math.round(g.saved/g.target*100)}%</small>${progress(g.saved,g.target)}<small>${g.date?'Target date: '+esc(g.date):'No deadline'}</small><div class="goalactions"><button data-action="contribute" data-id="${esc(g.id)}">＋ Allocate</button><button data-action="edit-goal" data-id="${esc(g.id)}">Edit</button><button class="negative" data-action="delete-goal" data-id="${esc(g.id)}">Delete</button></div></section>`).join('')||'<div class="card empty">No goals yet.</div>'}</div>`;}
function settings(){
 const p=state.profile,sections=[['profile','Profile','<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-3.4 3.1-5.3 7-5.3s6.5 1.9 7 5.3"/></svg>'],['theme','Theme','<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M12 3.5a8.5 8.5 0 0 0 0 17"/></svg>'],['privacy','Data & Privacy','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 19 6v5c0 4.6-2.8 7.8-7 10-4.2-2.2-7-5.4-7-10V6z"/><path d="m9 12 2 2 4-4"/></svg>']],settingsNav=`<aside class="settings-nav"><button type="button" class="settings-home" data-action="nav-home"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/></svg><span>Back to Home</span></button><span class="sidebar-caption">SETTINGS</span><nav aria-label="Settings">${sections.map(([id,label,icon])=>`<button type="button" data-action="settings-section" data-section="${id}" class="${settingsTab===id?'active':''}">${icon}<span>${label}</span></button>`).join('')}</nav></aside>`;
 let panel;
 if(settingsTab==='theme')panel=`<section class="card settings-panel">${heading('Theme','Choose how Money Manager by MW looks on this device.')}<div class="theme-choices" role="group" aria-label="Color theme"><button type="button" data-action="theme-choice" data-theme="light" aria-pressed="${document.documentElement.dataset.theme==='light'}" class="theme-choice ${document.documentElement.dataset.theme==='light'?'selected':''}"><span aria-hidden="true">☼</span><strong>Light</strong><small>White and pale sage</small></button><button type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${document.documentElement.dataset.theme==='dark'}" class="theme-choice ${document.documentElement.dataset.theme==='dark'?'selected':''}"><span aria-hidden="true">◐</span><strong>Dark</strong><small>Deep green glass</small></button></div></section>`;
 else if(settingsTab==='privacy')panel=`<section class="card stack settings-panel">${heading('Data & privacy')}<p><strong>Private account</strong> · ${esc(user?.email||'Signed in')}</p><p>${cloud?'Your records are stored in your authenticated Supabase workspace.':'Your records stay in this browser’s local storage. This is not an authenticated or encrypted vault.'}</p><button data-action="sign-out">Sign out</button><button data-action="backup">Download JSON backup</button><button data-action="import">Import JSON backup</button><button data-action="csv">Export all transactions CSV</button><p>Import replaces your current workspace. Keep backups private because they contain financial data.</p><button class="negative" data-action="reset">Clear workspace</button></section>`;
 else panel=`<section class="card settings-panel">${heading('Financial profile','Expenses before the opening date count toward spending only. Only transactions from the opening date onward change your balance.')}<form id="profileForm" class="stack"><div class="profile-photo-row"><div id="profileAvatarPreview" class="profile-photo">${p.avatar?`<img src="${esc(p.avatar)}" alt="Profile picture">`:esc((p.name||user?.email||'MW').split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase())}</div><div class="profile-photo-controls"><strong>Profile picture</strong><small class="muted">JPEG, PNG, or WebP · crop, zoom, and rotate before saving</small><input id="profilePicture" class="hidden" type="file" accept="image/jpeg,image/png,image/webp"><button type="button" data-action="choose-avatar">Choose picture</button>${p.avatar?'<button type="button" data-action="remove-avatar" class="iconbtn negative">Remove picture</button>':''}</div></div><label>Name<input name="name" maxlength="120" value="${esc(p.name)}"></label><div class="formgrid"><label>Opening bank balance<input name="opening" type="number" step="0.01" required value="${p.opening}"></label><label>Opening cash<input name="cash" type="number" min="0" step="0.01" required value="${p.cash}"></label><label class="wide">Opening date<input name="openingDate" type="date" max="${today()}" required value="${p.openingDate}"></label>${[['monthlyIncome','Monthly income plan'],['fixed','Fixed expenses plan'],['dailyBudget','Daily cap (₹, 0 = none)'],['savingsTarget','Monthly savings reserve']].map(([k,l])=>`<label>${l}<input name="${k}" type="number" min="0" step="0.01" required value="${p[k]}"></label>`).join('')}</div><p class="muted">Daily allowance recalculates from your current balance after the monthly savings reserve, then adjusts the remaining daily amount after spending. The optional daily cap limits the calculated amount.</p><div id="profileDraftNote" class="lineitem" hidden><small>Unsaved changes in this tab</small><button type="button" class="text-button" data-action="discard-profile">Discard changes</button></div><button type="submit" class="primary">Save profile</button></form></section>`;
 return `<div class="settings-layout">${settingsNav}<div class="settings-content">${panel}</div></div>`;
}
// Keep partially edited fields in this tab only, separate from the saved profile.
function bindProfileForm(){
 const form=$('#profileForm');
 const numeric=['opening','cash','monthlyIncome','fixed','dailyBudget','savingsTarget'];
 const fields=['name','openingDate',...numeric];
 if(profileDraft){
  for(const key of fields)form.elements[key].value=profileDraft[key];
  $('#profileDraftNote').hidden=false;
 }
 form.oninput=e=>{
  if(!fields.includes(e.target.name))return;
  const values=Object.fromEntries(fields.map(key=>[key,form.elements[key].value]));
  profileDraft=fields.some(key=>values[key]!==String(state.profile[key]))?values:null;
  $('#profileDraftNote').hidden=!profileDraft;
 };
 form.onsubmit=async e=>{
  e.preventDefault();
  const data=new FormData(form),submitted=profileDraft;
  const saved=await commit(n=>{
   n.profile.name=String(data.get('name')).trim();
   n.profile.openingDate=String(data.get('openingDate'));
   for(const key of numeric)n.profile[key]=round(data.get(key));
  },'Profile saved');
  if(saved&&profileDraft===submitted){
   profileDraft=null;
   if(view==='settings'&&settingsTab==='profile')render();
  }
 };
 $('#profilePicture').onchange=async e=>{
  const file=e.target.files[0];
  e.target.value='';
  if(!file)return;
  try{await openAvatarEditor(file);}
  catch(error){toast(error.message||'Picture could not be saved.');}
 };
}
function render(){
 if($('#shell').classList.contains('hidden'))return;
 const s=stats(),sectionTitles={overview:'Home',reports:'Reports',budgets:'Budgets',goals:'Goals'},pages={overview:dashboard,reports,budgets,goals};
 $('#pageTitle').textContent=view==='home'?sectionTitles[homeSection]:view==='settings'?({profile:'Profile settings',theme:'Theme settings',privacy:'Data & privacy'}[settingsTab]):titles[view];
 const insights=view==='home'&&homeSection!=='overview';
 const tabs=insights?`<div class="home-tabs" role="group" aria-label="Insights">${
  ['reports','budgets','goals'].map(key=>`<button type="button" data-action="home-section-${key}" aria-pressed="${homeSection===key}">${sectionTitles[key]}</button>`).join('')}</div>`:'';
 const page=view==='home'?pages[homeSection](s):({transactions,settings})[view](s);
 $('#content').innerHTML=tabs+page;
 syncSidebar();syncSidebarProfile();
 $('#periodNav').classList.toggle('hidden',view==='settings'||(insights&&(homeSection==='goals'||(homeSection==='reports'&&reportMode==='year'))));
 $('#quickAdd').classList.toggle('hidden',view!=='home'||insights);
 if(view==='home'&&!insights)startBudgetForm();
 setNotice(notice);
 if(view==='transactions'){filterLedger();$('#search').oninput=e=>{filters.search=e.target.value;filterLedger()};$('#typeFilter').onchange=e=>{filters.type=e.target.value;filterLedger()};$('#categoryFilter').onchange=e=>{filters.category=e.target.value;filterLedger()};}
 if(view==='home'&&homeSection==='reports'&&reportMode==='year')$('#reportYear').onchange=e=>{const y=Number(e.target.value);if(Number.isInteger(y)&&y>=2000&&y<=2100){reportYear=y;render();}};
 if(view==='settings'&&settingsTab==='profile')bindProfileForm();
}
function field(label,name,type,value,extra=''){return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;}
function selectField(label,name,arr,val){return `<label>${label}<select name="${name}">${options(arr,val)}</select></label>`;}
function edit(kind,id){
 const entity=kind==='transaction'?state.transactions.find(x=>x.id===id):kind==='budget'?state.budgets.find(x=>x.id===id):state.goals.find(x=>x.id===id);
 currentEditor={kind,id};$('#editor').classList.toggle('transaction-editor',kind==='transaction');$('#dialogSave').textContent='Save';
 $('#dialogTitle').textContent=kind==='contribute'?'Allocate savings':`${id?'Edit':'Add'} ${kind}`;
 let html='';const pos='min="0.01" max="10000000000" step="0.01" required';
 if(kind==='transaction'){
  const t=entity||{type:'expense',description:'',amount:'',date:today(),category:categories[0],method:'UPI',account:'bank'};
  $('#dialogTitle').textContent=`${id?'Edit':'Add'} ${t.type}`;$('#dialogSave').textContent=id?'Save changes':`Save ${t.type}`;
  const typeButtons=['expense','income','transfer'].map(type=>`<button type="button" class="transaction-type ${t.type===type?'selected':''}" data-transaction-type="${type}" aria-pressed="${t.type===type}">${type[0].toUpperCase()+type.slice(1)}</button>`).join('');
  const categorySelect=selectField('Category','category',[...new Set(t.type==='expense'?[...categories,t.category]:categories)],t.category);
  html=`<div class="transaction-entry"><div class="transaction-types" role="group" aria-label="Transaction type">${typeButtons}</div><input type="hidden" name="type" value="${esc(t.type)}"><label class="amount-entry"><span>AMOUNT · INR</span><span class="amount-display"><b>₹</b><input id="transactionAmount" name="amount" type="number" value="${esc(t.amount)}" ${pos} inputmode="decimal" placeholder="0.00" aria-label="Amount in rupees"></span></label><div class="formgrid transaction-details"><div class="wide">${field('Description','description','text',t.description,'required maxlength="120" placeholder="What was this for?"')}</div>
   <div class="wide transaction-date">
    <label for="transactionDate">Choose date</label>
    <div class="date-controls">
     <button type="button" data-date-offset="0">Today</button>
     <button type="button" data-date-offset="-1">Yesterday</button>
     <input id="transactionDate" type="date" name="date" value="${esc(t.date)}" required max="${today()}" aria-describedby="dateNote">
    </div>
    <p id="dateNote" class="date-note hidden" role="status"></p>
   </div>
   <div id="categoryWrap" class="wide category-wrap ${t.type==='expense'?'':'hidden'}">${categorySelect}</div>${selectField('Payment method','method',methods,t.method)}${selectField('Account','account',['bank','cash'],t.account)}</div><p id="transferNote" class="transfer-note ${t.type==='transfer'?'':'hidden'}">Transfers move money between bank and cash without counting as income or expense.</p></div>`;
 }else if(kind==='budget'){const b=entity||{name:'',amount:'',category:'All expenses',month};html=`<div class="formgrid"><div class="wide">${field('Budget name','name','text',b.name,'required maxlength="120"')}</div>${field('Limit (₹)','amount','number',b.amount,pos)}${field('Month','month','month',b.month,'required')}<div class="wide">${selectField('Category','category',[...new Set(['All expenses',...categories,b.category])],b.category)}</div></div>`;
 }else if(kind==='goal'){const g=entity||{name:'',target:'',saved:0,date:''};html=`<div class="formgrid"><div class="wide">${field('Goal name','name','text',g.name,'required maxlength="120"')}</div>${field('Target (₹)','target','number',g.target,pos)}${field('Already saved (₹)','saved','number',g.saved,'min="0" step="0.01" required')}${field('Target date (optional)','date','date',g.date||'')}</div>`;
 }else if(kind==='contribute'){html=`<div class="stack"><p>${esc(entity.name)} · ${money(entity.saved)} saved</p>${field('Amount to allocate (₹)','amount','number','',pos)}</div>`;}
 $('#fields').innerHTML=html;
 if(kind==='transaction'){
  const type=$('#fields input[name=type]'),method=$('#fields select[name=method]'),account=$('#fields select[name=account]'),cat=$('#fields select[name=category]');
  const dateInput=$('#transactionDate'),dateNote=$('#dateNote');
  const shortcuts=$$('#fields [data-date-offset]');
  const syncDate=()=>{
   const expense=type.value==='expense';
   dateInput.min=expense?'':state.profile.openingDate;
   dateInput.max=today();
   for(const button of shortcuts){
    const day=localDate(Number(button.dataset.dateOffset));
    button.disabled=day<dateInput.min;
    button.setAttribute('aria-pressed',String(dateInput.value===day));
   }
   const beforeOpening=dateInput.value&&dateInput.value<state.profile.openingDate;
   dateNote.classList.toggle('hidden',!beforeOpening);
   dateNote.textContent=beforeOpening?(expense
    ?`This expense predates your opening balance (${state.profile.openingDate}). It will count toward spending without changing your balance.`
    :`Choose a date on or after ${state.profile.openingDate} for this ${type.value}.`):'';
  };
  for(const button of shortcuts)button.onclick=()=>{
   dateInput.value=localDate(Number(button.dataset.dateOffset));
   syncDate();
  };
  dateInput.oninput=dateInput.onchange=syncDate;
  syncDate();
  const setType=value=>{type.value=value;syncDate();$$('#fields [data-transaction-type]').forEach(button=>{const active=button.dataset.transactionType===value;button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));});if(value==='expense'){if(cat.value==='Income'||cat.value==='Transfer')cat.value=categories[0];$('#categoryWrap').classList.remove('hidden');if(method.value==='Bank transfer')method.value='UPI';}else{$('#categoryWrap').classList.add('hidden');}if(value==='transfer'){method.value='Bank transfer';$('#transferNote').classList.remove('hidden');}else{$('#transferNote').classList.add('hidden');if(account.value==='cash'&&method.value!=='Cash')method.value='Cash';if(account.value==='bank'&&method.value==='Cash')method.value='UPI';}$('#dialogTitle').textContent=`${id?'Edit':'Add'} ${value}`;$('#dialogSave').textContent=id?'Save changes':`Save ${value}`;};
  $$('#fields [data-transaction-type]').forEach(button=>button.onclick=()=>setType(button.dataset.transactionType));
  method.onchange=()=>{if(type.value!=='transfer')account.value=method.value==='Cash'?'cash':'bank';};account.onchange=()=>{if(type.value!=='transfer'){if(account.value==='cash')method.value='Cash';else if(method.value==='Cash')method.value='UPI';}};
 }
 $('#dialogSave').disabled=$('#addAnother').disabled=false;
 $('#addAnother').hidden=kind!=='transaction'||!!id;
 $('#editError').textContent='';
 $('#editor .eyebrow').textContent=id?'Edit record':'New record';
 $('#editor').showModal();
 if(kind==='transaction')$('#transactionAmount').focus();
}
$$('#editor .close').forEach(x=>x.onclick=()=>{if(!$('#dialogSave').disabled)$('#editor').close();});
$('#editor').addEventListener('cancel',e=>{if($('#dialogSave').disabled)e.preventDefault();});
$('#editForm').onsubmit=async e=>{
 e.preventDefault();
 const editor=currentEditor;
 if(!editor)return;
 if(busy){$('#editError').textContent='A save is in progress. Please try again shortly.';return;}
 const f=new FormData(e.target),{kind,id}=editor;
 $('#dialogSave').disabled=$('#addAnother').disabled=true;
 const val=k=>String(f.get(k)||'').trim(),num=k=>round(f.get(k));
 const newId=id||uid();
 const expense=kind==='transaction'&&val('type')==='expense';
 const another=e.submitter?.id==='addAnother'&&kind==='transaction'&&!id;
 $('#editError').textContent='';
 const date=val('date');
 const dateChanged=expense&&(!id||state.transactions.find(t=>t.id===id)?.date!==date);
 const showSaved=dateChanged&&(date<today()||date.slice(0,7)!==month);
 const ok=await commit(n=>{
  let item,list;
  if(kind==='transaction'){
   item={id:newId,type:val('type'),description:val('description'),amount:num('amount'),date,category:val('type')==='income'?'Income':val('type')==='transfer'?'Transfer':val('category'),method:val('method'),account:val('account')};
   list=n.transactions;
  }else if(kind==='budget'){
   item={id:newId,name:val('name'),amount:num('amount'),month:val('month'),category:val('category')};
   list=n.budgets;
  }else if(kind==='goal'){
   item={id:newId,name:val('name'),target:num('target'),saved:num('saved'),date};
   list=n.goals;
  }else{
   const g=n.goals.find(x=>x.id===id);
   g.saved=round(g.saved+num('amount'));
   return;
  }
  const i=list.findIndex(x=>x.id===newId);
  if(kind==='transaction'){
   if(i<0)item.createdAt=new Date().toISOString();
   else if(list[i].createdAt)item.createdAt=list[i].createdAt;
  }
  if(i<0)list.push(item);else list[i]=item;
 },showSaved?`Expense saved for ${date}`:'Saved successfully');
 if(currentEditor!==editor)return;
 $('#dialogSave').disabled=$('#addAnother').disabled=false;
 if(ok){
  $('#editor').close();
  if(showSaved)revealTransaction(date,newId);
  if(another){
   edit('transaction');
   $('#transactionDate').value=date;
   $('#transactionDate').onchange();
   if(val('type')!=='expense')$('#fields [data-transaction-type="'+val('type')+'"]').click();
  }
 }
};
function download(name,body,type){const u=URL.createObjectURL(new Blob([body],{type}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function confirmAction(title,note,action){
 const dialog=$('#confirmDialog');
 if(dialog.open)return Promise.resolve(false);
 const epoch=authEpoch;
 $('#confirmTitle').textContent=title;
 $('#confirmNote').textContent=note;
 $('#confirmAction').textContent=action;
 dialog.returnValue='';
 return new Promise(resolve=>{
  dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'&&epoch===authEpoch),{once:true});
  dialog.showModal();
 });
}
async function deleteRecord(kind,id){
 const collection={transaction:'transactions',budget:'budgets',goal:'goals'}[kind];
 if(!collection)return;
 const index=state[collection].findIndex(t=>t.id===id);
 const record=state[collection][index];
 if(!record)return;
 const epoch=authEpoch;
 if(!await confirmAction('Delete '+kind+'?',record.description||record.name,'Delete')||epoch!==authEpoch)return;
 if(!await commit(n=>{n[collection]=n[collection].filter(t=>t.id!==id);},'Deleted'))return;
 const snapshot={collection,index,record,epoch};
 undoRecord=snapshot;
 const button=document.createElement('button');
 button.textContent='Undo';
 button.onclick=async()=>{
  if(snapshot!==undoRecord||snapshot.epoch!==authEpoch||busy)return;
  await commit(n=>{n[collection].splice(index,0,record);},'Restored');
 };
 const el=$('#toast');
 el.append(button);
 clearTimeout(toastTimer);
 toastTimer=setTimeout(()=>{if(undoRecord===snapshot){el.style.display='none';el.textContent='';undoRecord=null;}},10000);
}
$('#content').onclick=async e=>{
 const el=e.target.closest('button');
 if(!el)return;
 const {action:a,id,dailyDate,week,section}=el.dataset;
 if(dailyDate)return showDailyExpenses(dailyDate);
 if(week)return changeWeek(Number(week));
 if(!a)return;
 if(a==='sign-out')return signOut();
 if(a==='toggle-balance'){
  balanceHidden=!balanceHidden;
  render();$('.eye')?.focus({preventScroll:true});return;
 }
 if(a==='skip-setup'){skippedSetup=true;return render();}
 if(a==='discard-profile'){profileDraft=null;return render();}
 if(a==='settings-section'){settingsTab=section;return render();}
 if(a==='nav-privacy'){settingsTab='privacy';return navigate('settings');}
 if(a==='theme-choice'){theme(el.dataset.theme);return render();}
 if(a==='jump-current-month')return selectMonth(today().slice(0,7));
 if(a==='nav-budgets'||a==='nav-goals'||a==='nav-reports')return navigate('home',a.slice(4));
 if(a.startsWith('nav-'))return navigate(a.slice(4));
 if(a.startsWith('add-'))return edit(a.slice(4));
 if(a.startsWith('edit-'))return edit(a.slice(5),id);
 if(a==='contribute')return edit(a,id);
 if(a.startsWith('delete-'))return deleteRecord(a.slice(7),id);
 if(a==='csv-filtered'||a==='csv')return csv(a==='csv-filtered');
 if(a==='backup')return download('money-manager-by-mw-backup.json',JSON.stringify(state,null,2),'application/json');
 if(a==='import')return $('#importFile').click();
 if(a==='choose-avatar')return $('#profilePicture').click();
 if(a==='remove-avatar'&&await confirmAction('Remove profile picture?','Your initials will appear instead.','Remove')){
  await commit(n=>{n.profile.avatar='';},'Profile picture removed');
 }
 if(a==='reset'&&await confirmAction('Clear this workspace?','All transactions, budgets, goals and profile settings will be lost. Download a backup first.','Clear everything')){
  if(await commit(n=>Object.assign(n,blank()),'Workspace cleared')){
   profileDraft=null;resetDashboard();
   filters={search:'',type:'all',category:'all'};
   month=today().slice(0,7);reportYear=Number(month.slice(0,4));$('#month').value=month;
   navigate('home');
  }
 }
};
$('#importFile').onchange=async e=>{
 const f=e.target.files[0],epoch=authEpoch;
 e.target.value='';
 if(!f)return;
 try{
  if(f.size>10e6)throw Error('Backup too large');
  const imported=validate(JSON.parse(await f.text()));
  if(epoch!==authEpoch)return;
  if(!await confirmAction('Replace your workspace?',`Import ${imported.transactions.length} transactions and replace the current records, budgets, savings goals and profile.`,'Replace records'))return;
  if(await commit(n=>Object.assign(n,imported),'Backup imported')){
   profileDraft=null;resetDashboard();
   filters={search:'',type:'all',category:'all'};
   month=sorted(state.transactions)[0]?.date.slice(0,7)||today().slice(0,7);
   reportYear=Number(month.slice(0,4));$('#month').value=month;
   navigate('home');
  }
 }catch(err){if(epoch===authEpoch)toast(err.message);}
};
function setAuthPending(pending){
 authPending=pending;
 $('#authForm').setAttribute('aria-busy',String(pending));
 for(const button of $$('#authForm button'))button.disabled=pending;
}
function changeAuthMode(mode){
 const form=$('#authForm');
 setAuthMode(mode,form.elements.email.value.trim());
 (mode==='signup'?form.elements.fullName:form.elements.email).focus();
}
function showAccountHelp(){
 const form=$('#authForm');
 form.elements.password.value='';
 $('#authMsg').textContent='';
 if(!$('#accountHelp').open)$('#accountHelp').showModal();
}
$('#createFromHelp').onclick=()=>{
 $('#accountHelp').close();
 changeAuthMode('signup');
};
$('#retrySignIn').onclick=()=>{
 $('#accountHelp').close();
 $('#passwordField').focus();
};
async function authAction(action){
 const message=$('#authMsg'),form=$('#authForm');
 if(authPending)return;
 if(!db){message.textContent='Secure sign-in is not configured.';return;}
 const {email,password,confirmPassword,fullName}=form.elements;
 if(action==='reset'){
  if(!email.reportValidity())return;
 }else if(action!=='google'&&!form.reportValidity())return;
 if(action==='signup'){
  if(!fullName.value.trim()||fullName.value.trim().length>120){
   message.textContent='Enter your name using up to 120 characters.';
   fullName.focus();
   return;
  }
  if(password.value!==confirmPassword.value){
   message.textContent='Passwords do not match.';
   confirmPassword.focus();
   return;
  }
 }
 const redirectTo=location.origin+location.pathname;
 const address=email.value.trim();
 setAuthPending(true);
 message.textContent=action==='google'?'Connecting to Google…':'Please wait…';
 try{
  let result;
  if(action==='google'){
   result=await db.auth.signInWithOAuth({provider:'google',options:{redirectTo}});
  }else if(action==='signin'){
   result=await db.auth.signInWithPassword({email:address,password:password.value});
  }else if(action==='signup'){
   result=await db.auth.signUp({
    email:address,password:password.value,
    options:{emailRedirectTo:redirectTo,data:{full_name:fullName.value.trim()}}
   });
  }else if(action==='reset'){
   result=await db.auth.resetPasswordForEmail(address,{redirectTo});
  }else throw Error('Please select a sign-in method.');
  if(result.error)throw result.error;
  if(action==='google')return;
  if(action==='signup'&&!result.data.session){
   setAuthMode('signin',address);
   message.textContent='Check your email to confirm your account, then sign in.';
  }else if(action==='reset'){
   message.textContent='If this email has an account, check your inbox for a password reset link.';
  }else message.textContent='Signed in.';
 }catch(error){
  // Supabase gives the same answer for an unknown email and an incorrect password.
  if(action==='signin'&&(error.code==='invalid_credentials'||error.message==='Invalid login credentials')){
   showAccountHelp();
  }else if(error.code==='email_not_confirmed'){
   message.textContent='Confirm your email before signing in. Check your inbox for the confirmation link.';
  }else if(action==='google'){
   message.textContent='Google sign-in is unavailable. Try again or sign in with email.';
  }else message.textContent=error.message||'Unable to connect. Please try again.';
 }finally{setAuthPending(false);}
}
$('#authForm').onsubmit=e=>{e.preventDefault();authAction(authMode);};
$('#authSwitch').onclick=()=>changeAuthMode(authMode==='signin'?'signup':'signin');
$('#googleAuth').onclick=()=>authAction('google');
$('#passwordToggle').onclick=()=>{const field=$('#passwordField'),visible=field.type==='password';field.type=visible?'text':'password';$('#passwordToggle').textContent=visible?'Hide':'Show';$('#passwordToggle').setAttribute('aria-label',visible?'Hide password':'Show password');$('#passwordToggle').setAttribute('aria-pressed',String(visible));};$('#forgot').onclick=()=>authAction('reset');
$('#content').addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;const a=b.dataset.action;if(a.startsWith('home-section-')){homeSection=a.slice('home-section-'.length);render();}else if(a==='report-month'){reportMode='month';render();}else if(a==='report-year'){reportMode='year';reportYear=Number(month.slice(0,4));render();}else if(a==='year-prev'||a==='year-next'){reportYear=Math.max(2000,Math.min(2100,reportYear+(a==='year-prev'?-1:1)));render();}else if(a==='view-month'){month=b.dataset.month;reportYear=Number(month.slice(0,4));reportMode='month';$('#month').value=month;navigate('transactions');}});
function clearWorkspaceUI(){
 profileDraft=null;
 for(const id of ['#editor','#confirmDialog','#accountHelp','#recoveryDialog']){
  const dialog=$(id);
  if(dialog.open)dialog.close();
 }
 closeAvatarEditor();
 $('#avatarCropCanvas').getContext?.('2d')?.clearRect(0,0,512,512);
 $('#fields').textContent='';
 $('#content').textContent='';
 $('#editError').textContent='';
 $('#importFile').value='';
 $('#sidebarSearch').value='';
 $('#sidebarNoResults').classList.add('hidden');
 $$('#appSidebar button').forEach(b=>b.classList.remove('hidden'));
 for(const id of ['#sidebarUserName','#sidebarUserEmail','#sidebarToggleAvatar','#sidebarAvatar','#toast'])$(id).textContent='';
 clearTimeout(toastTimer);$('#toast').style.display='none';setNotice('');
 $('#authForm').reset();
 $('#recoveryForm').reset?.();
 $('#workspaceActions').classList.add('hidden');
 setSidebarOpen(false,false);
 view='home';homeSection='overview';settingsTab='profile';
 lastLocalDay=today();month=lastLocalDay.slice(0,7);reportMode='month';reportYear=Number(month.slice(0,4));
 filters={search:'',type:'all',category:'all'};currentEditor=null;
 resetDashboard();
}
function beginLoading(){
 showSetup('Checking your saved session…');
 $('#authTitle').textContent='Money Manager by MW';
 $('#authSubtitle').textContent='Opening your workspace…';
 $('#workspaceActions').classList.add('hidden');
}
async function openWorkspace(epoch){
 if(!user||authRecovery||epoch!==authEpoch)return;
 beginLoading();
 try{
  await loadCloud();
  if(epoch!==authEpoch)return;
  notice='';showApp();
 }catch(error){
  if(epoch!==authEpoch)return;
  showSetup(error.message||'Check your connection and try again.');
  $('#authTitle').textContent='Couldn’t load your workspace';
  $('#authSubtitle').textContent='You are signed in. Your records are still private.';
  $('#workspaceActions').classList.remove('hidden');
 }
}
async function signOut(){
 if(busy){toast('Please finish saving first.');return;}
 const epoch=authEpoch;
 try{
  const result=await db.auth.signOut({scope:'local'});
  if(result.error)throw result.error;
  if(epoch===authEpoch)await sessionChanged(null,'SIGNED_OUT');
 }catch{
  const msg='Could not sign out. Check your connection and try again.';
  if($('#recoveryDialog').open)$('#recoveryMessage').textContent=msg;
  else if($('#shell').classList.contains('hidden'))$('#setupMsg').textContent=msg;
  else toast(msg);
 }
}
$('#workspaceRetry').onclick=()=>openWorkspace(authEpoch);
$('#leaveWorkspace').onclick=signOut;
$('#cancelRecovery').onclick=signOut;
$('#recoveryDialog').addEventListener('cancel',e=>{e.preventDefault();if(!$('#savePassword').disabled)signOut();});
$('#recoveryForm').onsubmit=async e=>{
 e.preventDefault();
 if(!authRecovery||$('#savePassword').disabled)return;
 const {newPassword,repeatPassword}=e.target.elements;
 const message=$('#recoveryMessage'),epoch=authEpoch;
 if(newPassword.value.length<8||newPassword.value!==repeatPassword.value){
  message.textContent='Use at least 8 characters and make sure both passwords match.';return;
 }
 $('#savePassword').disabled=$('#cancelRecovery').disabled=true;
 message.textContent='Updating password…';
 try{
  const result=await db.auth.updateUser({password:newPassword.value});
  if(epoch!==authEpoch)return;
  if(result.error)throw result.error;
  e.target.reset();
  await signOut();
  if(!user)$('#authMsg').textContent='Password updated. Sign in with your new password.';
 }catch(error){if(epoch===authEpoch)message.textContent=error.message||'Please try again.';}
 finally{$('#savePassword').disabled=$('#cancelRecovery').disabled=false;}
};
async function sessionChanged(session,event){
 if(authRecovery&&session&&event!=='PASSWORD_RECOVERY')return;
 const epoch=++authEpoch;
 showAuth();clearWorkspaceUI();
 user=session?.user||null;
 busy=false;state=blank();revision=null;
 authRecovery=!!user&&event==='PASSWORD_RECOVERY';
 if(authRecovery){
  showSetup('Finish your password reset to continue.');
  $('#authTitle').textContent='Reset password';
  $('#authSubtitle').textContent='';
  $('#recoveryMessage').textContent='';
  $('#recoveryDialog').showModal();
  return;
 }
 if(!user){showSignIn();return;}
 await openWorkspace(epoch);
}
function safePublicKey(value){if(typeof value!=='string'||!value)return false;if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(value))return true;if(value.startsWith('sb_secret_'))return false;const parts=value.split('.');if(parts.length!==3)return false;try{const encoded=parts[1].replace(/-/g,'+').replace(/_/g,'/'),payload=JSON.parse(atob(encoded+'='.repeat((4-encoded.length%4)%4)));return payload.role==='anon';}catch{return false;}}
async function init(){if(!cloud){showSetup('Sign-in is required to use Money Manager by MW. Configure the Supabase project URL and publishable key to enable accounts. Existing browser data has not been deleted; it stays hidden while the site is locked.');return;}
 const redirect=new URL(location.href);
 const authHash=new URLSearchParams(redirect.hash.slice(1));
 authRedirectFailed=redirect.searchParams.has('error')||authHash.has('error');
 if(authRedirectFailed){
  for(const key of ['error','error_code','error_description','error_uri']){
   redirect.searchParams.delete(key);
   authHash.delete(key);
  }
  if(redirect.hash.includes('error='))redirect.hash=authHash.toString();
  history.replaceState(history.state,'',redirect.href);
 }
 beginLoading();try{const parsedUrl=new URL(cfg.supabaseUrl);if(parsedUrl.protocol!=='https:'||!safePublicKey(cfg.supabaseKey))throw Error('Use an HTTPS Supabase URL and a publishable key (or legacy anon key). Secret/service-role keys are not allowed.');await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';const timer=setTimeout(()=>reject(Error('Sign-in timed out. Reload and try again.')),15000);script.onload=()=>{clearTimeout(timer);resolve();};script.onerror=()=>{clearTimeout(timer);reject(Error('Could not load the Supabase sign-in client. Reload and try again.'));};document.head.append(script);});db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseKey);db.auth.onAuthStateChange((event,session)=>{if(event==='TOKEN_REFRESHED'||event==='USER_UPDATED'||(event==='SIGNED_IN'&&user?.id===session?.user?.id))return;setTimeout(()=>sessionChanged(session,event),0);});}catch(e){showSetup(`Secure sign-in is unavailable: ${e.message}`);}}
init();
