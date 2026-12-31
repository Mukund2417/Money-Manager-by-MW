import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import vm from 'node:vm';

const sql=path=>readFileSync(new URL('../supabase/'+path,import.meta.url),'utf8');
const [a,b,c]=[1,2,3].map(i=>'00000000-0000-4000-8000-00000000000'+i);

async function groupDatabase(t){
 const db=new PGlite();
 t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create schema auth;
  create table auth.users(id uuid primary key);
  create table auth.mfa_factors(user_id uuid,status text);
  create table auth.sessions(id uuid,user_id uuid,user_agent text,created_at timestamptz,not_after timestamptz);
  create function auth.uid() returns uuid language sql as $$ select current_setting('request.uid',true)::uuid $$;
  create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('aal',current_setting('request.aal',true)) $$;
  grant usage on schema auth to authenticated;insert into auth.users values ('${a}'),('${b}'),('${c}');`);
 for(const path of ['schema.sql','migrations/20261226000100_finance_records.sql','migrations/20261231000100_group_finance.sql'])await db.exec(sql(path));
 const login=id=>db.exec(`set role authenticated; set request.uid='${id}';set request.aal='aal1'`);
 const call=async(op,payload={})=>(await db.query('select public.finance_groups($1,$2) as g',[op,payload])).rows[0].g;
 return {db,login,call};
}

test('shared groups enforce membership, one-use invitations, split totals, settlements and MFA',async t=>{
 const {db,login,call}=await groupDatabase(t);
 await db.exec('set role anon');
 assert.equal((await db.query('select public.finance_schema_version() as n')).rows[0].n,3);
 await assert.rejects(call('list'),/permission/);
 await login(a);
 await assert.rejects(db.query('select * from mw_private.group_members'),/permission/);
 await assert.rejects(db.query('select mw_private.group_balance($1,$2)',[a,b]),/permission/);
 const g=await call('create',{kind:'trip',title:'Pune',nickname:'Anu',starts:'2024-01-01'});
 const owner=g.me,id=g.id;
 let rev=g.revision;
 const edit=async(op,fields={})=>{
  const after=await call(op,{id,revision:rev,...fields});
  rev=after.revision;return after;
 };
 const revoked=(await edit('invite')).token;
 await edit('revoke');
 await assert.rejects(call('preview',{token:revoked}),/invalid_invite/);
 const invite=await edit('invite');
 await login(b);
 assert.deepEqual(await call('list'),[]);
 await assert.rejects(call('get',{id}),/group_unavailable/);
 const token=invite.token;
 assert.deepEqual(await call('preview',{token}),{kind:'trip',title:'Pune'});
 const member=await edit('join',{token,nickname:'Bina'});
 const other=member.me;
 assert.equal(member.members.length,2);
 assert.equal(JSON.stringify(member).includes(a),false);
 assert.equal(JSON.stringify(member).includes(b),false);
 await assert.rejects(edit('invite'),/owner_only/);
 await assert.rejects(edit('archive'),/owner_only/);
 await login(c);
 await assert.rejects(call('join',{token,nickname:'Chirag'}),/invalid_invite/);
 await assert.rejects(edit('expense',{payer:c}),/group_unavailable/);
 const outsider=(await call('create',{kind:'group',nickname:'C',title:'Flat'})).me;
 await login(a);
 const expense={payer:owner,amount:10001,date:'2024-01-02',label:'Train tickets',shares:{[owner]:5001,[other]:5000}};
 await assert.rejects(edit('expense',{...expense,revision:1}),/stale_group/);
 for(const shares of [{[owner]:5001},{[outsider]:10001},{[other]:-1,[owner]:10002},{[owner]:'10001'},{},null])
  await assert.rejects(edit('expense',{...expense,shares}),/invalid_split/);
 await assert.rejects(edit('expense',{...expense,payer:outsider}),/invalid_member/);
 const spent=await edit('expense',expense);
 const entry=spent.entries[0].id;
 assert.equal((await call('list'))[0].balance,5000);
 await assert.rejects(edit('remove',{member:other}),/unsettled_member/);
 await login(b);
 assert.equal((await call('list'))[0].balance,-5000);
 await assert.rejects(edit('delete',{entry}),/not_editable/);
 await assert.rejects(edit('settle',{payer:owner,amount:10,date:expense.date}),/invalid_payment/);
 await assert.rejects(edit('leave'),/unsettled_member/);
 await login(a);
 await assert.rejects(edit('settle',{payer:other,amount:5001,date:expense.date}),/invalid_payment/);
 const payment=await edit('settle',{payer:other,amount:1000,date:expense.date});
 assert.equal((await call('list'))[0].balance,4000);
 await edit('delete',{entry:payment.entries.find(e=>e.recipient).id});
 await edit('expense',{...expense,entry,shares:{[owner]:1,[other]:10000}});
 await edit('settle',{payer:other,amount:10000,date:expense.date});
 assert.equal((await call('list'))[0].balance,0);
 await edit('archive');
 await assert.rejects(edit('expense',expense),/group_archived/);
 await edit('restore');
 await edit('remove',{member:other});
 await assert.rejects(edit('delete',{entry}),/former_member/);
 await login(b);
 assert.deepEqual(await call('list'),[]);
 await assert.rejects(call('get',{id}),/group_unavailable/);
 await db.exec(`reset role;insert into auth.mfa_factors values ('${a}','verified')`);
 await login(a);
 await assert.rejects(call('get',{id}),/sign_in_required/);
 await db.exec("set request.aal='aal2'");
 assert.equal((await call('get',{id})).entries.length,2);
 assert.equal((await db.query('select * from public.finance_workspaces')).rows.length,0);
});

test('only the verified owner can delete a specific group after confirming its latest revision',async t=>{
 const {db,login,call}=await groupDatabase(t);
 await login(a);
 const kept=await call('create',{title:'Keep this one',nickname:'Anu',kind:'group'});
 const trip=await call('create',{title:'Trip',nickname:'Anu',kind:'trip'});
 const {id}=trip;
 const invite=await call('invite',{id,revision:trip.revision});
 await login(b);
 const joined=await call('join',{token:invite.token,nickname:'Bina'});
 const shared=await call('expense',{id,revision:joined.revision,payer:trip.me,label:'Dinner',date:'2024-02-01',
  amount:10000,shares:{[joined.me]:5000,[trip.me]:5000}});
 const personal={version:1,profile:{name:'Bina',openingDate:'2024-01-01',opening:50,cash:0},
  transactions:[{id:'group-share-'+shared.entries[0].id,description:'Dinner',category:'Other',amount:50,
   date:'2024-02-01',type:'expense',method:'Cash',account:'cash'}],goals:[],budgets:[]};
 await db.query('insert into public.finance_workspaces(user_id,data,revision) values ($1,$2,1)',[b,personal]);
 await login(a);
 const partial=await call('settle',{id,revision:shared.revision,payer:joined.me,amount:1000,date:'2024-02-01'});
 const pending=await call('invite',{id,revision:partial.revision});
 await db.exec('reset role');
 await db.exec(sql('migrations/20261231000200_delete_group.sql'));
 const remove=async(group=id,rev=pending.revision,confirmation='DELETE')=>
  (await db.query('select public.finance_delete_group($1,$2,$3) as id',[group,rev,confirmation])).rows[0].id;
 await db.exec('set role anon');
 assert.equal((await db.query('select public.finance_schema_version() as n')).rows[0].n,4);
 await assert.rejects(remove(),/permission/);
 for(const user of [b,c]){
  await login(user);
  await assert.rejects(remove(),/group_unavailable/);
 }
 await login(a);
 await assert.rejects(remove(id,partial.revision),/stale_group/);
 await assert.rejects(remove(id,null),/stale_group/);
 await assert.rejects(remove(id,pending.revision,'NO'),/confirmation_required/);
 await assert.rejects(remove(id,pending.revision,null),/confirmation_required/);
 assert.equal((await call('get',{id})).entries.length,2);
 await db.exec(`reset role;insert into auth.mfa_factors values ('${a}','verified')`);
 await login(a);
 await assert.rejects(remove(),/sign_in_required/);
 await db.exec("set request.aal='aal2'");
 assert.equal(await remove(),id);
 await assert.rejects(remove(),/group_unavailable/);
 await assert.rejects(call('preview',{token:pending.token}),/invalid_invite/);
 assert.deepEqual((await call('list')).map(g=>g.id),[kept.id]);
 const archived=await call('archive',{id:kept.id,revision:kept.revision});
 assert.equal(await remove(kept.id,archived.revision),kept.id);
 await login(b);
 assert.deepEqual(await call('list'),[]);
 assert.deepEqual((await db.query('select data from public.finance_workspaces')).rows[0].data.transactions,personal.transactions);
 await db.exec('reset role');
 for(const table of ['group_members','group_entries']){
  assert.equal((await db.query('select count(*) n from mw_private.'+table+' where group_id=$1',[id])).rows[0].n,0);
 }
});

const ledger=vm.runInNewContext(readFileSync(new URL('../site/js/group-ledger.js',import.meta.url),'utf8')+';groupLedger');

test('group splits conserve paise for every participant count and reject mismatches',()=>{
 assert.equal(ledger.paise('1000.01'),100001);
 assert.equal(ledger.paise('0.1'),10);
 for(const value of ['-1','1.333','NaN','2e2','1000000001'])assert.throws(()=>ledger.paise(value));
 for(let count=1;count<=50;count++){
  const ids=Array.from({length:count},(_,i)=>String(i+1));
  for(const amount of [1,11,100,950001,100000000000]){
   const parts=ledger.split(amount,ids);
   const amounts=ids.map(id=>parts[id]||0);
   assert.equal(amounts.reduce((a,b)=>a+b,0),amount);
   assert.ok(Math.max(...amounts)-Math.min(...amounts)<=1);
  }
 }
 const shares=ledger.split(10001,[a,b],{[a]:'10.25',[b]:'89.76'});
 assert.equal(shares[a],1025);
 assert.equal(shares[b],8976);
 assert.throws(()=>ledger.split(10001,[a,b],{[a]:'10.25',[b]:'89.77'}));
 assert.throws(()=>ledger.split(10001,[]));
 assert.throws(()=>ledger.split(10001,[a,a]));
});

test('settlements reduce net debt and do not inflate spending or the personal copy',()=>{
 const item={id:'example',label:'Ferry',payer:a,amount:100001,shares:{[a]:50000,[b]:50001},date:'2024-01-05'};
 const g={me:a,title:'Mumbai',kind:'trip',members:[{id:a},{id:b},{id:c}],entries:[item,{payer:b,recipient:a,amount:20000}]};
 const s=ledger.summary(g);
 assert.equal(s.total,100001);
 assert.equal(s.me.share,50000);
 assert.equal(s.me.net,30001);
 assert.equal(s.payments[0].from,b);
 assert.equal(s.payments[0].to,a);
 assert.equal(s.payments[0].amount,30001);
 const copy=ledger.personalItem(g,item,'Cash','2024-01-05T01:00:00.000Z');
 assert.equal(copy.amount,500);
 assert.equal(copy.account,'cash');
 assert.equal(copy.type,'expense');
 assert.equal(ledger.personalItem(g,item,'UPI',copy.createdAt).id,copy.id);
 assert.throws(()=>ledger.personalItem({...g,me:c},item,'UPI'));
 g.entries.push({payer:b,recipient:a,amount:30001});
 assert.equal(ledger.summary(g).payments.length,0);
 assert.equal(ledger.summary(g).total,100001);
});

test('multi-payer recommendations settle all balances without changing original expenses',()=>{
 const group={me:a,members:[a,b,c].map(id=>({id})),entries:[
  {payer:a,amount:18000,shares:{[b]:9000,[c]:9000}},
  {payer:b,amount:27000,shares:{[a]:4000,[b]:8000,[c]:15000}}]};
 const computed=ledger.summary(group);
 assert.equal(computed.total,45000);
 assert.equal(computed.payments.length,2);
 for(const p of computed.payments)group.entries.push({payer:p.from,recipient:p.to,amount:p.amount});
 const final=ledger.summary(group);
 assert.ok(final.members.every(m=>m.net===0));
 assert.equal(final.total,computed.total);
});
