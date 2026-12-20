'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const cfg=window.FINFLOW_CONFIG||{}, cloud=Boolean(cfg.supabaseUrl&&cfg.supabaseKey);
const categories=['Food & beverages','Cigarettes','Travel & petrol','Groceries','College & education','Rent & electricity','Shopping','Electronics','Entertainment','Subscriptions','Healthcare','Other'];
const methods=['UPI','Cash','Card','Bank transfer'];
const colors=['#a9bec6','#c0b6c9','#a9bba9','#c8b8a4','#8fa9b7','#bfa09c','#9ea9a4'];
const titles={home:'Home',transactions:'Transactions',settings:'Settings'};
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2,minimumFractionDigits:0}).format(n);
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
function adaptiveDailyBudget(s){const now=today(),day=Number(now.slice(8)),year=Number(now.slice(0,4)),monthIndex=Number(now.slice(5,7)),daysInMonth=new Date(year,monthIndex,0).getDate(),daysLeft=daysInMonth-day+1,daysAfterToday=Math.max(0,daysLeft-1),reserve=Math.max(0,state.profile.savingsTarget),available=Math.max(0,round(s.balance-reserve)),availableAtStart=Math.max(0,round(s.balance+s.daily-reserve)),autoToday=daysLeft?round(availableAtStart/daysLeft):0,autoFuture=daysAfterToday?round(available/daysAfterToday):0,cap=Math.max(0,state.profile.dailyBudget),todayLimit=cap?Math.min(autoToday,cap):autoToday,perDayAfterToday=cap?Math.min(autoFuture,cap):autoFuture;return{todayLimit,remainingToday:round(todayLimit-s.daily),available,reserve,daysAfterToday,perDayAfterToday};}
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
function toast(msg){const el=$('#toast');el.textContent=msg;el.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.style.display='none',4000);}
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
  response=await fetch('/api/workspace',{method,headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});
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
async function commit(change,msg='Saved'){if(busy){toast('A save is already in progress.');return false;}busy=true;try{const next=copy(state);change(next);await persist(next);state=next;render();toast(msg);return true;}catch(e){toast(e.message||'Save failed.');return false;}finally{busy=false;}}
function setSidebarOpen(open){const shell=$('#shell'),toggle=$('#sidebarToggle');shell.classList.toggle('sidebar-open',open);toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Close navigation':'Open navigation');}
function syncSidebar(){ $$('#appSidebar [data-view],#appSidebar [data-section]').forEach(b=>{const active=b.dataset.view?b.dataset.view===view&&(view!=='home'||homeSection==='overview'):view==='home'&&b.dataset.section===homeSection;b.classList.toggle('active',active);}); }
function syncSidebarProfile(){const name=state.profile.name.trim()||accountName()||user?.email?.split('@')[0]||'My account',email=user?.email||'Personal finance',avatars=[$('#sidebarAvatar'),$('#sidebarToggleAvatar')];$('#sidebarUserName').textContent=name;$('#sidebarUserEmail').textContent=email;const initials=name.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase()||'MW';for(const avatar of avatars){if(state.profile.avatar)avatar.innerHTML=`<img src="${esc(state.profile.avatar)}" alt="">`;else avatar.textContent=initials;}}
async function decodeAvatar(file){if(typeof createImageBitmap==='function'){const bitmap=await createImageBitmap(file);return{source:bitmap,width:bitmap.width,height:bitmap.height,close:()=>bitmap.close?.()};}const url=URL.createObjectURL(file);try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('This image could not be opened.'));img.src=url;});return{source:img,width:img.naturalWidth,height:img.naturalHeight,close:()=>URL.revokeObjectURL(url)};}catch(error){URL.revokeObjectURL(url);throw error;}}
async function openAvatarEditor(file){if(!/^image\/(?:jpeg|png|webp)$/.test(file.type))throw Error('Choose a JPEG, PNG, or WebP image.');if(file.size>5*1024*1024)throw Error('Choose an image smaller than 5 MB.');try{avatarBitmap=await decodeAvatar(file);}catch{throw Error('This image could not be opened. Choose a JPEG, PNG, or WebP file.');}avatarRotation=0;avatarZoom=1;avatarOffsetX=0;avatarOffsetY=0;$('#avatarZoom').value='1';drawAvatarCrop();$('#avatarEditor').showModal();}
function drawAvatarCrop(){if(!avatarBitmap)return;const canvas=$('#avatarCropCanvas'),ctx=canvas.getContext('2d'),size=canvas.width,angle=avatarRotation*Math.PI/180,w=avatarBitmap.width,h=avatarBitmap.height,boundsW=Math.abs(w*Math.cos(angle))+Math.abs(h*Math.sin(angle)),boundsH=Math.abs(w*Math.sin(angle))+Math.abs(h*Math.cos(angle)),scale=Math.max(size/boundsW,size/boundsH)*avatarZoom,drawW=boundsW*scale,drawH=boundsH*scale,maxX=Math.max(0,(drawW-size)/2),maxY=Math.max(0,(drawH-size)/2);avatarOffsetX=Math.max(-maxX,Math.min(maxX,avatarOffsetX));avatarOffsetY=Math.max(-maxY,Math.min(maxY,avatarOffsetY));ctx.clearRect(0,0,size,size);ctx.fillStyle='#fff';ctx.fillRect(0,0,size,size);ctx.save();ctx.translate(size/2+avatarOffsetX,size/2+avatarOffsetY);ctx.rotate(angle);ctx.scale(scale,scale);ctx.drawImage(avatarBitmap.source,-w/2,-h/2,w,h);ctx.restore();}
function closeAvatarEditor(){const dialog=$('#avatarEditor');if(dialog.open)dialog.close();avatarBitmap?.close?.();avatarBitmap=null;avatarDrag=null;}
$('#avatarEditorClose').onclick=closeAvatarEditor;$('#avatarCancel').onclick=closeAvatarEditor;$('#avatarEditor').addEventListener('click',e=>{if(e.target===$('#avatarEditor'))closeAvatarEditor();});$('#avatarEditor').addEventListener('close',()=>{avatarBitmap?.close?.();avatarBitmap=null;avatarDrag=null;});
$('#avatarRotateLeft').onclick=()=>{avatarRotation=(avatarRotation+270)%360;drawAvatarCrop();};$('#avatarRotateRight').onclick=()=>{avatarRotation=(avatarRotation+90)%360;drawAvatarCrop();};$('#avatarZoom').oninput=e=>{avatarZoom=Number(e.target.value);drawAvatarCrop();};
$('#avatarCropCanvas').onpointerdown=e=>{avatarDrag={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);};$('#avatarCropCanvas').onpointermove=e=>{if(!avatarDrag)return;const rect=e.currentTarget.getBoundingClientRect(),factor=e.currentTarget.width/rect.width;avatarOffsetX+=(e.clientX-avatarDrag.x)*factor;avatarOffsetY+=(e.clientY-avatarDrag.y)*factor;avatarDrag={x:e.clientX,y:e.clientY};drawAvatarCrop();};$('#avatarCropCanvas').onpointerup=()=>{avatarDrag=null;};$('#avatarCropCanvas').onpointercancel=()=>{avatarDrag=null;};
$('#avatarSave').onclick=async()=>{if(!avatarBitmap)return;const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;canvas.getContext('2d').drawImage($('#avatarCropCanvas'),0,0,256,256);const avatar=canvas.toDataURL('image/jpeg',.84);if(avatar.length>350000){toast('This picture could not be resized small enough.');return;}if(await commit(n=>{n.profile.avatar=avatar;},'Profile picture updated'))closeAvatarEditor();};
function navigate(v){view=v;syncSidebar();render();}
$('#sidebarToggle').onclick=()=>setSidebarOpen(!$('#shell').classList.contains('sidebar-open'));
$('#sidebarScrim').onclick=()=>setSidebarOpen(false);
document.addEventListener('keydown',e=>{if(e.key==='Escape')setSidebarOpen(false);});
$('#sidebarSearch').oninput=e=>{const query=e.target.value.trim().toLowerCase();let count=0;$$('#appSidebar button').forEach(b=>{const match=b.textContent.toLowerCase().includes(query);b.classList.toggle('hidden',!match);if(match)count++;});$('#sidebarNoResults').classList.toggle('hidden',count>0);};
$('#appSidebar').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.view){if(b.dataset.view==='home')homeSection='overview';setSidebarOpen(false);return navigate(b.dataset.view);}if(b.dataset.section){view='home';homeSection=b.dataset.section;setSidebarOpen(false);return navigate('home');}};
$('#appSidebar').addEventListener('click',async e=>{const b=e.target.closest('[data-action="sign-out"]');if(!b)return;if(busy){toast('Please finish saving first.');return;}const result=await db.auth.signOut();if(result.error)toast(result.error.message);});
function shiftMonth(delta){const [year,mo]=month.split('-').map(Number),d=new Date(Date.UTC(year,mo-1+delta,1));month=`${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;reportYear=d.getUTCFullYear();$('#month').value=month;render();}
$('#month').onchange=e=>{if(e.target.value){month=e.target.value;reportYear=Number(month.slice(0,4));render();}};
$('#prevPeriod').onclick=()=>shiftMonth(-1);$('#nextPeriod').onclick=()=>shiftMonth(1);
const metric=(label,val,caption,cls='')=>`<div class="card ${cls}"><div class="muted">${label}</div><div class="metric">${val}</div><small class="muted">${caption}</small></div>`;
function progress(value,max){let pc=max?value/max*100:value>0?101:0;return `<div class="bar ${pc>100?'over':''}" role="progressbar" aria-valuenow="${Math.min(100,Math.round(pc))}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.min(100,Math.max(0,pc))}%"></span></div>`;}
function heading(title,sub='',action=''){return `<div class="sectionhead"><div><h2>${title}</h2>${sub?`<p>${sub}</p>`:''}</div>${action}</div>`;}
function sorted(tx){return [...tx].reverse().sort((a,b)=>b.date.localeCompare(a.date));}
function table(tx,actions=true,includeDate=true){return tx.length?`<div class="tablewrap"><table><thead><tr><th>Description</th>${includeDate?'<th>Date</th>':''}<th>Category</th><th>Method</th><th>Amount</th>${actions?'<th>Actions</th>':''}</tr></thead><tbody>${tx.map(t=>`<tr><td><strong>${esc(t.description)}</strong><div class="muted">${esc(t.account)}${!includeDate?recordedTime(t):''}${t.type==='transfer'?' → '+(t.account==='bank'?'cash':'bank'):''}</div></td>${includeDate?`<td>${esc(t.date)}${recordedTime(t)}</td>`:''}<td><span class="tag">${esc(t.category)}</span></td><td>${esc(t.method)}</td><td class="${t.type==='expense'?'negative':t.type==='income'?'positive':''}"><strong>${t.type==='expense'?'−':t.type==='income'?'+':''}${money(t.amount)}</strong></td>${actions?`<td><button class="iconbtn" data-action="edit-transaction" data-id="${esc(t.id)}">Edit</button> <button class="iconbtn negative" data-action="delete-transaction" data-id="${esc(t.id)}">Delete</button></td>`:''}</tr>`).join('')}</tbody></table></div>`:'<div class="empty">No transactions to display.</div>';}function budgetRows(s){const list=state.budgets.filter(b=>b.month===month);return list.length?list.map(b=>{const used=b.category==='All expenses'?s.spent:(s.group[b.category]||0);return `<div class="budgetrow"><div class="lineitem"><strong>${esc(b.name)}</strong><small>${money(used)} / ${money(b.amount)}</small></div>${progress(used,b.amount)}<div class="lineitem"><small class="${used>b.amount?'negative':''}">${used>b.amount?money(used-b.amount)+' over':money(b.amount-used)+' left'}</small><small>${Math.round(used/b.amount*100)}%</small></div></div>`}).join(''):'<div class="empty">No budgets for this month.</div>';}
function dashboard(s){
 const currentMonth=today().slice(0,7),year=Number(month.slice(0,4)),monthNumber=Number(month.slice(5,7)),monthDate=new Date(year,monthNumber-1,1),monthLabel=monthDate.toLocaleDateString('en-IN',{month:'long',year:'numeric'}),future=month>currentMonth,past=month<currentMonth;
 if(future)return `<section class="card">${heading('Month has not started yet',monthLabel+' begins on '+monthDate.toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'})+'.')}<p>No expenses or transactions are available for this month yet.</p><button type="button" data-action="jump-current-month">Return to current month</button></section>`;
 if(past&&!s.tx.length)return `<section class="card">${heading('No activity recorded',`No transactions were recorded in ${esc(monthLabel)}.`)}<p>No spending or balance is shown for this month.</p><button type="button" data-action="jump-current-month">Return to current month</button></section>`;
 const p=state.profile,dailyPlan=adaptiveDailyBudget(s),days=new Date(year,monthNumber,0).getDate(),daily=Array.from({length:days},(_,i)=>sum(s.expenses.filter(t=>Number(t.date.slice(8))===i+1).map(t=>t.amount))),max=Math.max(1,...daily),groups=Object.entries(s.group).sort((a,b)=>b[1]-a[1]);let offset=0;const gradient=groups.map(([k,v],i)=>{const prev=offset;offset+=s.spent?v/s.spent*100:0;return `${colors[i%colors.length]} ${prev}% ${offset}%`}).join(',');
 const chart=`<div class="chart" aria-label="Daily expense chart">${daily.map((v,i)=>{const date=`${month}-${String(i+1).padStart(2,'0')}`;return `<button type="button" class="chartcol daybar" data-daily-date="${date}" title="Day ${i+1}: ${money(v)} · click to view expenses" aria-label="Show expenses for ${date}, ${money(v)}" aria-pressed="false"><span style="height:${v/max*100}%;opacity:${v?'.85':'.15'}"></span></button>`}).join('')}</div><div class="chartlabels"><span>1</span><span>15</span><span>${days}</span></div><div id="dailyDetail" class="daily-detail hidden" aria-live="polite"></div>`;
 const dailySection=past?`<section class="card">${heading('Daily spending',monthLabel+' · select a bar to view expenses')}${chart}</section>`:`<section class="card">${heading('Adaptive daily budget','Uses your balance after savings reserve; overspending lowers the allowance for the remaining days.')}<div class="metric">${money(s.daily)} <small class="muted" style="font-size:13px;font-weight:500">/ ${money(dailyPlan.todayLimit)} today</small></div>${progress(s.daily,dailyPlan.todayLimit)}<div class="lineitem"><small>${dailyPlan.remainingToday<0?money(-dailyPlan.remainingToday)+' over today':money(dailyPlan.remainingToday)+' left today'}</small><small>${dailyPlan.daysAfterToday?money(dailyPlan.perDayAfterToday)+' / day for '+dailyPlan.daysAfterToday+' days':'Last day of this month'}</small></div><p class="muted">${money(dailyPlan.available)} spendable after ${money(dailyPlan.reserve)} monthly savings reserve.</p>${chart}</section>`;
 const beforeOpening=past&&month<p.openingDate.slice(0,7);
 const balanceLabel=past?'Month-end balance':'Available balance',balanceValue=past?s.periodBalance:s.balance;
 const balanceCaption=beforeOpening?'Before your opening date':past?`Bank ${money(s.periodBank)} · Cash ${money(s.periodCash)}`:`Bank ${money(s.bank)} · Cash ${money(s.cash)}`;
 return `<div class="cards">${metric(balanceLabel,beforeOpening?'—':money(balanceValue),balanceCaption,'hero')}${metric('Income this month',money(s.income),`Planned ${money(p.monthlyIncome)}`)}${metric('Expenses this month',money(s.spent),'Recorded transactions only')}${metric('Net cash flow',money(s.income-s.spent),'Income minus expenses')}</div><div class="grid2"><section class="card">${heading('Spending breakdown',monthLabel+' · expenses only')}<div class="ringwrap"><div class="ring" style="background:${gradient?'conic-gradient('+gradient+')':'var(--line)'}"><div class="ringinner"><strong>${money(s.spent)}</strong><small>Total spent</small></div></div><div class="legend">${groups.length?groups.map(([k,v],i)=>`<div class="lineitem"><span><i class="dot" style="background:${colors[i%colors.length]}"></i>${esc(k)}</span><strong>${money(v)}</strong></div>`).join(''):'<p>No expenses recorded.</p>'}</div></div></section>${dailySection}</div><div class="grid2"><section class="card">${heading('Monthly budgets',monthLabel+' · spending limits','<button data-action="nav-budgets">Manage</button>')}${budgetRows(s)}</section><section class="card">${heading('Savings goals','Manually tracked allocations','<button data-action="nav-goals">Manage</button>')}${state.goals.length?state.goals.slice(0,3).map(g=>`<div class="budgetrow"><div class="lineitem"><strong>${esc(g.name)}</strong><small>${money(g.saved)} / ${money(g.target)}</small></div>${progress(g.saved,g.target)}</div>`).join(''):'<div class="empty">Create a savings goal to get started.</div>'}<p>Monthly savings target: <strong>${money(p.savingsTarget)}</strong></p></section></div><section class="card">${heading('Recent transactions',monthLabel,'<button data-action="nav-transactions">View all</button>')}${table(sorted(s.tx).slice(0,6),false)}</section>`;
}
function reports(){
 const toolbar=`<div class="reporttoolbar"><div class="reporttabs" role="group" aria-label="Report period"><button type="button" data-action="report-month" class="${reportMode==='month'?'selected':''}" aria-pressed="${reportMode==='month'}">Monthly</button><button type="button" data-action="report-year" class="${reportMode==='year'?'selected':''}" aria-pressed="${reportMode==='year'}">Yearly</button></div>${reportMode==='year'?`<div class="periodnav"><button type="button" data-action="year-prev" aria-label="Previous year">‹</button><input id="reportYear" type="number" min="2000" max="2100" value="${reportYear}" aria-label="Report year"><button type="button" data-action="year-next" aria-label="Next year">›</button></div>`:''}</div>`;
 if(reportMode==='month'){
  const s=stats(),label=new Date(Number(month.slice(0,4)),Number(month.slice(5))-1,1).toLocaleDateString('en-IN',{month:'long',year:'numeric'});
  return `${toolbar}<div class="cards">${metric('Expenses',money(s.spent),label+' · recorded expenses')}${metric('Income',money(s.income),label+' · recorded income')}${metric('Net cash flow',money(s.income-s.spent),'Income minus expenses')}${metric('Transactions',String(s.tx.length),label+' · all transaction types')}</div><section class="card">${heading('Transactions in '+esc(label),'Use the month controls above to move between periods.')}${table(sorted(s.tx))}</section>`;
 }
 const year=String(reportYear),yearTx=state.transactions.filter(t=>t.date.startsWith(year)),months=Array.from({length:12},(_,i)=>{const key=`${year}-${String(i+1).padStart(2,'0')}`,tx=yearTx.filter(t=>t.date.startsWith(key)),expenses=sum(tx.filter(t=>t.type==='expense').map(t=>t.amount)),income=sum(tx.filter(t=>t.type==='income').map(t=>t.amount));return{key,label:new Date(reportYear,i,1).toLocaleDateString('en-IN',{month:'short'}),expenses,income,net:income-expenses,count:tx.length};}),yearExpenses=sum(months.map(m=>m.expenses)),yearIncome=sum(months.map(m=>m.income)),max=Math.max(1,...months.map(m=>m.expenses));
 return `${toolbar}<div class="cards">${metric('Yearly expenses',money(yearExpenses),year+' · recorded expenses')}${metric('Yearly income',money(yearIncome),year+' · recorded income')}${metric('Net cash flow',money(yearIncome-yearExpenses),'Income minus expenses')}${metric('Transactions',String(yearTx.length),year+' · all transaction types')}</div><section class="card reportchartcard">${heading('Monthly spending','Expenses by month · '+year)}<div class="chart monthchart" role="img" aria-label="Monthly expenses for ${year}">${months.map(m=>`<div class="chartcol" title="${m.label}: ${money(m.expenses)}"><span style="height:${m.expenses/max*100}%"></span></div>`).join('')}</div><div class="monthlabels">${months.map(m=>`<span>${m.label}</span>`).join('')}</div></section><section class="card reporttable">${heading('Year breakdown','Select a month to review its transactions.') }<div class="tablewrap"><table><thead><tr><th>Month</th><th>Expenses</th><th>Income</th><th>Net</th><th>Transactions</th><th></th></tr></thead><tbody>${months.map(m=>`<tr><td><strong>${new Date(reportYear,Number(m.key.slice(5))-1,1).toLocaleDateString('en-IN',{month:'long'})}</strong></td><td class="negative">${money(m.expenses)}</td><td class="positive">${money(m.income)}</td><td class="${m.net<0?'negative':'positive'}">${money(m.net)}</td><td>${m.count}</td><td><button type="button" class="iconbtn" data-action="view-month" data-month="${m.key}">View transactions</button></td></tr>`).join('')}</tbody></table></div></section>`;
}
function transactions(s){return `<section class="card">${heading('Transaction ledger','Add, edit, search or export your records.','<button data-action="csv">Export CSV</button>')}<div class="filters"><input id="search" placeholder="Search description…" value="${esc(filters.search)}" aria-label="Search transactions"><select id="typeFilter" aria-label="Transaction type">${options(['all','expense','income','transfer'],filters.type)}</select><select id="categoryFilter" aria-label="Category">${options(['all',...new Set([...categories,'Income','Transfer',...s.tx.map(t=>t.category)])],filters.category)}</select></div><div id="ledger"></div></section>`;}
function filterLedger(){const s=stats();const tx=s.tx.filter(t=>(filters.type==='all'||t.type===filters.type)&&(filters.category==='all'||t.category===filters.category)&&`${t.description} ${t.category} ${t.method}`.toLowerCase().includes(filters.search.toLowerCase()));$('#ledger').innerHTML=table(sorted(tx));}
function budgets(s){const p=state.profile;return `<div class="cards">${metric('Monthly income plan',money(p.monthlyIncome),'Not automatically credited')}${metric('Fixed expenses plan',money(p.fixed),'Not automatically deducted')}${metric('Planned flexible money',money(p.monthlyIncome-p.fixed),'Before other spending')}${metric('Monthly savings target',money(p.savingsTarget),'Edit in Settings')}</div><section class="card">${heading('Budget envelopes','Budgets may overlap; they are not additive.','<button class="primary" data-action="add-budget">＋ New budget</button>')}${budgetRows(s)}${state.budgets.filter(b=>b.month===month).map(b=>`<div class="lineitem"><span>${esc(b.name)} · ${esc(b.category)}</span><span><button class="iconbtn" data-action="edit-budget" data-id="${esc(b.id)}">Edit</button> <button class="iconbtn negative" data-action="delete-budget" data-id="${esc(b.id)}">Delete</button></span></div>`).join('')}</section>`;}
function goals(){return `<section class="card" style="margin-bottom:16px">${heading('Plan your next milestone','Goal allocations do not change account balances. Record real cash movements separately.','<button class="primary" data-action="add-goal">＋ New goal</button>')}<p>Total tracked savings: <strong>${money(sum(state.goals.map(g=>g.saved)))}</strong></p></section><div class="goalgrid">${state.goals.map(g=>`<section class="card"><h2>${esc(g.name)}</h2><div class="metric">${money(g.saved)}</div><small>of ${money(g.target)} · ${Math.round(g.saved/g.target*100)}%</small>${progress(g.saved,g.target)}<small>${g.date?'Target date: '+esc(g.date):'No deadline'}</small><div class="goalactions"><button data-action="contribute" data-id="${esc(g.id)}">＋ Allocate</button><button data-action="edit-goal" data-id="${esc(g.id)}">Edit</button><button class="negative" data-action="delete-goal" data-id="${esc(g.id)}">Delete</button></div></section>`).join('')||'<div class="card empty">No goals yet.</div>'}</div>`;}
function settings(){
 const p=state.profile,sections=[['profile','Profile','<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-3.4 3.1-5.3 7-5.3s6.5 1.9 7 5.3"/></svg>'],['theme','Theme','<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M12 3.5a8.5 8.5 0 0 0 0 17"/></svg>'],['privacy','Data & Privacy','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 19 6v5c0 4.6-2.8 7.8-7 10-4.2-2.2-7-5.4-7-10V6z"/><path d="m9 12 2 2 4-4"/></svg>']],settingsNav=`<aside class="settings-nav"><button type="button" class="settings-home" data-action="nav-home"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/></svg><span>Back to Home</span></button><span class="sidebar-caption">SETTINGS</span><nav aria-label="Settings">${sections.map(([id,label,icon])=>`<button type="button" data-action="settings-section" data-section="${id}" class="${settingsTab===id?'active':''}">${icon}<span>${label}</span></button>`).join('')}</nav></aside>`;
 let panel;
 if(settingsTab==='theme')panel=`<section class="card settings-panel">${heading('Theme','Choose how Money Manager by MW looks on this device.')}<div class="theme-choices" role="group" aria-label="Color theme"><button type="button" data-action="theme-choice" data-theme="light" aria-pressed="${document.documentElement.dataset.theme==='light'}" class="theme-choice ${document.documentElement.dataset.theme==='light'?'selected':''}"><span aria-hidden="true">☼</span><strong>Light</strong><small>White and pale sage</small></button><button type="button" data-action="theme-choice" data-theme="dark" aria-pressed="${document.documentElement.dataset.theme==='dark'}" class="theme-choice ${document.documentElement.dataset.theme==='dark'?'selected':''}"><span aria-hidden="true">◐</span><strong>Dark</strong><small>Deep green glass</small></button></div></section>`;
 else if(settingsTab==='privacy')panel=`<section class="card stack settings-panel">${heading('Data & privacy')}<p><strong>Private account</strong> · ${esc(user?.email||'Signed in')}</p><p>${cloud?'Your records are stored in your authenticated Supabase workspace.':'Your records stay in this browser’s local storage. This is not an authenticated or encrypted vault.'}</p><button data-action="sign-out">Sign out</button><button data-action="backup">Download JSON backup</button><button data-action="import">Import JSON backup</button><button data-action="csv">Export all transactions CSV</button><p>Import replaces your current workspace. Keep backups private; they contain financial data.</p><button class="negative" data-action="reset">Clear workspace</button></section>`;
 else panel=`<section class="card settings-panel">${heading('Financial profile','Expenses before the opening date count toward spending only. Only transactions from the opening date onward change your balance.')}<form id="profileForm" class="stack"><div class="profile-photo-row"><div id="profileAvatarPreview" class="profile-photo">${p.avatar?`<img src="${esc(p.avatar)}" alt="Profile picture">`:esc((p.name||user?.email||'MW').split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase())}</div><div class="profile-photo-controls"><strong>Profile picture</strong><small class="muted">JPEG, PNG, or WebP · crop, zoom, and rotate before saving</small><input id="profilePicture" class="hidden" type="file" accept="image/jpeg,image/png,image/webp"><button type="button" data-action="choose-avatar">Choose picture</button>${p.avatar?'<button type="button" data-action="remove-avatar" class="iconbtn negative">Remove picture</button>':''}</div></div><label>Name<input name="name" maxlength="120" value="${esc(p.name)}"></label><div class="formgrid"><label>Opening bank balance<input name="opening" type="number" step="0.01" required value="${p.opening}"></label><label>Opening cash<input name="cash" type="number" min="0" step="0.01" required value="${p.cash}"></label><label class="wide">Opening date<input name="openingDate" type="date" max="${today()}" required value="${p.openingDate}"></label>${[['monthlyIncome','Monthly income plan'],['fixed','Fixed expenses plan'],['dailyBudget','Daily cap (₹; 0 = none)'],['savingsTarget','Monthly savings reserve']].map(([k,l])=>`<label>${l}<input name="${k}" type="number" min="0" step="0.01" required value="${p[k]}"></label>`).join('')}</div><p class="muted">Daily allowance recalculates from your current balance after the monthly savings reserve, then adjusts the remaining daily amount after spending. The optional daily cap limits the calculated amount.</p><button type="submit" class="primary">Save profile</button></form></section>`;
 return `<div class="settings-layout">${settingsNav}<div class="settings-content">${panel}</div></div>`;
}
function render(){
 if($('#shell').classList.contains('hidden'))return;
 const s=stats(),sectionTitles={overview:'Home',reports:'Reports',budgets:'Budgets',goals:'Goals'},pages={overview:dashboard,reports,budgets,goals};
 $('#pageTitle').textContent=view==='home'?sectionTitles[homeSection]:view==='settings'?({profile:'Profile settings',theme:'Theme settings',privacy:'Data & privacy'}[settingsTab]):titles[view];
 const homeTabs=view==='home'?`<div class="home-tabs" role="group" aria-label="Home sections">${Object.entries(sectionTitles).map(([key,label])=>`<button type="button" data-action="home-section-${key}" class="${homeSection===key?'active':''}" aria-pressed="${homeSection===key}">${label}</button>`).join('')}</div>`:'';
 const page=view==='home'?pages[homeSection](s):({transactions,settings})[view](s);
 const quickAdd=view==='home'?`<div class="home-quick-actions"><button type="button" class="primary" data-action="dashboard-add-expense"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Add expense</span></button></div>`:'';
$('#content').innerHTML=homeTabs+quickAdd+page;
syncSidebar();
syncSidebarProfile();

 $('#periodNav').classList.toggle('hidden',view==='home'&&homeSection==='reports'&&reportMode==='year');
 setNotice(notice);
 if(view==='transactions'){filterLedger();$('#search').oninput=e=>{filters.search=e.target.value;filterLedger()};$('#typeFilter').onchange=e=>{filters.type=e.target.value;filterLedger()};$('#categoryFilter').onchange=e=>{filters.category=e.target.value;filterLedger()};}
 if(view==='home'&&homeSection==='reports'&&reportMode==='year')$('#reportYear').onchange=e=>{const y=Number(e.target.value);if(Number.isInteger(y)&&y>=2000&&y<=2100){reportYear=y;render();}};
 if(view==='settings'&&settingsTab==='profile'){$('#profileForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);await commit(n=>{n.profile={...n.profile,name:String(f.get('name')).trim(),openingDate:String(f.get('openingDate'))};for(const k of ['opening','cash','monthlyIncome','fixed','dailyBudget','savingsTarget'])n.profile[k]=round(f.get(k));},'Profile saved');};$('#profilePicture').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;try{await openAvatarEditor(file);}catch(error){toast(error.message||'Picture could not be saved.');}};}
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
  const categorySelect=selectField('Category','category',[...new Set([...categories,'Income','Transfer',t.category])],t.category);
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
  const setType=value=>{type.value=value;syncDate();$$('#fields [data-transaction-type]').forEach(button=>{const active=button.dataset.transactionType===value;button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));});if(value==='expense'){if(cat.value==='Income'||cat.value==='Transfer')cat.value=categories[0];$('#categoryWrap').classList.remove('hidden');if(method.value==='Bank transfer')method.value='UPI';}else{cat.value=value==='income'?'Income':'Transfer';$('#categoryWrap').classList.add('hidden');}if(value==='transfer'){method.value='Bank transfer';$('#transferNote').classList.remove('hidden');}else{$('#transferNote').classList.add('hidden');if(account.value==='cash'&&method.value!=='Cash')method.value='Cash';if(account.value==='bank'&&method.value==='Cash')method.value='UPI';}$('#dialogTitle').textContent=`${id?'Edit':'Add'} ${value}`;$('#dialogSave').textContent=id?'Save changes':`Save ${value}`;};
  $$('#fields [data-transaction-type]').forEach(button=>button.onclick=()=>setType(button.dataset.transactionType));
  method.onchange=()=>{if(type.value!=='transfer')account.value=method.value==='Cash'?'cash':'bank';};account.onchange=()=>{if(type.value!=='transfer'){if(account.value==='cash')method.value='Cash';else if(method.value==='Cash')method.value='UPI';}};
 }
 $('#editor').showModal();
}
$$('#editor .close').forEach(x=>x.onclick=()=>$('#editor').close());
function revealTransaction(date,id){
 month=date.slice(0,7);
 reportYear=Number(date.slice(0,4));
 $('#month').value=month;
 filters={search:'',type:'all',category:'all'};
 navigate('transactions');
 const row=$$('#ledger [data-action="edit-transaction"]').find(button=>button.dataset.id===id)?.closest('tr');
 if(row){
  row.classList.add('saved-transaction');
  row.scrollIntoView({block:'center',inline:'nearest'});
 }
}
$('#editForm').onsubmit=async e=>{
 e.preventDefault();
 const f=new FormData(e.target),{kind,id}=currentEditor;
 const val=k=>String(f.get(k)||'').trim(),num=k=>round(f.get(k));
 const newId=id||uid();
 const expense=kind==='transaction'&&val('type')==='expense';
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
 if(ok){
  $('#editor').close();
  if(showSaved)revealTransaction(date,newId);
 }
};
function download(name,body,type){const u=URL.createObjectURL(new Blob([body],{type}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function csv(){const quote=v=>'"'+String(v??'').replace(/^[=+@\-\t\r]/,"'$&").replace(/"/g,'""')+'"';const keys=['date','createdAt','type','description','category','method','account','amount'];download('money-manager-by-mw-transactions.csv','\ufeff'+[keys.join(','),...sorted(state.transactions).map(t=>keys.map(k=>k==='amount'?t[k]:quote(t[k])).join(','))].join('\r\n'),'text/csv;charset=utf-8');}
function showDailyExpenses(date){const expenses=sorted(state.transactions.filter(t=>t.type==='expense'&&t.date===date)),total=sum(expenses.map(t=>t.amount)),label=new Date(`${date}T00:00:00`).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'}),panel=$('#dailyDetail');if(!panel)return;panel.innerHTML=`<div class="daily-detail-heading"><strong>Expenses · ${esc(label)}</strong><span>${money(total)} · ${expenses.length} ${expenses.length===1?'expense':'expenses'}</span></div>${expenses.length?table(expenses,false,false):'<div class="empty">No expenses recorded on this day.</div>'}`;panel.classList.remove('hidden');}
$('#content').onclick=async e=>{const dayBar=e.target.closest('[data-daily-date]');if(dayBar){$$('.daybar').forEach(bar=>bar.setAttribute('aria-pressed',String(bar===dayBar)));showDailyExpenses(dayBar.dataset.dailyDate);return;}const b=e.target.closest('[data-action]');if(!b)return;const a=b.dataset.action,id=b.dataset.id;if(a==='sign-out'){if(busy){toast('Please finish saving first.');return;}const result=await db.auth.signOut();if(result.error)toast(result.error.message);return;}if(a==='dashboard-add-expense')return edit('transaction');if(a==='settings-section'){settingsTab=b.dataset.section;return render();}if(a==='theme-choice'){theme(b.dataset.theme);return render();}if(a==='jump-current-month'){month=today().slice(0,7);$('#month').value=month;return render();}if(a==='nav-budgets'||a==='nav-goals'){homeSection=a.slice(4);return render();}if(a.startsWith('nav-'))return navigate(a.slice(4));if(a.startsWith('add-'))return edit(a.slice(4));if(a.startsWith('edit-'))return edit(a.slice(5),id);if(a==='contribute')return edit(a,id);if(a.startsWith('delete-')){if(confirm('Delete this record?')){const key={transaction:'transactions',budget:'budgets',goal:'goals'}[a.slice(7)];await commit(n=>{n[key]=n[key].filter(x=>x.id!==id)},'Deleted');}return;}if(a==='csv')return csv();if(a==='backup')return download('money-manager-by-mw-backup.json',JSON.stringify(state,null,2),'application/json');if(a==='import'){ $('#importFile').click();return;}if(a==='reset'&&confirm('Permanently clear this workspace? Export a backup first.'))await commit(n=>Object.assign(n,blank()),'Workspace cleared');};
$('#importFile').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{if(f.size>10e6)throw Error('Backup too large');const imported=validate(JSON.parse(await f.text()));if(confirm('Replace the current workspace with this backup?')){const ok=await commit(n=>Object.assign(n,imported),'Backup imported');if(ok&&state.transactions.length){month=sorted(state.transactions)[0].date.slice(0,7);$('#month').value=month;homeSection='overview';navigate('home');}}}catch(err){toast(err.message);}};
$('#content').addEventListener('click',async e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.dataset.action==='choose-avatar')$('#profilePicture').click();if(b.dataset.action==='remove-avatar'&&confirm('Remove your profile picture?'))await commit(n=>{n.profile.avatar='';},'Profile picture removed');});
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
async function sessionChanged(session,event){const epoch=++authEpoch;user=session?.user||null;state=blank();revision=null;if(event==='PASSWORD_RECOVERY'){authRecovery=true;showAuth();const pw=prompt('Enter a new password (at least 8 characters).');if(pw&&pw.length>=8){const r=await db.auth.updateUser({password:pw});if(r.error)alert(r.error.message);else alert('Password updated.');}await db.auth.signOut();authRecovery=false;return;}if(authRecovery)return;if(!user){showAuth();showSignIn();return;}try{await loadCloud();if(epoch!==authEpoch)return;notice='';showApp();}catch(e){if(epoch!==authEpoch)return;showAuth();showSignIn();$('#authMsg').textContent='Could not load workspace: '+e.message;}}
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
 showAuth();$('#authForm').classList.add('hidden');$('#authTitle').textContent='Opening Money Manager by MW';$('#authSubtitle').textContent='Restoring your secure session…';$('#setupMsg').textContent='Checking your saved session…';$('#setupMsg').classList.remove('hidden');try{const parsedUrl=new URL(cfg.supabaseUrl);if(parsedUrl.protocol!=='https:'||!safePublicKey(cfg.supabaseKey))throw Error('Use an HTTPS Supabase URL and a publishable key (or legacy anon key). Secret/service-role keys are not allowed.');await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';script.onload=resolve;script.onerror=()=>reject(Error('Could not load the Supabase sign-in client.'));document.head.append(script);});db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseKey);db.auth.onAuthStateChange((event,session)=>{if(event==='TOKEN_REFRESHED'||event==='USER_UPDATED'||(event==='SIGNED_IN'&&user?.id===session?.user?.id))return;setTimeout(()=>sessionChanged(session,event),0);});}catch(e){showSetup(`Secure sign-in is unavailable: ${e.message}`);}}
init();
