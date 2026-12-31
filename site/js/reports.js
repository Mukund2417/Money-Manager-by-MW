'use strict';

function reportToolbar(){
 const yearly=reportMode==='year';
 return `<div class="reporttoolbar">
  <div class="reporttabs" role="group" aria-label="Report period">
   <button type="button" data-action="report-month" aria-pressed="${!yearly}">Monthly</button>
   <button type="button" data-action="report-year" aria-pressed="${yearly}">Yearly</button>
  </div>
  ${yearly?`<div class="periodnav">
   <button type="button" data-action="year-prev" aria-label="Previous year">‹</button>
   <input id="reportYear" type="number" min="2000" max="2100" value="${reportYear}" aria-label="Report year">
   <button type="button" data-action="year-next" aria-label="Next year">›</button>
  </div>`:''}
  <div class="report-actions">
   <button type="button" data-action="print-report">Print</button>
   <button type="button" class="primary" data-action="download-report">${ledgerIcon('download')}Download PDF</button>
  </div>
 </div><div id="reportExport" role="status" hidden></div>`;
}

function reportMonthLabel(){
 return new Date(Number(month.slice(0,4)),Number(month.slice(5))-1,1)
  .toLocaleDateString('en-IN',{month:'long',year:'numeric'});
}

function yearSummary(){
 const year=String(reportYear),yearTx=state.transactions.filter(t=>t.date.startsWith(year+'-'));
 const months=Array.from({length:12},(_,i)=>{
  const key=`${year}-${String(i+1).padStart(2,'0')}`,tx=yearTx.filter(t=>t.date.startsWith(key));
  const expenses=sum(tx.filter(t=>t.type==='expense').map(t=>t.amount));
  const income=sum(tx.filter(t=>t.type==='income').map(t=>t.amount));
  return {key,label:new Date(reportYear,i,1).toLocaleDateString('en-IN',{month:'short'}),expenses,income,net:income-expenses,count:tx.length};
 });
 return {year,yearTx,months,yearExpenses:sum(months.map(m=>m.expenses)),yearIncome:sum(months.map(m=>m.income))};
}

// Both exports use the selected period and the same totals as the on-screen report.
function reportData(){
 const totals=(spent,income,count)=>[money(spent),money(income),money(income-spent),String(count)];
 const summary=['Expenses','Income','Net cash flow','Transactions'];
 if(reportMode==='year'){
  const {year,yearTx,months,yearExpenses,yearIncome}=yearSummary();
  return {key:year,title:year,summary,values:totals(yearExpenses,yearIncome,yearTx.length),sections:[
   {title:'Year breakdown',columns:['Month','Expenses','Income','Net','Entries'],widths:['*','*','*','*',46],numeric:1,
    rows:months.map(m=>[m.label,...totals(m.expenses,m.income,m.count)])}
  ]};
 }
 const s=stats();
 // Keep pasted line breaks from turning a single entry into a page-tall row.
 const line=value=>value.replace(/\s+/g,' ').trim();
 const categories=Object.entries(s.group).sort((a,b)=>b[1]-a[1]).map(([name,total])=>[line(name),money(total)]);
 const rows=sorted(s.tx).map(t=>[
  t.date,[t.description,t.note].filter(Boolean).map(line).join('\n'),
  t.type==='transfer'?(t.account==='bank'?'Bank to cash':'Cash to bank'):line(t.category),
  t.type[0].toUpperCase()+t.type.slice(1)+'\n'+t.method,money(t.amount)
 ]);
 return {key:month,title:reportMonthLabel(),summary,values:totals(s.spent,s.income,s.tx.length),sections:[
  {title:'Expenses by category',columns:['Category','Expenses'],widths:['*',115],numeric:1,rows:categories},
  {title:'Transactions',columns:['Date','Description','Category','Type / method','Amount'],widths:[57,'*',88,74,90],numeric:4,rows}
 ].filter(section=>section.rows.length)};
}

function reportPdf(data){
 const ink='#163a32',accent='#167258';
 const layout={
  hLineWidth:()=>0,vLineWidth:()=>0,paddingLeft:()=>6,paddingRight:()=>6,
  paddingTop:()=>6,paddingBottom:()=>6,
  fillColor:i=>i===0?ink:i%2?'#eff6f3':'#fafcfb'
 };
 function grid(columns,rows,widths,numeric){
  const body=[columns,...rows].map((row,i)=>row.map((text,j)=>({
   text,bold:!i,color:i?ink:'#ffffff',alignment:j>=numeric?'right':'left',
   wordBreak:/\S{11}/u.test(text)?'break-all':'normal'
  })));
  return {layout,table:{headerRows:1,keepWithHeaderRows:1,dontBreakRows:true,widths,body}};
 }
 const content=[
  {text:'Money Manager by MW',bold:true,color:accent,fontSize:12},
  {text:data.title,fontSize:24,bold:true,margin:[0,4,0,16]},
  grid(data.summary,[data.values],['*','*','*','*'],0)
 ];
 if(!data.sections.length)content.push({text:'No transactions this month.',margin:[0,18,0,0]});
 for(const section of data.sections){
  content.push({text:section.title,bold:true,fontSize:14,margin:[0,18,0,8],headlineLevel:1});
  content.push(grid(section.columns,section.rows,section.widths,section.numeric));
 }
 return {
  info:{title:'Money Manager by MW - '+data.title},pageSize:'A4',pageMargins:[32,36,32,48],
  defaultStyle:{font:'Roboto',fontSize:9.5,color:ink,lineHeight:1.15},content,
  pageBreakBefore:(node,context)=>node.headlineLevel===1&&!context.getFollowingNodesOnPage().length,
  footer:(page,total)=>({columns:[{text:'Money Manager by MW   /   '+data.title},{text:page+' / '+total,alignment:'right'}],
   fontSize:9,color:'#4c655e',margin:[32,16,32,0]})
 };
}

function printableReport(data){
 const row=(cells,tag)=>'<tr>'+cells.map(value=>`<${tag}>${esc(value)}</${tag}>`).join('')+'</tr>';
 const grid=(columns,rows)=>`<table><thead>${row(columns,'th')}</thead><tbody>${rows.map(values=>row(values,'td')).join('')}</tbody></table>`;
 return `<section id="paperReport"><strong>Money Manager by MW</strong><h1>${esc(data.title)}</h1>
  ${grid(data.summary,[data.values])}
  ${data.sections.map(s=>`<h2>${esc(s.title)}</h2>${grid(s.columns,s.rows)}`).join('')||'<p>No transactions this month.</p>'}
 </section>`;
}

function printReport(){
 if(balanceHidden)return toast('Show amounts before printing your report.');
 const fallback=()=>toast('Printing is unavailable here. Choose Download PDF.');
 if(typeof window.print!=='function')return fallback();
 document.getElementById('paperReport')?.remove();
 $('#content').insertAdjacentHTML('beforeend',printableReport(reportData()));
 // Keep the sheet mounted for browsers whose print dialog opens asynchronously.
 try{window.print();}
 catch{document.getElementById('paperReport')?.remove();fallback();}
}
window.addEventListener?.('afterprint',()=>document.getElementById('paperReport')?.remove());

let pdfLibrary,reportUrl;
function loadScriptAsset(src){
 return new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src=src;
  script.onload=resolve;
  script.onerror=()=>{script.remove();reject(Error('Component unavailable'));};
  document.head.append(script);
 });
}

function loadPdfLibrary(){
 if(!pdfLibrary){
  pdfLibrary=loadScriptAsset('js/pdfmake.min.js')
   .then(()=>loadScriptAsset('js/vfs_fonts.js'))
   .then(()=>window.pdfMake)
   .catch(error=>{pdfLibrary=null;throw error;});
 }
 return pdfLibrary;
}

function clearReportExport(){
 if(reportUrl)URL.revokeObjectURL(reportUrl);
 reportUrl=null;
}

async function downloadReport(button,getData=reportData){
 if(balanceHidden)return toast('Show amounts before downloading your report.');
 if(button.disabled)return;
 const status=$('#reportExport'),epoch=authEpoch;
 const current=()=>authEpoch===epoch&&!balanceHidden&&$('#reportExport')===status;
 button.disabled=true;
 clearReportExport();
 status.hidden=false;
 status.textContent='Preparing PDF…';
 try{
  const pdf=await loadPdfLibrary();
  if(!current())return;
  const data=getData();
  const blob=await pdf.createPdf(reportPdf(data)).getBlob();
  if(!current())return;
  reportUrl=URL.createObjectURL(blob);
  const save=document.createElement('a'),open=document.createElement('a');
  save.href=open.href=reportUrl;
  save.download='money-manager-'+data.key+'.pdf';
  save.textContent='Save PDF';
  open.textContent='Open PDF';
  open.target='_blank';
  open.rel='noopener';
  status.textContent='PDF ready. ';
  status.append(save,' · ',open,' (on iPhone, use Share → Save to Files).');
  // Keep both links available for browsers that require a second user gesture.
  save.click();
 }catch{
  if(current()&&!reportUrl)status.textContent='Couldn’t create the PDF. Check your connection and retry.';
 }finally{button.disabled=false;}
}
