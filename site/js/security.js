'use strict';

function protectionPanel(){
 let device,storage=true;
 try{device=outbox.read();}catch{storage=false;}
 const supported=storage&&window.isSecureContext&&navigator.serviceWorker&&window.crypto?.subtle;
 return `<section class="security-group stack"><h3>Sign-in security</h3>
 <p>Use an authenticator app to require a six-digit code at sign-in.</p>
 <button data-action="secure-totp">Manage two-step verification</button>
 <button data-action="secure-sessions">Review signed-in devices</button></section>
 <section class="security-group stack"><h3>Offline expenses</h3>
 <p>Save new expenses with a separate passphrase on this device. Sign in and unlock them to sync. Clearing browser data removes unsynced entries. A lost passphrase cannot be recovered.</p>
 ${!supported?'<p>Offline entry needs a secure browser with device storage enabled.</p>':device?
 '<a href="/offline.html">Open the offline expense form</a><button data-action="secure-sync">Sync offline expenses</button><button data-action="secure-disable">Turn off offline entry</button>':
 '<button data-action="secure-enable">Enable offline entry</button>'}</section>
 <section class="security-group stack"><h3>Backups & exports</h3>
 <p>Up to seven earlier versions are kept, including copies before a full replacement. Clearing your workspace leaves those backups in place.</p>
 <button data-action="secure-backups">Review saved versions</button></section>`;
}

let endProtection=null,securityPending=false;
function securityPrompt(title,body,action,submit){
 const dialog=$('#protectionDialog'),form=$('#securityForm'),message=$('#securityMessage');
 const button=$('#securitySubmit'),cancel=$('#securityCancel'),epoch=authEpoch;
 if(dialog.open||!user)return Promise.resolve(false);
 $('#securityTitle').textContent=title;
 $('#securityBody').innerHTML=body;
 button.textContent=action;
 message.textContent='';
 cancel.disabled=button.disabled=false;
 return new Promise(resolve=>{
  const finish=value=>{
   if(endProtection!==finish)return;
   endProtection=null;
   form.onsubmit=cancel.onclick=dialog.oncancel=null;
   dialog.close();
   $('#securityBody').textContent=message.textContent='';
   resolve(value);
  };
  endProtection=finish;
  cancel.onclick=()=>finish(false);
  dialog.oncancel=e=>{e.preventDefault();if(!button.disabled)finish(false);};
  form.onsubmit=async event=>{
   event.preventDefault();
   if(button.disabled||epoch!==authEpoch)return;
   cancel.disabled=button.disabled=true;
   message.textContent='';
   try{finish(await submit(form.elements));}
   catch(error){
    if(epoch!==authEpoch||endProtection!==finish)return;
    message.textContent=error.message||'Please check your connection and try again.';
    cancel.disabled=button.disabled=false;
   }
  };
  dialog.showModal();
 });
}
function checked(response,epoch){
 if(epoch!==authEpoch||!user)throw Error('Account changed.');
 if(response.error)throw Error(response.error.message||'Please try again.');
 return response.data;
}
async function getFactors(epoch){
 return checked(await db.auth.mfa.listFactors(),epoch).totp.filter(f=>f.status==='verified');
}
function askCode(factorId,epoch,title,help,action='Verify'){
 return securityPrompt(title,help+`<label>Authenticator code<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" autofocus required></label>`,
  action,async fields=>{
   checked(await db.auth.mfa.challengeAndVerify({factorId,code:fields.code.value}),epoch);
   return true;
  });
}
async function ensureSecondFactor(epoch){
 const level=checked(await db.auth.mfa.getAuthenticatorAssuranceLevel(),epoch);
 if(level.currentLevel==='aal2')return true;
 const factors=await getFactors(epoch);
 if(!factors.length){
  if(level.nextLevel==='aal2')throw Error('Your account needs an additional verification method. Check your authenticator settings.');
  return true;
 }
 const ok=await askCode(factors[0].id,epoch,'Two-step verification',
  '<p>Enter the current six-digit code from your authenticator app to continue.</p>');
 if(!ok&&epoch===authEpoch){
  await signOut();
  if(epoch===authEpoch)$('#workspaceActions').classList.remove('hidden');
 }
 return ok&&epoch===authEpoch;
}
async function manageTotp(epoch){
 const [factor]=await getFactors(epoch);
 if(factor){
  if(!await askCode(factor.id,epoch,'Two-step verification is on',
    '<p>To remove your authenticator, enter a fresh code. This will turn off the extra sign-in check for this factor.</p>','Remove authenticator')||epoch!==authEpoch)return;
  checked(await db.auth.mfa.unenroll({factorId:factor.id}),epoch);
  toast('Authenticator removed');
  return;
 }
 const enrollment=checked(await db.auth.mfa.enroll({factorType:'totp',friendlyName:'Money Manager '+Date.now()}),epoch);
 const qr=enrollment.totp.qr_code;
 const help=`<p>Scan with your authenticator app or enter the setup key. Keep the key private. Save it somewhere secure before verifying so you can recover access if you lose your phone.</p>
  ${/^data:image\/(?:svg\+xml|png)[;,]/.test(qr)?`<img class="totp-qr" src="${esc(qr)}" alt="Authenticator setup QR code">`:''}
  <details><summary>Show setup key</summary><code>${esc(enrollment.totp.secret)}</code></details>`;
 const ok=await askCode(enrollment.id,epoch,'Set up two-step verification',help,'Verify and enable');
 if(epoch!==authEpoch)return;
 if(ok)toast('Two-step verification enabled');
 else checked(await db.auth.mfa.unenroll({factorId:enrollment.id}),epoch);
}
const securityDate=value=>new Date(value).toLocaleString('en-IN',{timeZone:accountZone,dateStyle:'medium',timeStyle:'short'})+' IST';
async function manageSessions(epoch){
 const devices=checked(await db.rpc('finance_sessions'),epoch);
 const summaries=devices.map(d=>`<div><strong>${esc(d.platform)}${d.is_current?' · This device':''}</strong><p>Signed in ${esc(securityDate(d.started))}</p></div>`).join('');
 const ok=await securityPrompt('Signed-in devices',summaries+'<p>Signing out other devices stops their sessions from renewing. Existing access may continue until the current token expires.</p>',
  'Sign out other devices',async()=>{checked(await db.auth.signOut({scope:'others'}),epoch);return true;});
 if(ok&&epoch===authEpoch)toast('Other sessions signed out');
}
async function reviewBackups(epoch){
 const versions=checked(await db.rpc('finance_backups'),epoch);
 if(!versions.length)return toast('No saved versions yet.');
 const choice=await securityPrompt('Saved versions',`<label>Choose a version<select name="revision">
  ${versions.map(v=>`<option value="${esc(v.revision)}">${esc(securityDate(v.created_at))} · Revision ${esc(v.revision)}</option>`).join('')}
  </select></label><p>You can review the record count before restoring.</p>`,'Review',async fields=>{
   const data=checked(await db.rpc('finance_backup',{backup_revision:Number(fields.revision.value)}),epoch);
   if(!data)throw Error('That version is no longer available.');
   return validate(data);
  });
 if(!choice||epoch!==authEpoch)return;
 if(!await confirmAction('Restore this version?',`Replace your current workspace with ${choice.transactions.length} transactions, ${choice.budgets.length} budgets, ${choice.goals.length} goals and ${choice.recurring.length} schedules, including the saved profile and categories.`,'Restore version')||epoch!==authEpoch)return;
 await replaceFromBackup(choice,'Saved version restored');
}
const offlinePassword='<label>Offline passphrase<input name="passphrase" type="password" minlength="10" autocomplete="off" required></label>';
async function enableOffline(epoch){
 const id=user.id;
 const enabled=await securityPrompt('Enable offline expenses',
  '<p>Use at least 10 characters and a different passphrase from your account password. This browser can store offline expenses for one account.</p>'+offlinePassword+
  '<label>Repeat passphrase<input name="repeat" type="password" required autocomplete="off"></label>',
  'Enable',async fields=>{
   const password=fields.passphrase.value;
   if(password!==fields.repeat.value)throw Error('Passphrases do not match.');
   const worker=await navigator.serviceWorker.register('/sw.js');
   if(!worker.active)await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Offline files could not be installed. Try again online.')),15000))]);
   if(epoch!==authEpoch)return false;
   await outbox.enable(id,password);
   return true;
  });
 if(enabled&&epoch===authEpoch){render();toast('Offline entry enabled on this device');}
}
async function manageOffline(action,epoch,quiet){
 const id=user.id,device=outbox.read();
 const owner=device?await outbox.label(id):null;
 if(epoch!==authEpoch)return;
 if(!device||device.owner!==owner){
  if(!quiet)toast('Sign in to the account that enabled offline entry.');
  return;
 }
 const count=outbox.ids(device.owner).length,disable=action==='secure-disable';
 if(epoch!==authEpoch)return;
 if(disable&&count)return toast('Sync pending expenses first.');
 if(!disable&&!count){if(!quiet)toast('No offline expenses waiting.');return;}
 const result=await securityPrompt(disable?'Turn off offline entry':'Sync offline expenses',
  (disable?'<p>Remove offline entry from this browser?</p>':`<p>Unlock and add ${count} pending ${count===1?'expense':'expenses'} to this account.</p>`)+offlinePassword,
  disable?'Turn off':'Unlock and sync',async fields=>{
   const session=await outbox.unlock(fields.passphrase.value,id);
   if(epoch!==authEpoch)return false;
   if(disable){outbox.disable(session);return true;}
   return outbox.pending(session,id);
  });
 if(!result||epoch!==authEpoch)return;
 if(disable){
  render();
  try{
   const registration=await navigator.serviceWorker.getRegistration('/');
   if(registration?.active?.scriptURL===new URL('/sw.js',location.origin).href)await registration.unregister();
   for(const key of await caches.keys())if(key.startsWith('money-manager-offline-'))await caches.delete(key);
  }catch{/* The encrypted outbox was disabled even if the browser kept static assets. */}
  if(epoch===authEpoch)toast('Offline entry turned off');
  return;
 }
 const saved=await commit(n=>{
  const seen=new Set(n.transactions.map(t=>t.id));
  for(const {item} of result)if(!seen.has(item.id))n.transactions.push(item);
 },'Offline expenses synced');
 if(saved&&epoch===authEpoch)outbox.clear(result);
}
async function securityAction(action,quiet=false){
 if(!user||securityPending||busy)return;
 const epoch=authEpoch;
 securityPending=true;
 try{
  if(action==='secure-totp')await manageTotp(epoch);
  else if(action==='secure-sessions')await manageSessions(epoch);
  else if(action==='secure-backups')await reviewBackups(epoch);
  else if(action==='secure-enable')await enableOffline(epoch);
  else if(action==='secure-sync'||action==='secure-disable')await manageOffline(action,epoch,quiet);
 }catch(error){
  if(epoch===authEpoch&&!quiet)toast(error.message||'Unable to continue. Please try again.');
 }finally{if(epoch===authEpoch)securityPending=false;}
}
async function resumeTasks(){
 if(!user||authRecovery||busy||securityPending||document.hidden||$('#shell').classList.contains('hidden')||
   $('#editor').open||$('#avatarEditor').open||$('#confirmDialog').open||$('#customizeDialog').open||
   (view==='settings'&&settingsTab==='profile'&&profileDraft)||globalThis.navigator?.onLine===false)return;
 const epoch=authEpoch;
 await runSchedules();
 if(epoch===authEpoch)await securityAction('secure-sync',true);
}
