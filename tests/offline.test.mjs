import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script=name=>readFileSync(new URL('../site/'+name,import.meta.url),'utf8');
function preview(){
 const store=new Map();
 const localStorage={get length(){return store.size;},key:i=>Array.from(store.keys())[i],
  getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const context=vm.createContext({localStorage,document:{querySelector:()=>null},
  crypto:webcrypto,TextEncoder,TextDecoder,btoa,atob});
 const run=source=>vm.runInContext(source,context);
 run(script('js/offline.js')+'\n'+script('js/security.js'));
 return {store,context,run,box:run('outbox')};
}
test('encrypted outbox rejects a wrong account or passphrase and detects modified entries',async()=>{
 const {store,box}=preview();
 const passphrase='test password 104',session=await box.enable('test-account',passphrase);
 const item={id:'item1',type:'expense',description:'sample bakery',amount:19.99};
 await box.put(session,item);
 assert.doesNotMatch(JSON.stringify([...store]),/sample bakery|test-account|test password/);
 await assert.rejects(box.unlock(passphrase,'other-account'),/account/);
 await assert.rejects(box.unlock('mistyped password','test-account'),/unlock/);
 await assert.rejects(box.pending(session,'other-account'),/account/);
 const rows=await box.pending(await box.unlock(passphrase,'test-account'),'test-account');
 assert.deepEqual(JSON.parse(JSON.stringify(rows[0].item)),item);
 assert.throws(()=>box.disable(session),/Sync pending/);
 const key=rows[0].k,encrypted=JSON.parse(store.get(key));
 encrypted.body=(encrypted.body[0]==='A'?'B':'A')+encrypted.body.slice(1);
 store.set(key,JSON.stringify(encrypted));
 await assert.rejects(box.pending(session,'test-account'));
});

test('sync keeps pending records on failure and avoids duplicates after an ambiguous save',async()=>{
 const {box,context,run}=preview();
 const session=await box.enable('user1','sample passphrase');
 await box.put(session,{id:'id1',type:'expense',description:'sample snack'});
 Object.assign(context,{user:{id:'user1'},authEpoch:2,toast:()=>{},
   securityPrompt:async (title,body,action,submit)=>submit({passphrase:{value:'sample passphrase'}})});
 const data={transactions:[]};
 context.commit=async change=>{change(data);return false;};
 await run("manageOffline('secure-sync',2,false)");
 assert.equal(data.transactions.length,1);
 assert.equal(box.ids(session.owner).length,1);
 context.commit=async change=>{change(data);return true;};
 await run("manageOffline('secure-sync',2,false)");
 assert.equal(data.transactions.length,1);
 assert.equal(box.ids(session.owner).length,0);
 box.disable(session);
 assert.equal(box.read(),null);
});

test('the service worker uses only a static offline shell and ignores API and sign-in requests',async()=>{
 const handlers={},origin='https://sample.test',matched=[];
 const context=vm.createContext({URL,Response,self:{location:{origin},addEventListener:(name,fn)=>handlers[name]=fn},
  caches:{open:async()=>({match:async path=>{matched.push(path);return new Response('test page');}})},
  fetch:async()=>{throw Error('offline');}});
 vm.runInContext(script('sw.js'),context);
 const request=(path,method='GET',headers={})=>{
  let handled;
  handlers.fetch({request:{url:new URL(path,origin).href,mode:'navigate',method,headers:new Headers(headers)},respondWith:r=>handled=r});
  return handled;
 };
 for(const url of ['/api/workspace','/?code=secret','https://different.test/js/offline.js','/js/config.js','/auth/v1/user']){
  assert.equal(request(url),undefined);
 }
 assert.equal(request('/','POST'),undefined);
 assert.equal(request('/','GET',{Authorization:'Bearer test'}),undefined);
 assert.equal(await (await request('/')).text(),'test page');
 assert.deepEqual(matched,['/offline.html']);
});
