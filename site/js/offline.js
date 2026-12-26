'use strict';

// Only new, unsent expenses live here. Never cache the account, token or ledger.
const outbox=(()=>{
 const prefix='mw.outbox.v1.';
 const encode=value=>new TextEncoder().encode(value);
 const bytes=length=>crypto.getRandomValues(new Uint8Array(length));
 const pack=buf=>btoa(String.fromCharCode(...new Uint8Array(buf)));
 const unpack=str=>Uint8Array.from(atob(str),c=>c.charCodeAt(0));
 const label=async id=>pack(await crypto.subtle.digest('SHA-256',encode('mw-outbox:'+id)));
 const read=()=>JSON.parse(localStorage.getItem(prefix+'device')||'null');
 async function derive(password,salt){
  const material=await crypto.subtle.importKey('raw',encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:unpack(salt),iterations:600000},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 }
 async function seal(key,id,value){
  const iv=bytes(12);
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(id)},key,encode(JSON.stringify(value)));
  return {iv:pack(iv),body:pack(encrypted)};
 }
 async function open(key,id,entry){
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unpack(entry.iv),additionalData:encode(id)},key,unpack(entry.body));
  return JSON.parse(new TextDecoder().decode(raw));
 }
 function ids(owner){
  const start=prefix+owner+':',keys=[];
  for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i);
   if(key?.startsWith(start))keys.push(key);
  }
  return keys;
 }
 async function enable(id,password){
  if(password.length<10)throw Error('Choose at least 10 characters.');
  if(read())throw Error('Offline entry is already enabled on this device.');
  const owner=await label(id),salt=pack(bytes(16)),key=await derive(password,salt);
  const check=await seal(key,owner,'Money Manager');
  if(read())throw Error('Offline settings changed. Try again.');
  localStorage.setItem(prefix+'device',JSON.stringify({owner,salt,check}));
  return {key,owner};
 }
 async function unlock(password,id){
  const config=read();
  if(!config||id&&config.owner!==await label(id))throw Error('Sign in with the account that enabled offline entry.');
  const key=await derive(password,config.salt);
  try{await open(key,config.owner,config.check);}
  catch{throw Error('Unable to unlock. Check the offline passphrase.');}
  return {key,owner:config.owner};
 }
 async function put(session,item){
  const k=prefix+session.owner+':'+item.id;
  const encrypted=await seal(session.key,k,item);
  if(read()?.owner!==session.owner)throw Error('Offline settings have changed.');
  localStorage.setItem(k,JSON.stringify(encrypted));
 }
 async function pending(session,id){
  if(session.owner!==await label(id))throw Error('Wrong account.');
  return Promise.all(ids(session.owner).map(async k=>{
   const item=await open(session.key,k,JSON.parse(localStorage.getItem(k)));
   if(k!==prefix+session.owner+':'+item.id||item.type!=='expense')throw Error('Invalid offline entry.');
   return {k,item};
  }));
 }
 function clear(rows){for(const {k} of rows)localStorage.removeItem(k);}
 function disable(session){
  if(read()?.owner!==session.owner||ids(session.owner).length)throw Error('Sync pending expenses first.');
  localStorage.removeItem(prefix+'device');
 }
 return {read,ids,label,enable,unlock,put,pending,clear,disable};
})();

function offlineDate(){
 const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
 const p=Object.fromEntries(formatter.formatToParts(new Date()).map(x=>[x.type,x.value]));
 return [p.year,p.month,p.day].join('-');
}
function offlineForm(form){
 const message=document.querySelector('#queueMessage');
 form.elements.date.max=form.elements.date.value=offlineDate();
 try{
  if(!outbox.read()){
   form.hidden=true;
   message.textContent='First enable offline entry in Data & Privacy while connected.';
  }
 }catch{form.hidden=true;message.textContent='Device storage is unavailable.';}
 form.onsubmit=async e=>{
  e.preventDefault();
  const fields=form.elements,submit=form.querySelector('button');
  if(submit.disabled)return;
  submit.disabled=true;
  try{
   const description=fields.description.value.trim(),amount=Number(fields.amount.value);
   if(!description||!(amount>0)||fields.date.value>offlineDate())throw Error('Check the expense details.');
   const session=await outbox.unlock(fields.passphrase.value);
   const method=fields.method.value;
   await outbox.put(session,{type:'expense',id:crypto.randomUUID(),description,amount,
    date:fields.date.value,method,account:method==='Cash'?'cash':'bank',category:fields.category.value,
    createdAt:new Date().toISOString()});
   fields.amount.value=fields.description.value=fields.passphrase.value='';
   message.textContent='Saved on this device. Open Money Manager online and unlock to sync.';
  }catch(error){message.textContent=error.message||'Expense could not be queued.';}
  finally{submit.disabled=false;}
 };
}
if(document.querySelector('#offlineEntry')?.elements)offlineForm(document.querySelector('#offlineEntry'));
