'use strict';

// Shared money stays in integer paise until it is formatted or explicitly copied.
const groupLedger=(()=>{
 function paise(text){
  const match=/^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  if(!match)throw Error('Use a positive amount with up to two decimal places.');
  const value=Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'));
  if(value>100000000000)throw Error('Enter an amount up to ₹1,00,00,00,000.');
  return value;
 }

 function split(amount,ids,manual){
  if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Enter an amount greater than zero.');
  if(!ids.length||ids.length!==new Set(ids).size)throw Error('Select who shares this expense.');
  const shares={};
  // A spare paise goes to each of the first participants in join order.
  ids.forEach((id,i)=>{
   const part=manual?paise(manual[id]||'0'):Math.floor(amount/ids.length)+Number(i<amount%ids.length);
   if(part)shares[id]=part;
  });
  if(Object.values(shares).reduce((a,b)=>a+b,0)!==amount)throw Error('The individual shares must add up to the total.');
  return shares;
 }

 function summary(group){
  const members=group.members.map(m=>({...m,paid:0,share:0,net:0}));
  const byId=new Map(members.map(m=>[m.id,m]));
  let total=0;
  for(const entry of group.entries){
   const payer=byId.get(entry.payer);
   payer.net+=entry.amount;
   if(entry.recipient){
    byId.get(entry.recipient).net-=entry.amount;
   }else{
    total+=entry.amount;
    payer.paid+=entry.amount;
    for(const [id,amount] of Object.entries(entry.shares)){
     const m=byId.get(id);
     m.share+=amount;
     m.net-=amount;
    }
   }
  }
  // Match net debts across all expenses, including previous partial settlements.
  const sort=(a,b)=>b.left-a.left||a.id.localeCompare(b.id);
  const side=sign=>members.filter(m=>m.net*sign>0).map(m=>({id:m.id,left:Math.abs(m.net)})).sort(sort);
  const debtors=side(-1),creditors=side(1),payments=[];
  let i=0,j=0;
  while(i<debtors.length&&j<creditors.length){
   const from=debtors[i],to=creditors[j],amount=Math.min(from.left,to.left);
   payments.push({from:from.id,to:to.id,amount});
   if(!(from.left-=amount))i++;
   if(!(to.left-=amount))j++;
  }
  return {total,members,byId,me:byId.get(group.me),payments};
 }

 function personalItem(group,entry,method,createdAt){
  const amount=entry.shares[group.me];
  if(!amount||entry.recipient)throw Error('There is no personal share for this entry.');
  return {id:'group-share-'+entry.id,type:'expense',description:(group.title+' · '+entry.label).slice(0,120),
   amount:amount/100,date:entry.date,method,category:group.kind==='trip'?'Travel & petrol':'Other',
   account:method==='Cash'?'cash':'bank',createdAt};
 }
 return {paise,split,summary,personalItem};
})();
