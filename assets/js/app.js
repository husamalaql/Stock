import "./components.js";
import { otaReady } from "./ota-readiness.js";
import { isNativeApp, initLocalStock, localStockApi } from "./local-stock.js";
import { Capacitor, registerPlugin } from "@capacitor/core";
const StockBarcodeScanner = registerPlugin("StockBarcodeScanner");
const StockFilePicker = registerPlugin("StockFilePicker");
const StockBiometric = registerPlugin("StockBiometric");

const $ = (id) => document.getElementById(id);
let activeFeatureSettings={inventory_enabled:false,pricing_enabled:false};
async function loadFeatureSettings(){try{activeFeatureSettings=await api("get_feature_settings");}catch(_){activeFeatureSettings={inventory_enabled:false,pricing_enabled:false};}return activeFeatureSettings;}
const money = (v) => new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(Number(v||0));
const pdfMoney = (v) => new Intl.NumberFormat("en-US",{maximumFractionDigits:0}).format(Math.round(Number(v)||0));
const number = (v) => new Intl.NumberFormat("en-US",{maximumFractionDigits:0}).format(Number(v||0));
const token=()=>sessionStorage.getItem("stock_session")||"";
async function api(action,payload={}){await initLocalStock();return localStockApi(action,{...payload,sessionId:token()});}

function requireSession(){
  if(!token()) location.replace("index.html");
}
function setupLogout(){
 const btn=$("logout-btn");
 if(btn)btn.addEventListener("click",async()=>{await api("logout").catch(()=>{});sessionStorage.removeItem("stock_session");sessionStorage.removeItem("stock_is_admin");clearAnalysisPreferences();location.replace("index.html");});
}
let sessionGuardStarted=false;
function endLocalSession(){sessionStorage.removeItem("stock_session");sessionStorage.removeItem("stock_is_admin");clearAnalysisPreferences();location.replace("index.html");}
function startSessionGuard(){sessionGuardStarted=true;}

async function initLogin(){
 const form=$("login-form"),button=$("login-btn"),errorBox=$("login-error"),passwordInput=$("password");
 const biometricButton=$("biometric-login-btn");
 const pinEntry=$("pin-entry");
 let passwordless=false;
 let invalidPinTimer=null;
 const revealLoginForm=(focusPin=false)=>{
  document.body.classList.remove("login-pending");
  if(focusPin&&passwordInput){try{passwordInput.focus({preventScroll:true});}catch(_){passwordInput.focus();}}
 };
 const showInvalidPin=()=>{
  if(!pinEntry||!passwordInput)return;
  passwordInput.value="";
  pinEntry.classList.add("is-invalid");
  if(invalidPinTimer)clearTimeout(invalidPinTimer);
  invalidPinTimer=setTimeout(()=>pinEntry.classList.remove("is-invalid"),1000);
 };
 passwordInput?.addEventListener("input",()=>{
  const clean=(passwordInput.value||"").replace(/[^0-9]/g,"").slice(0,4);
  if(passwordInput.value!==clean)passwordInput.value=clean;
  pinEntry?.classList.remove("is-invalid");
 });
 pinEntry?.addEventListener("click",()=>passwordInput?.focus());
 try{
  await otaReady;
  await initLocalStock();
  const loginSettings=await localStockApi("get_login_settings",{});
  passwordless=!!loginSettings.passwordless;
  if(token()){const state=await api("session_status");if(state.valid){location.replace("dashboard.html");return;}sessionStorage.removeItem("stock_session");sessionStorage.removeItem("stock_is_admin");}
 }catch(e){revealLoginForm();if(errorBox)errorBox.textContent=e.message||"تعذر فتح قاعدة SQLite.";return;}
 const performLogin=async(biometricAuthenticated=false)=>{
  if(!button||button.disabled)return false;
  const password=passwordInput?.value||"";
  button.disabled=true;button.textContent="جارٍ الدخول...";if(errorBox)errorBox.textContent="";
  try{
   const result=await api("login",{password,biometricAuthenticated});
   sessionStorage.setItem("stock_session",result.token);
   sessionStorage.setItem("stock_is_admin",result.is_admin?"1":"0");
   location.replace("dashboard.html");
   return true;
  }catch(e){
   if(errorBox)errorBox.textContent=e.message||"كلمة المرور غير صحيحة.";
   if(!biometricAuthenticated)showInvalidPin();
   button.disabled=false;button.textContent="دخول";
   return false;
  }
 };
 if(passwordless){
  if(passwordInput){passwordInput.required=false;passwordInput.maxLength=4;}
  const loggedIn=await performLogin();
  if(!loggedIn)revealLoginForm();
  return;
 }
 if(passwordInput){passwordInput.required=true;passwordInput.maxLength=4;}
 form?.addEventListener("submit",async event=>{event.preventDefault();await performLogin();});
 passwordInput?.addEventListener("input",()=>{
  const pin=passwordInput.value||"";
  if(pin.length===4&&/^\d{4}$/.test(pin)&&!button?.disabled)performLogin();
 });
 let biometricAvailable=false;
 if(biometricButton){
  try{
   const availability=await StockBiometric.isAvailable();
   biometricAvailable=!!availability?.available;
  }catch(_){}
  if(biometricAvailable){
   biometricButton.hidden=false;
   biometricButton.addEventListener("click",async()=>{
    biometricButton.disabled=true;biometricButton.textContent="جارٍ التحقق من البصمة...";
    if(errorBox)errorBox.textContent="";
    try{
     await StockBiometric.authenticate();
     await performLogin(true);
    }catch(error){
     const message=String(error?.message||error||"");
     if(errorBox&&!/cancel|negative|use password|user canceled|canceled/i.test(message))errorBox.textContent=message||"تعذر التحقق بالبصمة. استخدم الرقم السري.";
    }finally{
     biometricButton.disabled=false;
     biometricButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11a2 2 0 0 0-2 2c0 2.2-.4 4.3-1.2 6.3M14 13c0 3.1-.6 5.7-1.7 8M8 13a4 4 0 0 1 8 0c0 1.2-.1 2.3-.3 3.3M5.5 13a6.5 6.5 0 0 1 13 0M3 13a9 9 0 0 1 18 0M5.2 17.2c.3 1.2.7 2.3 1.2 3.3"/></svg><span>الدخول بالبصمة</span>';
    }
   });
  }
 }
 // Show the PIN screen first. Biometric authentication remains available through its button.
 revealLoginForm(true);
}
function iconSvg(name){
  const paths={
    inventory:'<path d="M3 7.5 12 3l9 4.5-9 4.5-9-4.5Z"/><path d="M3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5M12 12v9"/>',
    boxes:'<path d="m12 3 9 4.5v9L12 21l-9-4.5v-9L12 3Z"/><path d="m3.3 7.7 8.7 4.4 8.7-4.4M12 12v9"/>',
    cost:'<circle cx="12" cy="12" r="9"/><path d="M16 8.5c-.7-.8-1.8-1.2-3.2-1.2-1.7 0-2.8.8-2.8 2s1 1.8 2.8 2.2l.8.2c1.7.4 2.8 1 2.8 2.3s-1.2 2.3-3.2 2.3c-1.5 0-2.8-.5-3.7-1.5M12 5.5v13"/>',
    sales:'<path d="M4 17 10 11l4 4 6-8"/><path d="M14 7h6v6"/>',
    discount:'<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
    in:'<path d="M12 19V5m-6 6 6-6 6 6"/>',
    out:'<path d="M12 5v14m-6-6 6 6 6-6"/>',
    negative:'<circle cx="12" cy="12" r="9"/><path d="M7 12h10"/>'
  };
  return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+(paths[name]||paths.inventory)+'</svg>';
}
function statCard(title,value,note,icon,valueClass=""){
  return `<article class="stat-card"><div class="stat-top"><span>${title}</span><span class="stat-icon">${iconSvg(icon)}</span></div><div class="stat-value ${valueClass}">${value}</div></article>`;
}

const PDF_FIELD_LABELS=[
 ["item_no","رقم الصنف"],["barcode","الباركود"],["item_name","اسم الصنف"],
 ["item_category","الفئة"],["group_name","المجموعة"],["brand","الماركة"],
 ["item_status","الحالة"],["unit","الوحدة"],["quantity","الكمية"],
 ["negative_qty","الكمية السالبة"],["qty_in","الكميات الداخلة"],["qty_out","الكميات الخارجة"],
 ["cost","التكلفة"],["total_cost","اج التكلفة"],["sale_price","البيع"],
 ["total_sale_price","اج البيع"],["discount_price","التخفيض"],
 ["total_discount_price","اج التخفيض"],["inventory_count","الجرد"],["inventory_deficit","عجز الجرد"],["row_no","#"]
];
function pdfTable(headers,rows,wide=false,options={}){
 let colgroup="",hiddenIndexes=new Set(options.hiddenIndexes||[]);
 if(wide){
  const weights=options.weights||headers.map((header,i)=>{
   const values=rows.map(row=>String(row[i]??"")).filter(v=>v&&v!=="—");
   const maxLen=values.reduce((m,v)=>Math.max(m,v.length),1);
   const avgLen=values.length?values.reduce((n,v)=>n+v.length,0)/values.length:1;
   let weight=Math.max(2.4,Math.min(13,(maxLen*.55+avgLen*.45)*.72));
   if(header==="#")weight=2.2;
   if(header==="رقم الصنف"||header==="الباركود")weight=Math.max(3.5,Math.min(6.5,weight));
   if(header==="اسم الصنف")weight=Math.max(8,Math.min(15,weight));
   if(header==="المجموعة")weight=Math.max(2.4,Math.min(9,weight*.78));
   if(header==="الماركة")weight=Math.max(2.4,Math.min(9,weight*.88));
   return weight;
  });
  const total=weights.reduce((a,b)=>a+b,0);
  colgroup='<colgroup>'+weights.map(w=>'<col style="width:'+((w/total)*100).toFixed(2)+'%">').join('')+'</colgroup>';
 }
 const cell=(v,i,tag)=>'<'+tag+(hiddenIndexes.has(i)?' class="pdf-hidden-column" aria-hidden="true"':'')+'>'+escapeHtml(hiddenIndexes.has(i)?"":(v??"—"))+'</'+tag+'>';
 const head="<thead><tr>"+headers.map((h,i)=>cell(h,i,"th")).join("")+"</tr></thead>";
 const body="<tbody>"+(rows.length?rows.map(row=>"<tr>"+row.map((v,i)=>cell(v,i,"td")).join("")+"</tr>").join(""):'<tr><td colspan="'+headers.length+'">لا توجد بيانات.</td></tr>')+"</tbody>";
 return '<table class="pdf-table'+(wide?' pdf-wide-table':'')+'">'+colgroup+head+body+'</table>';
}
function pdfReportHeader(title,subtitle){
 const stamp=new Intl.DateTimeFormat("ar-YE",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Aden"}).format(new Date());
 return '<header class="pdf-report-header"><div class="pdf-heading"><h1>'+escapeHtml(title)+'</h1>'+(subtitle===false?'':'<p>'+escapeHtml(subtitle||"تقرير نظام إدارة المخزون")+'</p>')+'</div><div class="pdf-date">'+escapeHtml(stamp)+'</div></header>';
}
function pdfReportFooter(){return '<footer class="pdf-report-footer"><span class="pdf-page-number"></span></footer>';}
function pdfExportErrorMessage(error){
 const message=String(error?.message||error||"");
 if(/not implemented|not available|plugin.*not found|does not have a method/i.test(message)){
  return "تصدير PDF يحتاج إلى تحديث التطبيق. افتح الإعدادات ثم تحديث التطبيق وثبّت الإصدار الجديد.";
 }
 return message||"تعذر إنشاء تقرير PDF.";
}
function paginatePdfPages(root,landscape){
 const header=root.querySelector(".pdf-report-header");
 const contentNodes=[...root.children].filter(node=>!node.matches(".pdf-report-header,.pdf-report-footer"));
 const groups=[...root.querySelectorAll(":scope > .pdf-group-page")];
 const hasGroupedTables=groups.length>0;
 const width=landscape?"285mm":"198mm";
 const pageHeight=landscape?"194mm":"281mm";
 const contentHeight=landscape?"185mm":"272mm";
 root.classList.add("pdf-paginating");
 root.style.cssText="display:block!important;position:fixed!important;left:-100000px!important;top:0!important;width:"+width+"!important;margin:0!important;padding:0!important";
 const pages=[];
 let page=null,body=null;
 const makePage=()=>{
  page=document.createElement("section");page.className="pdf-page";
  page.style.cssText="position:relative;width:"+width+";height:"+pageHeight+";box-sizing:border-box;break-after:page;page-break-after:always;padding:0 0 9mm;margin:0;overflow:hidden";
  body=document.createElement("div");body.className="pdf-page-content";
  body.style.cssText="height:"+contentHeight+";overflow:hidden;box-sizing:border-box;width:100%";
  page.appendChild(body);
  const footer=document.createElement("footer");footer.className="pdf-page-footer";
  footer.style.cssText="position:absolute;bottom:0;left:0;right:0;height:7mm;border-top:1px solid #000;text-align:center;font-size:11px;line-height:6mm";
  page.appendChild(footer);pages.push(page);root.appendChild(page);
  footer.textContent=String(pages.length);
 };
 const overflow=()=>body.scrollHeight>body.clientHeight+1;
 const startPage=(includeHeader=false)=>{makePage();if(includeHeader&&header)body.appendChild(header.cloneNode(true));};
 root.innerHTML="";
 startPage(true);
 if(hasGroupedTables){
  for(const group of groups){
   const heading=group.querySelector(".pdf-items-group-heading");
   const sourceTable=group.querySelector("table");
   if(!heading||!sourceTable)continue;
   const sourceRows=[...sourceTable.querySelectorAll("tbody tr")];
   const makeGroup=(targetBody)=>{
    const section=document.createElement("section");section.className="pdf-group-page";
    section.style.cssText="display:block;margin:0 0 3mm;padding:0;break-inside:auto;page-break-inside:auto";
    section.appendChild(heading.cloneNode(true));
    const table=sourceTable.cloneNode(false);
    const colgroup=sourceTable.querySelector("colgroup"),thead=sourceTable.querySelector("thead");
    if(colgroup)table.appendChild(colgroup.cloneNode(true));
    if(thead)table.appendChild(thead.cloneNode(true));
    const tbody=document.createElement("tbody");table.appendChild(tbody);section.appendChild(table);targetBody.appendChild(section);
    return {section,tbody};
   };
   let current=makeGroup(body),rowsOnPage=0;
   for(const sourceRow of sourceRows){
    const row=sourceRow.cloneNode(true);current.tbody.appendChild(row);
    if(overflow()){
     row.remove();
     if(rowsOnPage===0){
      current.section.remove();
      if(body.children.length===1 && body.firstElementChild?.classList.contains("pdf-report-header")){
       page.remove();pages.pop();startPage(true);
      }else{
       startPage(false);
      }
      current=makeGroup(body);
     }else{
      startPage(false);current=makeGroup(body);
     }
     current.tbody.appendChild(sourceRow.cloneNode(true));rowsOnPage=1;
    }else rowsOnPage++;
   }
  }
 }else{
  let pendingHeading=null;
  const makeTableBody=(sourceTable)=>{
   const table=sourceTable.cloneNode(false);
   const colgroup=sourceTable.querySelector("colgroup"),thead=sourceTable.querySelector("thead");
   if(colgroup)table.appendChild(colgroup.cloneNode(true));
   if(thead)table.appendChild(thead.cloneNode(true));
   const tbody=document.createElement("tbody");table.appendChild(tbody);body.appendChild(table);
   return tbody;
  };
  const startTablePage=(sourceTable,heading)=>{
   startPage(false);
   if(heading)body.appendChild(heading.cloneNode(true));
   return makeTableBody(sourceTable);
  };
  for(let index=0;index<contentNodes.length;index++){
   const sourceNode=contentNodes[index];
   if(sourceNode.tagName==="H2"&&contentNodes[index+1]?.tagName==="TABLE"){
    const heading=sourceNode.cloneNode(true);body.appendChild(heading);pendingHeading=sourceNode;continue;
   }
   if(sourceNode.tagName==="TABLE"){
    const sourceRows=[...sourceNode.querySelectorAll("tbody tr")];
    let targetBody=makeTableBody(sourceNode);
    for(const sourceRow of sourceRows){
     const row=sourceRow.cloneNode(true);targetBody.appendChild(row);
     if(overflow()){
      row.remove();
      const hasRows=targetBody.children.length>0;
      if(!hasRows&&pendingHeading){
       const table=targetBody.parentElement;table.remove();
       const headingInPage=[...body.children].find(el=>el.tagName==="H2"&&el.textContent===pendingHeading.textContent);
       if(headingInPage)headingInPage.remove();
      }
      targetBody=startTablePage(sourceNode,pendingHeading);
      targetBody.appendChild(sourceRow.cloneNode(true));
     }
    }
    pendingHeading=null;
   }else{
    const clone=sourceNode.cloneNode(true);body.appendChild(clone);
    if(overflow()){
     clone.remove();startPage(false);body.appendChild(sourceNode.cloneNode(true));
    }
   }
  }
 }
 root.classList.remove("pdf-paginating");
 root.style.cssText="";
 pages.forEach((p,i)=>{if(i===pages.length-1){p.style.breakAfter="auto";p.style.pageBreakAfter="auto";}});
}
async function exportPdfDocument({name,title,subtitle,content,landscape=false}){
 let root=$("stock-pdf-report");
 if(!root){root=document.createElement("div");root.id="stock-pdf-report";document.body.appendChild(root);}
 root.className=landscape?"pdf-landscape":"pdf-portrait";
 root.innerHTML=pdfReportHeader(title,subtitle)+content+pdfReportFooter();
 let style=$("stock-pdf-print-style");
 if(!style){style=document.createElement("style");style.id="stock-pdf-print-style";document.head.appendChild(style);}
 style.textContent=[
 "@page{size:A4 "+(landscape?"landscape":"portrait")+";margin:7mm 6mm 9mm}",
 "@media screen{#stock-pdf-report{display:none!important}}",
 "#stock-pdf-report.pdf-paginating{font-family:Arial,'Noto Naskh Arabic',Tahoma,sans-serif!important;font-size:14px!important;line-height:1.35!important;direction:rtl!important;color:#000!important}",
 "#stock-pdf-report.pdf-paginating .pdf-report-header{display:flex;align-items:center;justify-content:space-between;gap:6px;border-bottom:1px solid #000;padding:0 0 2px;margin:0 0 4px}",
 "#stock-pdf-report.pdf-paginating .pdf-heading{text-align:center;flex:1}#stock-pdf-report.pdf-paginating .pdf-heading h1{font-size:15px;margin:0 0 1px;font-weight:800}#stock-pdf-report.pdf-paginating .pdf-heading p{margin:0;font-size:11px}",
 "#stock-pdf-report.pdf-paginating .pdf-items-group-heading{font-size:15px;font-weight:800;text-align:center;margin:0 0 6px;padding:0 0 4px;border-bottom:1px solid #000}",
 "#stock-pdf-report.pdf-paginating .pdf-table{width:100%;border-collapse:collapse;table-layout:auto;font-size:14px;margin:0 0 6px}",
 "#stock-pdf-report.pdf-paginating .pdf-table th,#stock-pdf-report.pdf-paginating .pdf-table td{border:1px solid #555;padding:3px 4px;text-align:right;vertical-align:middle;white-space:normal;overflow-wrap:anywhere}",
 "#stock-pdf-report.pdf-paginating .pdf-wide-table{font-size:12px;table-layout:fixed}#stock-pdf-report.pdf-paginating .pdf-wide-table th,#stock-pdf-report.pdf-paginating .pdf-wide-table td{padding:2px 2px;line-height:1.25;word-break:normal}",
 "#stock-pdf-report.pdf-paginating .pdf-analysis-group{display:block;width:100%;border:1px solid #333;border-radius:4px;padding:5px 6px;margin:0 0 7px}",
 "#stock-pdf-report.pdf-paginating .pdf-section-title{font-size:15px;font-weight:800;margin:7px 0 5px;padding:0 0 3px;border-bottom:1px solid #000}",
 "@media print{html,body{background:#fff!important;color:#000!important;margin:0!important;padding:0!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
 "body>*:not(#stock-pdf-report){display:none!important}",
 "#stock-pdf-report{display:block!important;position:static!important;width:100%!important;color:#000!important;font-family:Arial,'Noto Naskh Arabic',Tahoma,sans-serif!important;direction:rtl!important;font-size:14px!important;line-height:1.35!important}",
 "#stock-pdf-report *{box-sizing:border-box;color:#000!important}",
 ".pdf-report-header{display:flex;align-items:center;justify-content:space-between;gap:6px;border-bottom:1px solid #000;padding:0 0 2px;margin:0 0 4px;break-inside:avoid;page-break-inside:avoid;break-after:avoid-page;page-break-after:avoid}",
 ".pdf-heading{text-align:center;flex:1}.pdf-heading h1{font-size:15px;margin:0 0 1px;font-weight:800}.pdf-heading p{margin:0;font-size:11px}",
 ".pdf-date{font-size:11px;text-align:left;white-space:nowrap}",
 ".pdf-section-title{font-size:15px;font-weight:800;margin:7px 0 5px;padding:0 0 3px;border-bottom:1px solid #000;break-after:avoid-page;page-break-after:avoid}",
 ".pdf-group-page{display:block;margin:0 0 12px;padding:0;break-inside:auto;page-break-inside:auto}.pdf-items-group-heading{font-size:15px;font-weight:800;text-align:center;margin:0 0 6px;padding:0 0 4px;border-bottom:1px solid #000;break-after:avoid-page;page-break-after:avoid}",
 ".pdf-summary-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;margin:0 0 7px}",
 ".pdf-summary-card{border:1px solid #555;border-radius:3px;padding:4px 6px;break-inside:avoid;page-break-inside:avoid}",
 ".pdf-summary-card span{display:block;font-size:14px}.pdf-summary-card strong{display:block;font-size:14px;margin-top:1px}",
  ".pdf-analysis-group{display:block;width:100%;border:1px solid #333;border-radius:4px;padding:5px 6px;margin:0 0 7px;break-inside:avoid;page-break-inside:avoid}.pdf-analysis-group h3{font-size:14px;font-weight:800;margin:0 0 4px;padding:0 0 3px;border-bottom:1px solid #555}.pdf-analysis-table{font-size:10px!important;margin:0!important;table-layout:fixed!important}.pdf-analysis-table th,.pdf-analysis-table td{font-size:10px!important;line-height:1.15!important;padding:2px 1px!important;text-align:center!important;overflow-wrap:anywhere!important;word-break:normal!important}.pdf-analysis-table th{font-weight:800}",
 ".pdf-divider{border:0;border-top:1px solid #000;margin:8px 0 6px}",
 ".pdf-table{width:100%;border-collapse:collapse;table-layout:auto;font-size:14px;margin:0 0 6px;color:#000}",
 ".pdf-table{border-bottom:1.5px solid #000}.pdf-table thead{display:table-header-group}.pdf-table tr{break-inside:avoid;page-break-inside:avoid}.pdf-table tbody tr:last-child td{border-bottom:1.5px solid #000}",
 ".pdf-table th{background:#eee!important;font-weight:800}",
 ".pdf-table th,.pdf-table td{border:1px solid #555;padding:3px 4px;text-align:right;vertical-align:middle;white-space:normal;overflow-wrap:anywhere;color:#000!important}",
 ".pdf-wide-table{font-size:12px;table-layout:fixed;border-bottom:1.5px solid #000}.pdf-wide-table th,.pdf-wide-table td{padding:2px 2px;line-height:1.25;word-break:normal}.pdf-wide-table tbody tr:last-child td{border-bottom:1.5px solid #000}.pdf-wide-table th{white-space:normal}.pdf-wide-table td{overflow-wrap:anywhere}.pdf-wide-table .pdf-hidden-column{visibility:hidden!important;border-color:transparent!important;background:transparent!important;padding:0!important}",
 ".pdf-item-table td:first-child{width:34%;font-weight:700;background:#eee}",
 ".pdf-note{font-size:12px;margin:3px 0 5px;color:#000!important}",
 ".pdf-report-footer{display:none!important}.pdf-page{display:block!important;position:relative!important;break-after:page!important;page-break-after:always!important;overflow:hidden!important}.pdf-page:last-child{break-after:auto!important;page-break-after:auto!important}.pdf-page-content{overflow:hidden!important}.pdf-page-footer{display:block!important;position:absolute!important;bottom:0!important;left:0!important;right:0!important;height:7mm!important;border-top:1px solid #000!important;text-align:center!important;font-size:11px!important;line-height:6mm!important}}"
 ].join("");
 style.textContent += "#stock-pdf-report .pdf-variance-deficit,#stock-pdf-report .pdf-summary-card.pdf-variance-deficit,#stock-pdf-report .pdf-summary-card.pdf-variance-deficit strong{color:#8f1020!important;background:#fff0f1!important;font-weight:900!important}#stock-pdf-report .pdf-variance-balanced,#stock-pdf-report .pdf-summary-card.pdf-variance-balanced,#stock-pdf-report .pdf-summary-card.pdf-variance-balanced strong{color:#24558e!important;background:#edf3fc!important;font-weight:900!important}#stock-pdf-report .pdf-variance-surplus,#stock-pdf-report .pdf-summary-card.pdf-variance-surplus,#stock-pdf-report .pdf-summary-card.pdf-variance-surplus strong{color:#075b35!important;background:#eaf7ef!important;font-weight:900!important}";
 paginatePdfPages(root,landscape);
 if(isNativeApp&&Capacitor.getPlatform()==="android"){
  if(typeof StockFilePicker.printPdf!=="function")throw new Error("ميزة طباعة PDF غير متوفرة في نسخة التطبيق الحالية. ثبّت آخر APK.");
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const result=await StockFilePicker.printPdf({name,landscape});
  if(!result?.started)throw new Error("لم تبدأ خدمة الطباعة. تحقق من توفر خدمة الطباعة في Android ثم أعد المحاولة.");
 }else window.print();
}
function pdfSummaryCards(entries){
 return '<div class="pdf-summary-grid">'+entries.map(([label,value])=>'<div class="pdf-summary-card"><span>'+escapeHtml(label)+'</span><strong>'+escapeHtml(value)+'</strong></div>').join("")+'</div>';
}
async function exportDashboardPdf(){
 const button=$("dashboard-pdf-btn");if(button){button.disabled=true;button.classList.add("is-loading");}
 try{
  await loadFeatureSettings();
  const dimensions=selectedDimensions.concat(selectedFilters.map(f=>f.dimension).filter(k=>!selectedDimensions.includes(k)));
  const [summary,analysis]=await Promise.all([api("summary"),api("analysis",{dimensions,filters:selectedFilters})]);
  const s=summary.summary.overall;
  const entries=[["عدد الأصناف",number(s.items)],["إجمالي الكمية",number(s.quantity)],...(activeFeatureSettings.inventory_enabled?[["إجمالي الجرد",number(s.inventory_count)],["عجز الجرد",number(Number(s.quantity||0)+Number(s.negative_qty||0)-Number(s.inventory_count||0))]]:[]),["إجمالي التكلفة",pdfMoney(s.total_cost)],["قيمة البيع",pdfMoney(s.total_sale_price)],["قيمة التخفيض",pdfMoney(s.total_discount_price)],["الكميات الداخلة",number(s.qty_in)],["الكميات الخارجة",number(s.qty_out)],["الكمية السالبة",number(s.negative_qty)]];
  const summaryHtml='<h2 class="pdf-section-title">أولاً: تقرير الجرد العام</h2>'+pdfSummaryCards(entries);
  const groupCards=analysis.nodes.map(n=>{
   const metrics=[["عدد الأصناف",number(n.items)],["إجمالي الكمية",number(n.quantity)],...(activeFeatureSettings.inventory_enabled?[["إجمالي الجرد",number(n.inventory_count)],["عجز الجرد",number(Number(n.quantity||0)+Number(n.negative_qty||0)-Number(n.inventory_count||0))]]:[]),["الكميات الداخلة",number(n.qty_in)],["الكميات الخارجة",number(n.qty_out)],["الكمية السالبة",number(n.negative_qty)],["إجمالي التكلفة",pdfMoney(n.total_cost)],["قيمة البيع",pdfMoney(n.total_sale_price)],["قيمة التخفيض",pdfMoney(n.total_discount_price)],];
   const table=pdfTable(metrics.map(([label])=>label),[metrics.map(([,value])=>value)],true,{weights:metrics.map(()=>1)}).replace("pdf-wide-table","pdf-wide-table pdf-analysis-table");
   return '<section class="pdf-analysis-group"><h3>'+escapeHtml(n.name||"بدون تصنيف")+'</h3>'+table+'</section>';
  }).join("");
  const analysisHtml='<hr class="pdf-divider"><h2 class="pdf-section-title">ثانياً: تقرير الفرز والتصفية</h2>'+groupCards;
  await exportPdfDocument({name:"Stock-Inventory-Report",title:"تقرير المخزون",subtitle:"ملخص الجرد العام وتحليل الفرز والتصفية",content:summaryHtml+analysisHtml});
 }catch(error){showToast(pdfExportErrorMessage(error),"error");}
 finally{if(button){button.disabled=false;button.classList.remove("is-loading");}}
}
async function exportItemsPdf(items,filters=[]){
  const button=$("items-pdf-btn");if(button){button.disabled=true;button.classList.add("is-loading");}
  try{
   if(!Array.isArray(items)||!items.length)throw new Error("لا توجد أصناف لتصديرها.");
   const columns=[
    ["#",(x,i)=>number(i+1)],["رقم الصنف",x=>x.item_no||"—"],["الباركود",x=>x.barcode||"—"],
    ["اسم الصنف",x=>x.item_name||"—"],["الوحدة",x=>x.unit||"—"],["الكمية",x=>number(x.quantity)],...(activeFeatureSettings.inventory_enabled?[["الجرد",x=>number(x.inventory_count)],["عجز الجرد",x=>number(Number(x.quantity||0)+Number(x.negative_qty||0)-Number(x.inventory_count||0))]]:[]),
    ["الكمية السالبة",x=>number(x.negative_qty)],["الداخل",x=>number(x.qty_in)],["الخارج",x=>number(x.qty_out)],
    ["التكلفة",x=>pdfMoney(x.cost)],["اج التكلفة",x=>pdfMoney(x.total_cost)],
    ["البيع",x=>pdfMoney(x.sale_price)],["اج البيع",x=>pdfMoney(x.total_sale_price)],
    ["التخفيض",x=>pdfMoney(x.discount_price)],["اج التخفيض",x=>pdfMoney(x.total_discount_price)]
   ];
   const columnWidths={"#":5,"رقم الصنف":9.5,"الباركود":9.5,"اسم الصنف":30,"الوحدة":6,"الكمية":6,"الجرد":6,"عجز الجرد":7,"الكمية السالبة":8,"السالب":6,"الداخل":6,"الخارج":6,"التكلفة":8.5,"اج التكلفة":10.5,"البيع":8.5,"اج البيع":10.5,"التخفيض":8.5,"اج التخفيض":10.5};
   const visibleColumns=columns;
   const weights=visibleColumns.map(([label])=>columnWidths[label]||0);
   const headers=visibleColumns.map(([label])=>label);
   const groupingFields=[
    ["item_category","الفئة"],["item_status","الحالة"],["group_name","المجموعة"],["brand","الماركة"]
   ];
   const groups=new Map();
   items.forEach(item=>{
    const values=groupingFields.map(([field])=>String(item[field]??"").trim()||"غير محدد");
    const key=JSON.stringify(values);
    if(!groups.has(key))groups.set(key,{values,items:[]});
    groups.get(key).items.push(item);
   });
   const groupPages=[...groups.values()];
   const content=groupPages.map(({values,items:groupItems},groupIndex)=>{
    const heading=(values.filter(value=>value!=="غير محدد").join(" - ")||"غير محدد")+" - "+number(groupItems.length)+" صف";
    const rows=groupItems.map((x,i)=>visibleColumns.map(([,getValue])=>getValue(x,i)));
    const table=pdfTable(headers,rows,true,{weights});
    return '<section class="pdf-group-page"><h2 class="pdf-items-group-heading">'+escapeHtml(heading)+'</h2>'+table+'</section>';
   }).join("");
   await exportPdfDocument({name:"Stock-Items-Report",title:"تقرير بيانات الأصناف",subtitle:false,content,landscape:true});
  }catch(error){showToast(error.message||"تعذر إنشاء تقرير PDF.","error");}
  finally{if(button){button.disabled=false;button.classList.remove("is-loading");}}
 }
async function exportItemPdf(item,features={inventory_enabled:false,pricing_enabled:false}){
 const button=$("item-pdf-btn");if(button){button.disabled=true;button.classList.add("is-loading");}
 try{
  const rows=PDF_FIELD_LABELS.filter(([key])=>features.inventory_enabled||!["inventory_count","inventory_deficit"].includes(key)).map(([key,label])=>{let value=item[key]??"—";if(key==="inventory_deficit")value=Number(item.quantity||0)+Number(item.negative_qty||0)-Number(item.inventory_count||0);if(key==="row_no"||["quantity","negative_qty","qty_in","qty_out","inventory_count","inventory_deficit"].includes(key))value=number(value);else if(["cost","total_cost","sale_price","total_sale_price","discount_price","total_discount_price"].includes(key))value=pdfMoney(value);return [label,value];});
  const content='<h2 class="pdf-section-title">بيانات الصنف</h2>'+pdfTable(["البيان","القيمة"],rows);
  await exportPdfDocument({name:"Stock-Item-"+String(item.item_no||item.id),title:"بطاقة بيانات صنف",subtitle:item.item_name||"بيانات الصنف",content});
 }catch(error){showToast(error.message||"تعذر إنشاء تقرير PDF.","error");}
 finally{if(button){button.disabled=false;button.classList.remove("is-loading");}}
}

function reportRows(items){
 const labels=["الاسم","الأصناف","الكمية","الجرد","الداخل","الخارج","السالب","التكلفة","البيع","التخفيض"];
 if(!items.length)return '<tr><td colspan="'+labels.length+'">لا توجد بيانات.</td></tr>';
 return items.map(x=>{
  const values=[escapeHtml(x.name),number(x.items),number(x.quantity),number(x.inventory_count),number(x.qty_in),number(x.qty_out),number(x.negative_qty),pdfMoney(x.total_cost),pdfMoney(x.total_sale_price),pdfMoney(x.total_discount_price)];
  return '<tr>'+values.map((value,index)=>'<td data-label="'+labels[index]+'">'+value+'</td>').join("")+'</tr>';
 }).join("");
}
function escapeHtml(value){
  return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function renderCard(item){
  const cells=[
   '<div class="result-data-cell"><span>الكمية</span><strong>'+number(item.quantity)+'</strong></div>',
   ...(activeFeatureSettings.inventory_enabled?[
    '<div class="result-data-cell"><span>الجرد</span><strong>'+number(item.inventory_count)+'</strong></div>'
   ]:[]),
   '<div class="result-data-cell"><span>البيع</span><strong>'+money(item.sale_price)+'</strong></div>',
   ...(activeFeatureSettings.pricing_enabled?['<div class="result-data-cell result-discount"><span>التخفيض</span><strong>'+money(item.discount_price)+'</strong></div>']:[])
  ];
  return '<article class="result-card" data-id="'+item.id+'" tabindex="0" role="link">'+
    '<div class="result-top-row">'+
      '<div class="result-data-cell"><span>الباركود:</span><strong>'+escapeHtml(item.barcode||"—")+'</strong></div>'+
      '<div class="result-data-cell"><span>رقم الصنف:</span><strong>'+escapeHtml(item.item_no??"—")+'</strong></div>'+
    '</div>'+
    '<div class="result-name-row">'+escapeHtml(item.item_name||"صنف بدون اسم")+'</div>'+
    '<div class="result-bottom-row cols-'+cells.length+'">'+cells.join("")+'</div></article>';
}
const ANALYSIS_DIMENSIONS={item_category:"الفئة",group_name:"المجموعة",brand:"الماركة",item_status:"الحالة"};
const DIMENSION_ORDER=["item_category","group_name","brand","item_status"];
const ANALYSIS_PREFS_KEY="stock_analysis_preferences";
function readAnalysisPreferences(){
 try{
  const saved=JSON.parse(sessionStorage.getItem(ANALYSIS_PREFS_KEY)||"null");
  if(!saved||typeof saved!=="object")return {dimensions:["item_category"],filters:[]};
  const dimensions=Array.isArray(saved.dimensions)?DIMENSION_ORDER.filter(key=>saved.dimensions.includes(key)):["item_category"];
  const filters=Array.isArray(saved.filters)?saved.filters.filter(f=>f&&DIMENSION_ORDER.includes(f.dimension)&&typeof f.value==="string"&&f.value.trim()).slice(0,4).map(f=>({dimension:f.dimension,value:f.value.trim()})):[];
  return {dimensions:dimensions.length?dimensions:["item_category"],filters};
 }catch(_){return {dimensions:["item_category"],filters:[]};}
}
function persistAnalysisPreferences(){
 try{sessionStorage.setItem(ANALYSIS_PREFS_KEY,JSON.stringify({dimensions:selectedDimensions,filters:selectedFilters}));}catch(_){}
}
function clearAnalysisPreferences(){
 try{sessionStorage.removeItem(ANALYSIS_PREFS_KEY);}catch(_){}
}
const initialAnalysisPreferences=readAnalysisPreferences();
let selectedDimensions=initialAnalysisPreferences.dimensions,selectedFilters=initialAnalysisPreferences.filters;
function metricTiles(m){
 const values=[["عدد الأصناف",number(m.items)],["إجمالي الكمية",number(m.quantity)],...(activeFeatureSettings.inventory_enabled?[["إجمالي الجرد",number(m.inventory_count)]]:[]),["الكميات الداخلة",number(m.qty_in)],["الكميات الخارجة",number(m.qty_out)],["الكمية السالبة",number(m.negative_qty)],["إجمالي التكلفة",money(m.total_cost)],["قيمة البيع",money(m.total_sale_price)],["قيمة التخفيض",money(m.total_discount_price)]];
 return '<div class="analysis-metrics">'+values.map(v=>'<div><span>'+v[0]+'</span><strong>'+v[1]+'</strong></div>').join("")+'</div>';
}
function renderAnalysisNode(node){
 const linkFilters=[...selectedFilters];
 (node.filters||[]).forEach(f=>{if(!linkFilters.some(x=>x.dimension===f.dimension))linkFilters.push(f);});
 const href="items.html?filters="+encodeURIComponent(JSON.stringify(linkFilters))+"&title="+encodeURIComponent(node.name);
 const title='<a class="analysis-node-title analysis-items-link" href="'+href+'"><strong>'+escapeHtml(node.name)+'</strong><span>'+number(node.items)+' صنف</span></a>';
 return '<article class="analysis-leaf analysis-combination">'+title+metricTiles(node)+'</article>';
}
async function loadAnalysis(){
 const tree=$("analysis-tree"),summary=$("analysis-summary");tree.innerHTML='<div class="loading-card">جارٍ حساب الإجماليات...</div>';
 try{
  const dimensions=selectedDimensions.concat(selectedFilters.map(f=>f.dimension).filter(k=>!selectedDimensions.includes(k)));
  const result=await api("analysis",{dimensions,filters:selectedFilters});summary.innerHTML="";
  tree.innerHTML=result.nodes.length?result.nodes.map(renderAnalysisNode).join(""):'<div class="empty-state">لا توجد بيانات مطابقة.</div>';
 }catch(error){summary.textContent="";tree.innerHTML='<div class="loading-card">'+escapeHtml(error.message)+'</div>';}
}
function openModal(id){$(id).classList.remove("hidden");}
function closeModal(id){$(id).classList.add("hidden");}
function renderSortChecks(){
 $("sort-options").innerHTML=DIMENSION_ORDER.map(key=>'<label class="sort-option"><input type="checkbox" value="'+key+'" '+(selectedDimensions.includes(key)?"checked":"")+'><span>'+ANALYSIS_DIMENSIONS[key]+'</span></label>').join("");
}
function renderFilterFields(){
 DIMENSION_ORDER.forEach(dimension=>{
  const field=$("filter-input-"+dimension),chosen=selectedFilters.find(f=>f.dimension===dimension);
  if(field)field.value=chosen?chosen.value:"";
  const host=$("filter-suggestions-"+dimension);if(host){host.innerHTML="";host.classList.remove("is-open");host.parentElement?.classList.remove("has-suggestions");}
 });
}
let filterSuggestTimer;
async function loadFilterSuggestions(dimension,query){
 const host=$("filter-suggestions-"+dimension);if(!host)return;host.innerHTML="";host.classList.remove("is-open");host.parentElement?.classList.remove("has-suggestions");
 if(!query)return;
 try{
  const filters=selectedFilters.filter(f=>f.dimension!==dimension);
  const result=await api("filter_options",{query,filters});
  const options=result.options.filter(option=>option.dimension===dimension);
  host.innerHTML=options.length?options.map(option=>'<button type="button" class="filter-suggestion" data-dimension="'+dimension+'" data-value="'+escapeHtml(option.value)+'"><strong>'+escapeHtml(option.value)+'</strong></button>').join(""):'<div class="filter-no-options">لا توجد نتائج مطابقة</div>';
  if(options.length){host.classList.add("is-open");host.parentElement?.classList.add("has-suggestions");}
 }catch(_){host.innerHTML="";host.classList.remove("is-open");host.parentElement?.classList.remove("has-suggestions");}
}
function setupAnalysisControls(){
 renderSortChecks();
 $("sort-by-btn").addEventListener("click",()=>{renderSortChecks();openModal("sort-modal");});
 $("sort-options").addEventListener("change",e=>{
  if(e.target.type!=="checkbox")return;const key=e.target.value;if(!ANALYSIS_DIMENSIONS[key])return;
  if(e.target.checked){if(!selectedDimensions.includes(key))selectedDimensions.push(key);}else selectedDimensions=selectedDimensions.filter(x=>x!==key);
  selectedDimensions=DIMENSION_ORDER.filter(k=>selectedDimensions.includes(k));
  persistAnalysisPreferences();
 });
 $("sort-done").addEventListener("click",()=>{if(!selectedDimensions.length){selectedDimensions=["item_category"];renderSortChecks();}persistAnalysisPreferences();closeModal("sort-modal");loadAnalysis();});
 $("filter-by-btn").addEventListener("click",()=>{renderFilterFields();openModal("filter-modal");});
 DIMENSION_ORDER.forEach(dimension=>{
  const field=$("filter-input-"+dimension),host=$("filter-suggestions-"+dimension);
  field.addEventListener("input",()=>{
   selectedFilters=selectedFilters.filter(f=>f.dimension!==dimension);
   persistAnalysisPreferences();
   host.innerHTML="";host.classList.remove("is-open");host.parentElement?.classList.remove("has-suggestions");
   clearTimeout(filterSuggestTimer);
   filterSuggestTimer=setTimeout(()=>loadFilterSuggestions(dimension,field.value.trim()),180);
  });
  host.addEventListener("click",e=>{
   const option=e.target.closest(".filter-suggestion");if(!option)return;
   const value=option.dataset.value;
   selectedFilters=selectedFilters.filter(f=>f.dimension!==dimension);
   selectedFilters.push({dimension,value});
   persistAnalysisPreferences();
   field.value=value;host.innerHTML="";host.classList.remove("is-open");host.parentElement?.classList.remove("has-suggestions");
  });
 });
 $("filter-done").addEventListener("click",()=>{persistAnalysisPreferences();closeModal("filter-modal");loadAnalysis();});

 document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeModal("sort-modal");closeModal("filter-modal");}});
}
async function initDashboard(){
 if(!await ensurePageSession())return;
 setupLogout();setupAnalysisControls();
  await loadFeatureSettings();
  $("dashboard-pdf-btn")?.addEventListener("click",exportDashboardPdf);
 const input=$("search-input"),grid=$("results-grid"),status=$("search-status"),count=$("result-count");let timer;
 async function search(){
  const q=input.value.trim();if(!q){grid.innerHTML="";status.textContent="";count.textContent="";return;}
  status.textContent="";count.textContent="";grid.innerHTML="";
  try{const result=await api("search",{query:q});grid.innerHTML=result.items.length?result.items.map(renderCard).join(""):'<div class="empty-state">لا توجد أصناف مطابقة لعبارة البحث.</div>';count.textContent=number(result.items.length)+" نتيجة";
   grid.querySelectorAll(".result-card").forEach(card=>{const open=()=>location.href="item.html?id="+encodeURIComponent(card.dataset.id);card.addEventListener("click",open);card.addEventListener("keydown",e=>{if(e.key==="Enter")open();});});
  }catch(e){status.textContent=e.message;}
 }
 setupSharedSearchControls(input,$("numeric-input-btn"),search);
 initScanner(input,"camera-btn");
 const settingsButton=$("settings-link");if(settingsButton)settingsButton.classList.toggle("hidden",sessionStorage.getItem("stock_is_admin")!=="1");
 loadAnalysis();
 try{const result=await api("summary"),s=result.summary.overall;
  $("stats-grid").innerHTML=[
   statCard("عدد الأصناف",number(s.items),"عدد السجلات في الجرد","inventory"),
   statCard("إجمالي الكمية",number(s.quantity),"إجمالي الوحدات المتوفرة","boxes"),
   ...(activeFeatureSettings.inventory_enabled?(()=>{const variance=Number(s.inventory_count||0)-Number(s.quantity||0)-Number(s.negative_qty||0);const deficit=variance<0;const surplus=variance>0;return [statCard("إجمالي الجرد",number(s.inventory_count),"مجموع كميات الجرد المسجلة","inventory"),statCard(deficit||!surplus?"عجز الجرد":"زيادة الجرد",number(variance),"فرق الجرد = الجرد − الكمية − الكمية السالبة","negative",deficit?"stat-value-inventory-deficit":surplus?"stat-value-inventory-surplus":"")];})():[]),
   statCard("إجمالي التكلفة",pdfMoney(s.total_cost),"قيمة المخزون بالتكلفة","cost"),
   statCard("إجمالي قيمة البيع",pdfMoney(s.total_sale_price),"قيمة المخزون بسعر البيع","sales"),
   statCard("إجمالي قيمة التخفيض",pdfMoney(s.total_discount_price),"قيمة المخزون بسعر التخفيض","discount"),
   statCard("إجمالي الكميات الداخلة",number(s.qty_in),"مجموع حركة الإدخال","in"),
   statCard("إجمالي الكميات الخارجة",number(s.qty_out),"مجموع حركة الإخراج","out"),
   statCard("إجمالي الكمية السالبة",number(s.negative_qty),"الكمية المسجلة بالسالب","negative")
  ].join("");
  const inventoryStat=[...$("stats-grid").querySelectorAll(".stat-card")].find(card=>card.querySelector(".stat-top span")?.textContent.trim()==="إجمالي الجرد");
  if(inventoryStat){
   inventoryStat.classList.add("stat-card-clickable");
   inventoryStat.setAttribute("role","link");
   inventoryStat.setAttribute("tabindex","0");
   inventoryStat.setAttribute("aria-label","عرض الأصناف التي تم جردها");
   const openInventoried=()=>location.href="inventoried-items.html";
   inventoryStat.addEventListener("click",openInventoried);
   inventoryStat.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();openInventoried();}});
  }
 }catch(e){$("stats-grid").innerHTML='<div class="loading-card">'+escapeHtml(e.message)+'</div>';}
}
function showToast(message,type="success"){
  let toast=$("stock-toast");
  if(!toast){
    toast=document.createElement("div");toast.id="stock-toast";toast.className="stock-toast";
    toast.setAttribute("role","status");toast.setAttribute("aria-live","polite");
    const icon=document.createElement("span");icon.className="stock-toast-icon";icon.setAttribute("aria-hidden","true");
    const text=document.createElement("span");text.className="stock-toast-text";
    const progress=document.createElement("span");progress.className="stock-toast-progress";progress.setAttribute("aria-hidden","true");
    toast.append(icon,text,progress);document.body.appendChild(toast);
    const pause=reason=>{
      const state=toast._toastState;if(!state||state.reasons.has(reason))return;
      if(!state.reasons.size&&state.timer!==null){
        clearTimeout(state.timer);state.timer=null;
        state.remaining=Math.max(0,state.remaining-(Date.now()-state.startedAt));
        const width=parseFloat(getComputedStyle(state.progress).width)||0;
        const total=state.progress.parentElement.getBoundingClientRect().width||1;
        state.progress.style.transition="none";
        state.progress.style.width=Math.max(0,Math.min(100,width/total*100))+"%";
      }
      state.reasons.add(reason);
    };
    const resume=reason=>{
      const state=toast._toastState;if(!state)return;state.reasons.delete(reason);
      if(!state.reasons.size&&state.timer===null&&toast.classList.contains("visible")){
        if(state.remaining<=0){toast.classList.remove("visible");return;}
        state.startedAt=Date.now();
        state.progress.style.transition="width "+state.remaining+"ms linear";
        requestAnimationFrame(()=>{state.progress.style.width="0%";});
        state.timer=setTimeout(()=>{toast.classList.remove("visible");state.timer=null;},state.remaining);
      }
    };
    toast._toastPause=pause;toast._toastResume=resume;
    toast.addEventListener("pointerenter",event=>{if(event.pointerType!=="touch")pause("hover");});
    toast.addEventListener("pointerleave",event=>{if(event.pointerType!=="touch")resume("hover");});
    toast.addEventListener("focusin",()=>pause("focus"));toast.addEventListener("focusout",()=>resume("focus"));
    let startX=0,startY=0,activePointer=null,moved=false;
    toast.addEventListener("pointerdown",event=>{
      if(!event.isPrimary||(event.pointerType==="mouse"&&event.button!==0))return;
      activePointer=event.pointerId;startX=event.clientX;startY=event.clientY;moved=false;
      pause("press");
      try{toast.setPointerCapture(event.pointerId);}catch(_){}
    });
    toast.addEventListener("pointermove",event=>{
      if(event.pointerId!==activePointer)return;
      const dx=event.clientX-startX,dy=event.clientY-startY;
      if(Math.abs(dx)<=Math.abs(dy)||Math.abs(dx)<8)return;
      moved=true;toast.style.transition="none";
      toast.style.transform="translateX("+dx+"px)";
      toast.style.opacity=String(Math.max(.35,1-Math.abs(dx)/(toast.offsetWidth||1)));
    });
    const finishSwipe=(event,cancelled=false)=>{
      if(event.pointerId!==activePointer)return;
      const dx=event.clientX-startX,threshold=Math.max(72,toast.offsetWidth*.22);
      activePointer=null;
      if(!cancelled&&moved&&Math.abs(dx)>=threshold){
        const state=toast._toastState;if(state?.timer!==null){clearTimeout(state.timer);state.timer=null;}
        toast.style.transition="transform 180ms ease,opacity 180ms ease";
        toast.style.transform="translateX("+(dx>0?"110%":"-110%")+")";toast.style.opacity="0";
        setTimeout(()=>toast.classList.remove("visible"),180);return;
      }
      if(moved){toast.style.transition="transform 180ms ease,opacity 180ms ease";toast.style.transform="";toast.style.opacity="";}
      resume("press");
    };
    toast.addEventListener("pointerup",event=>finishSwipe(event));
    toast.addEventListener("pointercancel",event=>finishSwipe(event,true));
  }
  const state=toast._toastState||{timer:null,remaining:5000,startedAt:0,reasons:new Set(),progress:toast.querySelector(".stock-toast-progress")};
  if(state.timer!==null)clearTimeout(state.timer);
  state.timer=null;state.remaining=5000;state.startedAt=0;state.progress=toast.querySelector(".stock-toast-progress");toast._toastState=state;
  state.progress.style.transition="none";state.progress.style.width="100%";
  const types={success:{icon:"✓"},warning:{icon:"!"},error:{icon:"×"},info:{icon:"i"}};
  const selected=types[type]?type:"success";
  toast.dataset.type=selected;toast.querySelector(".stock-toast-icon").textContent=types[selected].icon;
  toast.querySelector(".stock-toast-text").textContent=String(message??"");
  toast.classList.add("visible");
  if(!state.reasons.size){
    state.startedAt=Date.now();state.progress.style.transition="width 5000ms linear";
    requestAnimationFrame(()=>{state.progress.style.width="0%";});
    state.timer=setTimeout(()=>{toast.classList.remove("visible");state.timer=null;},state.remaining);
  }
}
function setupSharedSearchControls(input,numericButton,onSearch,delay=250){
  let timer=null;
  input?.addEventListener("input",()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>onSearch(),delay);
  });
  if(!input||!numericButton)return;
  const renderMode=(numeric)=>{
    numericButton.innerHTML=numeric
      ? '<span class="is-highlighted-letter">a</span><span>b</span><span>c</span><span>d</span>'
      : '<span>1</span><span>2</span><span>3</span><span class="is-highlighted">4</span>';
    numericButton.inputMode=numeric?"numeric":"search";
    numericButton.setAttribute("aria-pressed",String(numeric));
    numericButton.classList.toggle("is-active",numeric);
    numericButton.title=numeric?"العودة إلى لوحة الحروف":"إظهار لوحة الأرقام";
    numericButton.setAttribute("aria-label",numeric?"إظهار لوحة الحروف":"إظهار لوحة الأرقام");
  };
  input.inputMode="search";
  renderMode(false);
  numericButton.addEventListener("click",()=>{
    const useNumeric=input.inputMode!=="numeric";
    renderMode(useNumeric);
    input.blur();
    input.inputMode=useNumeric?"numeric":"search";
    setTimeout(()=>input.focus(),80);
  });
}
function initScanner(input,cameraButtonId="camera-btn"){
  let nativeScannerActive=false;
  let nativeScanListener=null;
  let nativeErrorListener=null;
  const isAndroidNative=Capacitor.isNativePlatform()&&Capacitor.getPlatform()==="android";
  if(isAndroidNative){
    StockBarcodeScanner.addListener("barcodeScanned",event=>{
      nativeScannerActive=false;
      if(!event?.value)return;
      input.value=event.value;
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }).then(listener=>{nativeScanListener=listener;}).catch(()=>{});
    StockBarcodeScanner.addListener("scannerError",event=>{
      nativeScannerActive=false;
      showToast(event?.message||"تعذر تشغيل ماسح الباركود.","error");
    }).then(listener=>{nativeErrorListener=listener;}).catch(()=>{});
  }

  const modal=$("scanner-modal"),video=$("scanner-video");
  let stream=null,active=false,reader=null,readerControls=null;
  const stopWebScanner=()=>{
    active=false;
    try{readerControls?.stop();}catch(_){}
    readerControls=null;
    try{reader?.reset();}catch(_){}
    reader=null;
    if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}
    if(video)video.srcObject=null;
    modal?.classList.add("hidden");
  };
  $(cameraButtonId)?.addEventListener("click",async()=>{
    if(isAndroidNative){
      if(nativeScannerActive)return;
      nativeScannerActive=true;
      try{
        await StockBarcodeScanner.startScanner();
      }catch(error){
        nativeScannerActive=false;
        console.error("Native barcode scanner failed:",error);
        showToast(error?.message||"تعذر تشغيل ماسح الباركود.","error");
      }
      return;
    }
    modal.classList.remove("hidden");
    try{
      if("BarcodeDetector" in window){
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}},audio:false});
        const track=stream.getVideoTracks()[0];
        try{await track.applyConstraints({advanced:[{focusMode:"continuous"}]});}catch(_){}
        video.srcObject=stream;
        await video.play();
        active=true;
        const detector=new BarcodeDetector({formats:["ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf"]});
        const scan=async()=>{
          if(!active)return;
          try{
            const codes=await detector.detect(video);
            const code=codes.find(item=>{
              const box=item.boundingBox;
              return box&&box.x+box.width/2>=video.videoWidth*.1&&box.x+box.width/2<=video.videoWidth*.9
                &&box.y+box.height/2>=video.videoHeight*.34&&box.y+box.height/2<=video.videoHeight*.66;
            });
            if(code){
              input.value=code.rawValue;
              input.dispatchEvent(new Event("input",{bubbles:true}));
              stopWebScanner();
              return;
            }
          }catch(_){}
          if(active)setTimeout(scan,90);
        };
        scan();
      }else{
        const {BrowserMultiFormatReader}=await import("@zxing/browser");
        reader=new BrowserMultiFormatReader();
        active=true;
        readerControls=await reader.decodeFromVideoDevice(undefined,video,(result)=>{
          if(!active||!result)return;
          input.value=result.getText();
          input.dispatchEvent(new Event("input",{bubbles:true}));
          stopWebScanner();
        });
      }
    }catch(error){
      console.error("Barcode scanner failed:",error);
      stopWebScanner();
      showToast(error?.name==="NotAllowedError"||error?.name==="PermissionDeniedError"
        ?"إذن الكاميرا غير متاح. تحقّق من صلاحية الكاميرا للتطبيق."
        :"تعذّر تشغيل الكاميرا. حاول مرة أخرى.",
        error?.name==="NotAllowedError"||error?.name==="PermissionDeniedError"?"warning":"error");
    }
  });
  $("close-scanner")?.addEventListener("click",stopWebScanner);

  window.addEventListener("pagehide",()=>{
    stopWebScanner();
    nativeScanListener?.remove();
    nativeErrorListener?.remove();
  });
}
function detailCell(label,value,ltr=false){
  if(value===null||value===undefined||value==="")return "";
  return `<div class="detail-cell"><span>${label}</span><strong class="${ltr?"ltr":""}">${escapeHtml(value)}</strong></div>`;
}
async function ensurePageSession(){
 try{
  await initLocalStock();const id=token();if(!id){requireSession();return false;}
  const state=await localStockApi("session_status",{sessionId:id});
  if(!state.valid){sessionStorage.removeItem("stock_session");sessionStorage.removeItem("stock_is_admin");requireSession();return false;}
  sessionStorage.setItem("stock_is_admin",state.is_admin?"1":"0");startSessionGuard();return true;
 }catch(e){console.warn("SQLite session check failed:",e);requireSession();return false;}
}
async function exportInventoriedItemsPdf(items,summary){
 const button=$("inventoried-pdf-btn");if(button){button.disabled=true;button.classList.add("is-loading");}
 try{
  if(!items.length)throw new Error("لا توجد أصناف تم جردها لتصديرها.");
  const remaining=Number(summary.remaining||0);
  const remainingClass=remaining<0?"pdf-variance-deficit":remaining>0?"pdf-variance-surplus":"pdf-variance-balanced";
  const cards='<div class="pdf-summary-grid pdf-inventory-summary">'+
   '<div class="pdf-summary-card"><span>إجمالي الكمية</span><strong>'+number(summary.quantity)+'</strong></div>'+
   '<div class="pdf-summary-card"><span>إجمالي المجرود</span><strong>'+number(summary.inventory_count)+'</strong></div>'+
   '<div class="pdf-summary-card '+remainingClass+'"><span>إجمالي المتبقي</span><strong>'+(remaining>0?"+":"")+number(remaining)+'</strong></div></div>';
  const rows=items.map(item=>{
   const variance=Number(item.inventory_count||0)-Number(item.quantity||0)-Number(item.negative_qty||0);
   const cls=variance<0?"pdf-variance-deficit":variance>0?"pdf-variance-surplus":"pdf-variance-balanced";
   return '<tr><td>'+escapeHtml(item.barcode||"—")+'</td><td>'+escapeHtml(item.item_no||"—")+'</td><td>'+escapeHtml(item.item_name||"—")+'</td><td>'+escapeHtml(item.unit||"—")+'</td><td>'+number(item.quantity)+'</td><td>'+number(item.inventory_count)+'</td><td class="'+cls+'">'+(variance>0?"+":"")+number(variance)+'</td></tr>';
  }).join("");
  const table='<table class="pdf-table pdf-inventoried-table"><thead><tr><th>الباركود</th><th>رقم الصنف</th><th>اسم الصنف</th><th>الوحدة</th><th>الكمية</th><th>الجرد</th><th>المتبقي</th></tr></thead><tbody>'+rows+'</tbody></table>';
  await exportPdfDocument({name:"Stock-Inventoried-Items",title:"الأصناف التي تم جردها",subtitle:"تقرير الأصناف ونتائج الجرد",content:cards+table,landscape:false});
 }catch(error){showToast(pdfExportErrorMessage(error),"error");}
 finally{if(button){button.disabled=false;button.classList.remove("is-loading");}}
}
async function exportInventoryDetailsPdf(item,entries){
 const button=$("inventory-history-pdf-btn");if(button){button.disabled=true;button.classList.add("is-loading");}
 try{
  if(!Array.isArray(entries)||!entries.length)throw new Error("لا توجد حركات جرد لتصديرها.");
  const bookQty=Number(item.quantity||0)+Number(item.negative_qty||0);
  let cumulative=0;
  const rows=entries.map(entry=>{
   cumulative+=Number(entry.inventory||0);
   const remaining=cumulative-bookQty;
   const cls=remaining<0?"pdf-variance-deficit":remaining>0?"pdf-variance-surplus":"pdf-variance-balanced";
   return {entry,remaining,cls};
  }).reverse().map(({entry,remaining,cls})=>'<tr><td>'+number(item.quantity)+'</td><td>'+number(entry.inventory)+'</td><td class="'+cls+'">'+(remaining>0?"+":"")+number(remaining)+'</td><td>'+escapeHtml(entry.time||"—")+'</td><td>'+escapeHtml(entry.date||"—")+'</td></tr>').join("");
  const identity='<div class="pdf-summary-grid pdf-item-identity">'+
   '<div class="pdf-summary-card"><span>اسم الصنف</span><strong>'+escapeHtml(item.item_name||"—")+'</strong></div>'+
   '<div class="pdf-summary-card"><span>رقم الصنف</span><strong>'+escapeHtml(item.item_no||"—")+'</strong></div>'+
   '<div class="pdf-summary-card"><span>الباركود</span><strong>'+escapeHtml(item.barcode||"—")+'</strong></div>'+
   '<div class="pdf-summary-card"><span>الكمية</span><strong>'+number(item.quantity)+'</strong></div></div>';
  const table='<table class="pdf-table pdf-inventory-history-table"><thead><tr><th>الكمية</th><th>الجرد</th><th>المتبقي</th><th>الوقت</th><th>التاريخ</th></tr></thead><tbody>'+rows+'</tbody></table>';
  await exportPdfDocument({name:"Stock-Inventory-Details-"+String(item.item_no||item.id),title:"تفاصيل الجرد",subtitle:"سجل جرد الصنف",content:identity+table,landscape:false});
 }catch(error){showToast(pdfExportErrorMessage(error),"error");}
 finally{if(button){button.disabled=false;button.classList.remove("is-loading");}}
}
async function initInventoriedItems(){
 setupLogout();
 if(!await ensurePageSession())return;
 await loadFeatureSettings();
 const host=$("inventoried-items-content");
 let pdfItems=[],pdfSummary={quantity:0,inventory_count:0,remaining:0};
 $("inventoried-pdf-btn")?.addEventListener("click",()=>exportInventoriedItemsPdf(pdfItems,pdfSummary));
 try{
  const result=await api("inventoried_items");
  const items=result.items||[],summary=result.summary||{quantity:0,inventory_count:0,remaining:0};
  pdfItems=items;pdfSummary=summary;
  const remaining=Number(summary.remaining||0);
  const remainingClass=remaining<0?"inventory-total-deficit":remaining>0?"inventory-total-surplus":"inventory-total-balanced";
  $("inventoried-summary").innerHTML=
   '<article class="inventoried-stat"><span>إجمالي الكمية</span><strong>'+number(summary.quantity)+'</strong></article>'+
   '<article class="inventoried-stat"><span>إجمالي المجرود</span><strong>'+number(summary.inventory_count)+'</strong></article>'+
   '<article class="inventoried-stat '+remainingClass+'"><span>إجمالي المتبقي</span><strong>'+number(remaining)+'</strong></article>';
  if(!items.length){host.innerHTML='<div class="empty-state">لا توجد أصناف تم جردها حتى الآن.</div>';return;}
  const rowsHtml=items.map(item=>{
   const variance=Number(item.inventory_count||0)-Number(item.quantity||0)-Number(item.negative_qty||0);
   const cls=variance<0?"inventory-row-deficit":variance>0?"inventory-row-surplus":"inventory-row-balanced";
   return '<tr class="inventoried-item-row" data-id="'+item.id+'" tabindex="0" role="link">'+
    '<td>'+escapeHtml(item.barcode||"—")+'</td>'+
    '<td>'+escapeHtml(item.item_no||"—")+'</td>'+
    '<td class="inventoried-item-name">'+escapeHtml(item.item_name||"—")+'</td>'+
    '<td>'+escapeHtml(item.unit||"—")+'</td>'+
    '<td>'+number(item.quantity)+'</td>'+
    '<td>'+number(item.inventory_count)+'</td>'+
    '<td class="'+cls+'">'+(variance>0?"+":"")+number(variance)+'</td></tr>';
  }).join("");
  host.innerHTML='<div class="inventoried-table-scroll"><table class="inventoried-items-table"><thead><tr><th>الباركود</th><th>رقم الصنف</th><th>اسم الصنف</th><th>الوحدة</th><th>الكمية</th><th>الجرد</th><th>المتبقي</th></tr></thead><tbody>'+rowsHtml+'</tbody></table></div>';
  host.querySelectorAll(".inventoried-item-row").forEach(row=>{
   const open=()=>location.href="inventory-details.html?id="+encodeURIComponent(row.dataset.id);
   row.addEventListener("click",open);
   row.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();open();}});
  });
 }catch(error){host.innerHTML='<div class="loading-card">'+escapeHtml(error.message||"تعذر تحميل الأصناف المجردة.")+'</div>';}
}

async function initInventoryDetails(){
 setupLogout();
 if(!await ensurePageSession())return;
 await loadFeatureSettings();
 const params=new URLSearchParams(location.search),id=params.get("id");
 const host=$("inventory-history-content");
 if(!id){host.innerHTML='<div class="empty-state">لم يتم تحديد الصنف المطلوب.</div>';return;}
 let activeItem=null,activeEntries=[];
 const pdfButton=$("inventory-history-pdf-btn");
 pdfButton?.addEventListener("click",()=>exportInventoryDetailsPdf(activeItem,activeEntries));
 const back=$("inventory-history-back");if(back)back.href="item.html?id="+encodeURIComponent(id);
 const closeEntryMenu=()=>{
  document.querySelector(".inventory-entry-menu")?.remove();
 };
 const showEntryMenu=(row,x,y,entryId)=>{
  closeEntryMenu();
  const menu=document.createElement("div");menu.className="inventory-entry-menu";menu.setAttribute("role","menu");
  const remove=document.createElement("button");remove.type="button";remove.disabled=true;remove.className="inventory-entry-delete";remove.textContent="حذف";remove.setAttribute("role","menuitem");
  remove.addEventListener("click",async()=>{
   closeEntryMenu();
   const confirmed=await showStockChoice("تنبيه: سيتم حذف حركة الجرد المحددة نهائيًا. البيانات المحذوفة لا يمكن استعادتها. هل تريد المتابعة؟","حذف","إلغاء","danger");
   if(!confirmed)return;
   remove.disabled=true;
   try{
    await api("delete_inventory_entry",{id,entryId});
    const refreshed=await api("inventory_history",{id});
    activeItem=refreshed.item;activeEntries=refreshed.entries||[];
    renderHistory();
    showToast("تم حذف حركة الجرد وإعادة احتساب الإجمالي.","success");
   }catch(error){showToast(error.message||"تعذر حذف حركة الجرد.","error");}
  });
  menu.append(remove);document.body.append(menu);
  const left=Math.max(8,Math.min(x+14,window.innerWidth-menu.offsetWidth-8));
  const top=Math.max(8,Math.min(y+14,window.innerHeight-menu.offsetHeight-8));
  menu.style.left=left+"px";menu.style.top=top+"px";
  setTimeout(()=>{if(remove.isConnected)remove.disabled=false;},350);
  menu.addEventListener("pointerdown",event=>event.stopPropagation());
  menu.addEventListener("click",event=>event.stopPropagation());
 };
 const renderHistory=()=>{
  const bookQty=Number(activeItem.quantity||0)+Number(activeItem.negative_qty||0);
  let cumulative=0;
  const rowsHtml=activeEntries.map(entry=>{
   cumulative+=Number(entry.inventory||0);
   const remaining=cumulative-bookQty;
   const remainingClass=remaining<0?"inventory-remaining-deficit":remaining>0?"inventory-remaining-surplus":"inventory-remaining-balanced";
   return '<tr data-entry-id="'+Number(entry.entry_id)+'" tabindex="0"><td>'+number(activeItem.quantity)+'</td><td>'+number(entry.inventory)+'</td><td class="'+remainingClass+'">'+number(remaining)+'</td><td>'+escapeHtml(entry.time||"—")+'</td><td>'+escapeHtml(entry.date||"—")+'</td></tr>';
  }).reverse().join("");
  host.innerHTML=`
   <section class="inventory-history-card results-grid" aria-label="بطاقة الصنف">
    ${renderCard(activeItem)}
   </section>
   <section class="inventory-history-table-area" aria-label="سجل حركات الجرد">
    <div class="inventory-history-scroll">
     <table class="inventory-history-table">
      <thead><tr><th>الكمية</th><th>الجرد</th><th>المتبقي</th><th>الوقت</th><th>التاريخ</th></tr></thead>
      <tbody>${rowsHtml||'<tr><td colspan="5" class="inventory-history-empty">لا توجد حركات جرد مسجلة.</td></tr>'}</tbody>
     </table>
    </div>
   </section>`;
  host.querySelectorAll(".inventory-history-table tbody tr[data-entry-id]").forEach(row=>{
   let timer=null,startX=0,startY=0,longPressed=false;
   const cancel=()=>{if(timer!==null)clearTimeout(timer);timer=null;};
   row.addEventListener("pointerdown",event=>{
    if(event.pointerType==="mouse"&&event.button!==0)return;
    cancel();longPressed=false;startX=event.clientX;startY=event.clientY;
    const entryId=Number(row.dataset.entryId);
    timer=setTimeout(()=>{longPressed=true;row.classList.add("is-long-pressed");showEntryMenu(row,startX,startY,entryId);},550);
   });
   row.addEventListener("pointermove",event=>{
    if(Math.abs(event.clientX-startX)>12||Math.abs(event.clientY-startY)>12)cancel();
   });
   ["pointerup","pointercancel","pointerleave"].forEach(name=>row.addEventListener(name,cancel));
   row.addEventListener("contextmenu",event=>event.preventDefault());
   row.addEventListener("click",event=>{if(longPressed){event.preventDefault();event.stopPropagation();longPressed=false;row.classList.remove("is-long-pressed");}});
  });
 };
 try{
  const result=await api("inventory_history",{id});
  activeItem=result.item;activeEntries=result.entries||[];
  renderHistory();
  document.addEventListener("pointerdown",event=>{if(!event.target.closest(".inventory-entry-menu"))closeEntryMenu();});
  document.addEventListener("keydown",event=>{if(event.key==="Escape")closeEntryMenu();});
 }catch(error){host.innerHTML='<div class="loading-card">'+escapeHtml(error.message||"تعذر تحميل تفاصيل الجرد.")+'</div>';}
}

async function initItems(){
  // Keep the list's scroll position under our control when opening item details.
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  setupLogout();
  if(!await ensurePageSession())return;
  await loadFeatureSettings();
  const host=$("filtered-items-grid"),heading=$("filtered-items-title"),count=$("filtered-items-count");
  const searchInput=$("items-search-input"),searchStatus=$("items-search-status");
  let filteredItemsForPdf=[],baseItems=[],searchRequest=0;
  let filters=[];
  try{
    filters=JSON.parse(new URLSearchParams(location.search).get("filters")||"[]");
    if(!Array.isArray(filters)||!filters.length||filters.length>4)throw new Error();
    const allowed=Object.keys(ANALYSIS_DIMENSIONS);
    if(filters.some(f=>!f||!allowed.includes(f.dimension)||typeof f.value!=="string"||!f.value.trim()))throw new Error();
  }catch(_){
    heading.textContent="تحديد غير صالح";
    host.innerHTML='<div class="empty-state">تعذّر تحديد مجموعة الأصناف المطلوبة.</div>';
    searchInput?.setAttribute("disabled","disabled");
    $("items-numeric-input-btn")?.setAttribute("disabled","disabled");
    $("items-camera-btn")?.setAttribute("disabled","disabled");
    return;
  }
  $("items-pdf-btn")?.addEventListener("click",()=>exportItemsPdf(filteredItemsForPdf,filters));
  const reportTitle=new URLSearchParams(location.search).get("title");
  heading.textContent=reportTitle||filters.map(f=>ANALYSIS_DIMENSIONS[f.dimension]+": "+f.value).join(" | ");
  const returnUrl=location.pathname+location.search;
  const selectedId=sessionStorage.getItem("stock_items_selected_id")||"";
  function bindItemCards(){
    host.querySelectorAll(".result-card").forEach(card=>{
      if(card.dataset.id===selectedId)card.classList.add("is-selected");
      const open=()=>{
        sessionStorage.setItem("stock_items_return_url",returnUrl);
        sessionStorage.setItem("stock_items_scroll_y",String(window.scrollY));
        sessionStorage.setItem("stock_items_selected_id",card.dataset.id);
        card.classList.add("is-selected");
        location.assign("item.html?id="+encodeURIComponent(card.dataset.id)+"&from=items");
      };
      card.addEventListener("click",open);
      card.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}});
    });
  }
  function renderItems(items,emptyMessage){
    filteredItemsForPdf=items;
    count.textContent=number(items.length)+" صنف";
    host.innerHTML=items.length?items.map(renderCard).join(""):'<div class="empty-state">'+emptyMessage+'</div>';
    bindItemCards();
  }
  host.innerHTML='<div class="loading-card">جارٍ تحميل الأصناف...</div>';
  try{
    const result=await api("filtered_items",{filters});
    baseItems=result.items||[];
    renderItems(baseItems,"لا توجد أصناف ضمن هذا التصنيف.");
    setupSharedSearchControls(searchInput,$("items-numeric-input-btn"),searchItems);
    initScanner(searchInput,"items-camera-btn");
    const restoreScroll=sessionStorage.getItem("stock_items_scroll_y");
    if(restoreScroll!==null){
      const y=Math.max(0,Number(restoreScroll)||0);
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        window.scrollTo({top:y,left:0,behavior:"instant"});
        setTimeout(()=>window.scrollTo({top:y,left:0,behavior:"instant"}),120);
      }));
    }
  }catch(error){
    count.textContent="";
    host.innerHTML='<div class="loading-card">'+escapeHtml(error.message)+'</div>';
  }
  async function searchItems(){
    const query=searchInput?.value.trim()||"",requestId=++searchRequest;
    if(!query){
      searchStatus.textContent="";
      renderItems(baseItems,"لا توجد أصناف ضمن هذا التصنيف.");
      return;
    }
    searchStatus.textContent="جارٍ البحث...";
    host.innerHTML="";
    try{
      const result=await api("search",{query});
      if(requestId!==searchRequest)return;
      const matches=new Set((result.items||[]).map(item=>String(item.id)));
      const items=baseItems.filter(item=>matches.has(String(item.id)));
      searchStatus.textContent=items.length?number(items.length)+" نتيجة":"لا توجد أصناف مطابقة.";
      renderItems(items,"لا توجد أصناف مطابقة لعبارة البحث داخل هذه المجموعة.");
    }catch(error){
      if(requestId===searchRequest)searchStatus.textContent=error.message||"تعذر البحث.";
    }
  }
}
async function initItem(){
 setupLogout();
 const params=new URLSearchParams(location.search),backLink=document.querySelector(".item-topbar .icon-back");
 if(params.get("from")==="items"){
  const savedReturn=sessionStorage.getItem("stock_items_return_url");
  if(savedReturn&&/(^|\/)items\.html(?:\?|$)/.test(savedReturn)){if(backLink)backLink.href=savedReturn;sessionStorage.setItem("stock_item_back_target",savedReturn);}
 }
 if(!await ensurePageSession())return;
 const searchInput=$("item-search-input"),searchStatus=$("item-search-status"),searchResults=$("item-search-results"),itemContent=$("item-content");
 let searchRequest=0;
 async function searchFromItemPage(){
  const query=searchInput?.value.trim()||"",requestId=++searchRequest;
  if(!query){searchStatus.textContent="";searchResults.innerHTML="";itemContent.classList.remove("hidden");return;}
  itemContent.classList.add("hidden");searchStatus.textContent="جارٍ البحث...";searchResults.innerHTML="";
  try{
   const result=await api("search",{query});if(requestId!==searchRequest)return;const matches=result.items||[];
   if(matches.length===1){location.replace("item.html?id="+encodeURIComponent(matches[0].id)+"&from=search");return;}
   if(matches.length>1){searchStatus.textContent=number(matches.length)+" نتيجة";searchResults.innerHTML=matches.map(renderCard).join("");searchResults.querySelectorAll(".result-card").forEach(card=>card.addEventListener("click",()=>location.replace("item.html?id="+encodeURIComponent(card.dataset.id)+"&from=search")));}
   else searchStatus.textContent="لا توجد أصناف مطابقة.";
  }catch(error){if(requestId===searchRequest)searchStatus.textContent=error.message||"تعذر البحث.";}
 }
 setupSharedSearchControls(searchInput,$("item-numeric-input-btn"),searchFromItemPage);initScanner(searchInput,"item-camera-btn");
 const id=params.get("id");let currentItemForPdf=null,currentItemFeatures={inventory_enabled:false,pricing_enabled:false};
 $("item-pdf-btn")?.addEventListener("click",()=>{if(currentItemForPdf)exportItemPdf(currentItemForPdf,currentItemFeatures);});
 if(!id){itemContent.innerHTML='<div class="empty-state">لم يتم تحديد الصنف المطلوب.</div>';return;}
 try{
  const [{item},features]=await Promise.all([api("item",{id}),api("get_feature_settings")]);
  activeFeatureSettings=features;
  currentItemForPdf=item;currentItemFeatures=features;$("item-pdf-btn")?.classList.remove("hidden");
  const fields=[
   ["رقم الصنف",item.item_no,true],["الباركود",item.barcode,true],["المجموعة",item.group_name],["الفئة",item.item_category],
   ["حالة الصنف",item.item_status],["الماركة",item.brand],["الوحدة",item.unit],["الكمية",number(item.quantity)],
   ["الكمية السالبة",number(item.negative_qty)],["الكميات الداخلة",number(item.qty_in)],["الكميات الخارجة",number(item.qty_out)],
   ["تكلفة الوحدة",money(item.cost)],["إجمالي التكلفة",money(item.total_cost)],["سعر البيع",money(item.sale_price)],["سعر التخفيض",money(item.discount_price)],["إجمالي سعر البيع",money(item.total_sale_price)],
   ["إجمالي سعر التخفيض",money(item.total_discount_price)],["ترتيب الصف",item.row_no,true]
  ];
  const render=()=>{
   itemContent.innerHTML=`
    <section class="item-product-heading"><h1>${escapeHtml(item.item_name||"—")}</h1></section>
    <section class="item-inventory-panel ${features.inventory_enabled?"":"hidden"}">
     <div class="inventory-summary">
      <div class="inventory-history-trigger" role="link" tabindex="0" aria-label="عرض تفاصيل الجرد">
       <span>المدخل</span><strong>${number(item.inventory_count)}</strong>
      </div>
      <div class="${Number(item.quantity||0)+Number(item.negative_qty||0)-Number(item.inventory_count||0)<0?"inventory-surplus":Number(item.quantity||0)+Number(item.negative_qty||0)-Number(item.inventory_count||0)>0?"inventory-deficit":"inventory-balanced"}">
       <span>${Number(item.quantity||0)+Number(item.negative_qty||0)-Number(item.inventory_count||0)<0?"الزيادة":"العجز"}</span>
       <strong>${number(Math.abs(Number(item.quantity||0)+Number(item.negative_qty||0)-Number(item.inventory_count||0)))}</strong>
      </div>
      <div class="inventory-quantity-metric"><span>الكمية</span><strong>${number(item.quantity)}</strong></div>
     </div>
     <form id="inventory-form" class="inventory-form">
      <div class="inventory-stepper">
       <button type="button" class="inventory-step inventory-plus" id="inventory-plus" aria-label="زيادة الجرد">+</button>
       <input id="inventory-value" type="text" inputmode="decimal" value="0" aria-label="كمية الجرد" autocomplete="off" spellcheck="false">
       <button type="button" class="inventory-step inventory-minus" id="inventory-minus" aria-label="إنقاص الجرد">−</button>
      </div>
      <button type="submit" class="item-prices-save" id="save-inventory">حفظ الجرد</button>
     </form>
    </section>
    <section class="item-price-panel ${features.pricing_enabled?"":"hidden"}">
     <form id="prices-form" class="item-prices-form">
      <div class="item-prices">
       <label class="item-price-field" for="sale-price"><span>سعر البيع</span><input id="sale-price" type="text" inputmode="decimal" value="${Number(item.sale_price||0)}" placeholder="سعر البيع" required autocomplete="off"></label>
       <label class="item-price-field" for="discount-price"><span>سعر التخفيض</span><input id="discount-price" type="text" inputmode="decimal" value="${Number(item.discount_price||0)}" placeholder="سعر التخفيض" required autocomplete="off"></label>
      </div>
      <button class="item-prices-save" type="submit" id="save-prices">حفظ الأسعار</button>
     </form>
    </section>
    <section class="item-details-panel">
     <h2>بيانات الصنف</h2>
     <div class="detail-grid item-detail-table">${fields.map(f=>detailCell(f[0],f[1],f[2])).join("")}
      ${features.pricing_enabled&&Number(item.sale_price)!==Number(item.previous_sale_price)?detailCell("سعر البيع السابق",money(item.previous_sale_price)):""}
      ${features.pricing_enabled&&Number(item.discount_price)!==Number(item.previous_discount_price)?detailCell("سعر التخفيض السابق",money(item.previous_discount_price)):""}
      ${features.inventory_enabled?detailCell("عجز الجرد",number(Number(item.quantity||0)+Number(item.negative_qty||0)-Number(item.inventory_count||0))):""}
      ${features.inventory_enabled?detailCell("الجرد",number(item.inventory_count)):""}
     </div>
    </section>`;
   const historyTrigger=itemContent.querySelector(".inventory-history-trigger");
   const openHistory=()=>{location.href="inventory-details.html?id="+encodeURIComponent(item.id);};
   historyTrigger?.addEventListener("click",openHistory);
   historyTrigger?.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();openHistory();}});
   ["sale-price","discount-price","inventory-value"].forEach(fieldId=>{const field=$(fieldId);field?.addEventListener("focus",()=>field.select());field?.addEventListener("click",()=>field.select());});
   const priceForm=$("prices-form");
   priceForm?.addEventListener("submit",async event=>{
    event.preventDefault();const salePrice=Number($("sale-price").value),discountPrice=Number($("discount-price").value);
    if(!Number.isFinite(salePrice)||salePrice<0||!Number.isFinite(discountPrice)||discountPrice<0){showToast("تحقق من السعرين.","warning");return;}
    const button=$("save-prices");button.disabled=true;button.textContent="جارٍ الحفظ...";
    try{const result=await api("update_prices",{id:item.id,sale_price:salePrice,discount_price:discountPrice});Object.assign(item,result.item);showToast("تم حفظ الأسعار.","success");render();}
    catch(error){showToast(error.message||"تعذر حفظ الأسعار.","error");button.disabled=false;button.textContent="حفظ الأسعار";}
   });
   const inventoryForm=$("inventory-form");
   if(inventoryForm){
    const field=$("inventory-value");let holdTimer=null,holdDelay=null;
    field.addEventListener("input",()=>{field.value=field.value.replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)-(d.charCodeAt(0)>=0x06f0?0x06f0:0x0660))).replace(/[^0-9.]/g,"");});
    const stop=()=>{clearInterval(holdTimer);clearTimeout(holdDelay);holdTimer=null;holdDelay=null;};
    const change=delta=>{const value=Number(field.value||0);field.value=String(Math.max(0,(Number.isFinite(value)?value:0)+delta));};
    const bindHold=(button,delta)=>{
     button.addEventListener("pointerdown",event=>{event.preventDefault();change(delta);holdDelay=setTimeout(()=>{holdTimer=setInterval(()=>change(delta),115);},360);});
     ["pointerup","pointerleave","pointercancel","lostpointercapture"].forEach(name=>button.addEventListener(name,stop));
     button.addEventListener("click",event=>event.preventDefault());
    };
    bindHold($("inventory-plus"),1);bindHold($("inventory-minus"),-1);
    inventoryForm.addEventListener("submit",async event=>{
     event.preventDefault();const amount=Number(field.value);
     if(!Number.isFinite(amount)||amount<=0){showToast("أدخل كمية جرد أكبر من صفر.","warning");return;}
     const button=$("save-inventory");button.disabled=true;button.textContent="جارٍ الحفظ...";
     try{const result=await api("save_inventory",{id:item.id,inventory:amount});Object.assign(item,result.item);showToast("تم حفظ حركة الجرد.","success");render();}
     catch(error){showToast(error.message||"تعذر حفظ الجرد.","error");button.disabled=false;button.textContent="حفظ الجرد";}
    });
   }
  };
  render();
 }catch(error){itemContent.innerHTML='<div class="loading-card">'+escapeHtml(error.message)+'</div>';}
}


const IMPORT_TARGETS=[
 ["row_no","رقم الصف"],["group_name","المجموعة"],["barcode","الباركود"],["item_no","رقم الصنف"],
 ["item_name","اسم الصنف"],["unit","الوحدة"],["quantity","الكمية"],["cost","تكلفة الوحدة"],
 ["sale_price","سعر البيع"],
 ["brand","الماركة"],["negative_qty","الكمية السالبة"],["qty_in","الكميات الداخلة"],
 ["qty_out","الكميات الخارجة"],["discount_price","سعر التخفيض"],
 ["item_category","الفئة"],["item_status","الحالة"]
];
const REQUIRED_IMPORT=["group_name","barcode","item_no","item_name","item_category","item_status"];
const NUMERIC_IMPORT=new Set(["row_no","item_no","quantity","cost","sale_price","negative_qty","qty_in","qty_out","discount_price"]);
let importWorkbook=null,XLSXModule=null,importHeaders=[],importData=[],importMapping={},importCompleted=false;
const IMPORT_HEADER_ALIASES={
 row_no:["رقم الصف","تسلسل","التسلسل","row no","row number"],
 group_name:["المجموعة","اسم المجموعة","المجموعه","group","group name"],
 barcode:["الباركود","باركود","رقم الباركود","barcode","bar code","ean"],
 item_no:["رقم الصنف","كود الصنف","كود المادة","رقم المادة","item no","item number","item code","sku"],
 item_name:["اسم الصنف","الصنف","اسم المنتج","اسم المادة","البيان","item name","product name","description"],
 unit:["الوحدة","وحدة القياس","unit","uom"],
 quantity:["الكمية","الرصيد","الرصيد الحالي","المخزون","quantity","qty","stock"],
 cost:["تكلفة الوحدة","التكلفة","سعر التكلفة","تكلفة","cost","unit cost","purchase price"],
 sale_price:["سعر البيع","سعر","السعر","البيع","sale price","selling price","price"],
 brand:["الماركة","العلامة التجارية","الشركة المصنعة","brand","manufacturer"],
 negative_qty:["الكمية السالبة","السالب","negative quantity","negative qty"],
 qty_in:["الكميات الداخلة","كمية واردة","الوارد","الداخل","qty in","quantity in","in"],
 qty_out:["الكميات الخارجة","كمية صادرة","الصادر","الخارج","qty out","quantity out","out"],
 discount_price:["سعر التخفيض","التخفيض","سعر الخصم","بعد الخصم","السعر المخفض","discount price"],
 item_category:["الفئة","التصنيف","القسم","فئة الصنف","نوع الصنف","category","item category"],
 item_status:["الحالة","حالة الصنف","وضع الصنف","status","item status"]
};
function normalizeImportHeader(value){
 return String(value??"").trim().toLowerCase().normalize("NFKC")
  .replace(/[أإآٱ]/g,"ا").replace(/[ى]/g,"ي").replace(/[ة]/g,"ه")
  .replace(/[\u064B-\u065F\u0670]/g,"").replace(/[^a-z0-9\u0600-\u06ff]+/g,"");
}
function autoMapImportHeaders(headers){
 const mapping={},used=new Set();
 headers.forEach((header,index)=>{
  const normalized=normalizeImportHeader(header);
  for(const [key,aliases] of Object.entries(IMPORT_HEADER_ALIASES)){
   if(!used.has(key)&&aliases.some(alias=>normalizeImportHeader(alias)===normalized)){
    mapping[index]=key;used.add(key);break;
   }
  }
 });
 return mapping;
}
function importMessage(message,type=""){const el=$("import-message");if(el){el.textContent=message;el.className="import-message "+type;}}
function renderImportPreview(){
 const host=$("import-preview");if(!host)return;
 if(!importHeaders.length){host.innerHTML="";return;}
 const options='<option value="">تجاهل العمود</option>'+IMPORT_TARGETS.map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join("");
 host.innerHTML='<div class="import-table-scroll"><table class="import-table"><thead><tr>'+importHeaders.map((h,i)=>'<th><div class="import-map-head"><select data-source-col="'+i+'" aria-label="ربط العمود '+escapeHtml(h)+'">'+options+'</select><span>'+escapeHtml(h)+'</span></div></th>').join("")+'</tr></thead><tbody>'+importData.slice(0,8).map(row=>'<tr>'+importHeaders.map((_,i)=>'<td>'+escapeHtml(row[i]??"")+'</td>').join("")+'</tr>').join("")+'</tbody></table></div><p class="import-preview-note">معاينة أول '+Math.min(importData.length,8)+' صفوف من أصل '+number(importData.length)+' صف</p>';
 host.querySelectorAll("select[data-source-col]").forEach(select=>{
  select.value=importMapping[select.dataset.sourceCol]||"";
  select.addEventListener("change",()=>{
   const index=select.dataset.sourceCol;
   const target=select.value;
   if(target&&Object.entries(importMapping).some(([k,v])=>k!==index&&v===target)){
    importMessage("لا يمكن ربط أكثر من عمود بنفس الحقل.","error");select.value="";delete importMapping[index];return;
   }
   if(target)importMapping[index]=target;else delete importMapping[index];
   updateImportReadiness();
  });
 });
 updateImportReadiness();
}
function updateImportReadiness(){
 const missing=REQUIRED_IMPORT.filter(key=>!Object.values(importMapping).includes(key));
 const button=$("confirm-import");
 if(button){button.disabled=importCompleted||!importData.length||missing.length>0;}
 const status=$("mapping-status");
 if(status)status.textContent=importCompleted?"":missing.length?"اربط الحقول المطلوبة: "+missing.map(k=>IMPORT_TARGETS.find(x=>x[0]===k)[1]).join("، "):"تم ربط الحقول المطلوبة. راجع المعاينة قبل الاستيراد.";
}
async function processExcelBuffer(buffer,fileName){
 if(buffer.byteLength>15*1024*1024)throw new Error("حجم الملف يتجاوز 15 ميجابايت.");
 $("selected-file-name").textContent=fileName||"ملف Excel";
 $("import-file-info").classList.remove("hidden");
 importMessage("جارٍ قراءة الملف...");
 XLSXModule=await import("xlsx");
 importWorkbook=XLSXModule.read(buffer,{type:"array",cellDates:false});
 const select=$("worksheet-select");
 select.innerHTML=importWorkbook.SheetNames.map(name=>'<option value="'+escapeHtml(name)+'">'+escapeHtml(name)+'</option>').join("");
 $("worksheet-wrap").classList.remove("hidden");
 loadImportSheet(select.value);
}
function loadImportSheet(sheetName){
 if(!importWorkbook||!sheetName)return;
 const sheet=importWorkbook.Sheets[sheetName];
 const matrix=XLSXModule.utils.sheet_to_json(sheet,{header:1,defval:"",raw:false});
 if(matrix.length<2){importHeaders=[];importData=[];importMessage("الورقة لا تحتوي على صف عناوين وبيانات.","error");renderImportPreview();return;}
 importHeaders=matrix[0].map((v,i)=>String(v??"").trim()||("عمود "+(i+1)));
 importData=matrix.slice(1).filter(row=>row.some(v=>String(v??"").trim()!==""));
 importCompleted=false;
 $("import-result")?.classList.add("hidden");
 importMapping=autoMapImportHeaders(importHeaders);
 renderImportPreview();
 const mapped=Object.keys(importMapping).length;
 importMessage(mapped?"تم التعرف تلقائيًا على "+mapped+" عمودًا من عناوين الملف. راجع الربط قبل الاستيراد.":"لم يتم التعرف على عناوين الأعمدة تلقائيًا؛ يمكنك ربطها يدويًا من القوائم.");
}

function showStockChoice(message,yesLabel,noLabel,type="warning"){
 return new Promise(resolve=>{
  const dialog=document.createElement("dialog");dialog.className="stock-message-dialog";dialog.dataset.type=type;dialog.dir="rtl";
  const panel=document.createElement("section");panel.className="stock-message-panel";
  const icon=document.createElement("div");icon.className="stock-message-icon";icon.setAttribute("aria-hidden","true");icon.textContent=type==="error"?"×":type==="success"?"✓":type==="info"?"i":"!";
  const heading=document.createElement("h2");heading.className="stock-message-title";heading.textContent=type==="error"?"تعذر إكمال العملية":type==="success"?"تمت العملية":type==="info"?"معلومات":"تأكيد مطلوب";
  const contentFrame=document.createElement("div");contentFrame.className="stock-message-content";
  const p=document.createElement("p");p.className="stock-message-text";p.textContent=message;
  contentFrame.append(icon,heading,p);
  const actions=document.createElement("div");actions.className="stock-message-actions";let settled=false;
  const finish=value=>{if(settled)return;settled=true;if(dialog.open)dialog.close();dialog.remove();resolve(value);};
  const button=(label,primary,value)=>{const b=document.createElement("button");b.type="button";b.textContent=label;b.className=primary?"stock-message-primary":"stock-message-secondary";b.addEventListener("click",()=>finish(value));return b;};
  actions.append(button(yesLabel,true,true),button(noLabel,false,false));panel.append(contentFrame,actions);dialog.append(panel);document.body.append(dialog);
  dialog.addEventListener("cancel",event=>{event.preventDefault();finish(false);});
  dialog.showModal();
 });
}
async function exportInventoryBackup(){
 const XLSX=await import("xlsx"),result=await api("export_inventory");
 if(!Array.isArray(result?.items))throw new Error("تعذر قراءة بيانات الأصناف من SQLite.");
 if(!result.items.length)throw new Error("لا توجد أصناف لتصديرها. لم يتم إنشاء ملف فارغ.");
 const labels={row_no:"رقم الصف",group_name:"المجموعة",barcode:"الباركود",item_no:"رقم الصنف",item_name:"اسم الصنف",unit:"الوحدة",quantity:"الكمية",cost:"تكلفة الوحدة",total_cost:"إجمالي التكلفة",sale_price:"سعر البيع",total_sale_price:"إجمالي سعر البيع",brand:"الماركة",negative_qty:"الكمية السالبة",qty_in:"الكميات الداخلة",qty_out:"الكميات الخارجة",discount_price:"سعر التخفيض",total_discount_price:"إجمالي سعر التخفيض",inventory_count:"الجرد",item_category:"الفئة",item_status:"الحالة"};
 const fields=Object.keys(labels),rows=result.items.map(item=>Object.fromEntries(fields.map(key=>[labels[key],item[key]??""])));
 const sheet=XLSX.utils.json_to_sheet(rows);sheet["!cols"]=fields.map(key=>({wch:Math.max(14,Math.min(32,labels[key].length+5))}));sheet["!rows"]=[{hpt:26}];sheet["!autofilter"]={ref:sheet["!ref"]};
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,"الأصناف");const name="Stock-Inventory-"+new Date().toISOString().slice(0,10)+".xlsx";
 if(Capacitor.isNativePlatform()&&Capacitor.getPlatform()==="android"){
  const base64=XLSX.write(book,{bookType:"xlsx",type:"base64",compression:true}),prepared=await StockFilePicker.prepareExcelFile({name,base64});
  if(!prepared?.fileToken||!Number(prepared.size))throw new Error("تعذر تجهيز ملف Excel.");
  let saved;try{saved=await StockFilePicker.saveExcelFile({name,fileToken:prepared.fileToken});}catch(error){await StockFilePicker.discardPreparedExcel({fileToken:prepared.fileToken}).catch(()=>{});throw error;}
  if(saved?.cancelled)return false;if(!saved?.saved||!Number(saved.size))throw new Error("لم يؤكد Android حفظ ملف Excel بصورة كاملة.");
 }else XLSX.writeFile(book,name,{compression:true});
 return true;
}

async function initImport(){
 if(!await ensurePageSession())return;setupLogout();
 const fileInput=$("excel-file");
 const importOpenButton=document.querySelector(".import-open-btn");
 const useNativePicker=Capacitor.isNativePlatform()&&Capacitor.getPlatform()==="android";
 if(useNativePicker){
  importOpenButton?.addEventListener("click",async event=>{
   event.preventDefault();
   try{
    const proceed=await showStockChoice("سيتم حذف بيانات الأصناف الحالية واستبدالها بالبيانات الجديدة. هل تريد المتابعة؟","المتابعة","إلغاء");if(!proceed)return;
    const exportOld=await showStockChoice("هل تريد تصدير البيانات السابقة إلى Excel قبل الاستبدال؟","التصدير","إلغاء");
    if(exportOld){importMessage("جارٍ تجهيز نسخة Excel من البيانات الحالية...");const saved=await exportInventoryBackup();if(!saved){importMessage("تم إلغاء حفظ النسخة الاحتياطية. لم يتم حذف أي بيانات.");return;}importMessage("تم حفظ النسخة الاحتياطية بنجاح.");}
    const importNow=await showStockChoice("تنبيه: سيتم حذف جميع بيانات الأصناف الحالية واستبدالها بالبيانات الموجودة في ملف Excel الجديد. لا يمكن التراجع عن هذه العملية. هل تريد المتابعة للاستيراد؟","الاستيراد","إلغاء");if(!importNow)return;
    const picked=await StockFilePicker.pickExcelFile();if(!picked||picked.cancelled)return;
    if(!/\.(xlsx|xls|csv)$/i.test(picked.name||""))throw new Error("اختر ملف Excel أو CSV.");
    const binary=atob(picked.base64||""),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    await processExcelBuffer(bytes.buffer,picked.name);
   }catch(e){if(!String(e?.message||"").toLowerCase().includes("cancel"))importMessage(e.message||"تعذّر إكمال عملية الاستيراد.","error");}
  });
 }
 fileInput?.addEventListener("click",async event=>{
  if(!useNativePicker&&!window.__stockImportFlowReady){
   event.preventDefault();
   try{
    const proceed=await showStockChoice("سيتم حذف بيانات الأصناف الحالية واستبدالها بالبيانات الجديدة. هل تريد المتابعة؟","المتابعة","إلغاء");if(!proceed)return;
    const exportOld=await showStockChoice("هل تريد تصدير البيانات السابقة إلى Excel قبل الاستبدال؟","التصدير","إلغاء");if(exportOld&&!await exportInventoryBackup())return;
    const importNow=await showStockChoice("تنبيه: سيتم حذف جميع بيانات الأصناف الحالية واستبدالها بالبيانات الموجودة في ملف Excel الجديد. لا يمكن التراجع عن هذه العملية. هل تريد المتابعة للاستيراد؟","الاستيراد","إلغاء");if(!importNow)return;
    window.__stockImportFlowReady=true;fileInput.click();
   }catch(error){importMessage(error.message||"تعذر إكمال العملية.","error");}
  }
 });
 fileInput?.addEventListener("change",async()=>{
  window.__stockImportFlowReady=false;
  const file=fileInput.files?.[0];if(!file)return;
  try{
   const buffer=typeof file.arrayBuffer==="function"?await file.arrayBuffer():await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error||new Error("تعذرت قراءة الملف من الجهاز."));reader.readAsArrayBuffer(file);});
   await processExcelBuffer(buffer,file.name);
  }catch(e){importWorkbook=null;importMessage(e.message||"تعذرت قراءة الملف.","error");}
 });
 $("worksheet-select")?.addEventListener("change",e=>loadImportSheet(e.target.value));
 $("confirm-import")?.addEventListener("click",async()=>{
  if(!importData.length)return;const missing=REQUIRED_IMPORT.filter(k=>!Object.values(importMapping).includes(k));if(missing.length){importMessage("أكمل ربط الحقول المطلوبة أولاً.","error");return;}
  const rows=importData.map((source,index)=>{const target={};Object.entries(importMapping).forEach(([sourceIndex,key])=>{let value=String(source[Number(sourceIndex)]??"").trim();if(NUMERIC_IMPORT.has(key))value=value.replace(/[٬,\s]/g,"").replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٫]/g,".");if(value!=="")target[key]=value;});target.row_no=target.row_no||String(index+1);return target;});
  const invalid=rows.filter(row=>REQUIRED_IMPORT.some(k=>!String(row[k]??"").trim()));if(invalid.length){importMessage("يوجد "+invalid.length+" صفاً ينقصه أحد الحقول المطلوبة. صحح الملف ثم أعد اختياره.","error");return;}
  const button=$("confirm-import");button.disabled=true;button.textContent="جارٍ الاستيراد...";importMessage("جارٍ استيراد البيانات إلى SQLite...");
  try{
   await api("import_inventory",{rows});
   importCompleted=true;
   importMessage("تم استيراد "+number(rows.length)+" صنف.");
   $("mapping-status").textContent="";
   $("import-result")?.classList.add("hidden");
  }catch(e){importMessage(e.message||"فشل الاستيراد. لم تُعتمد العملية.","error");}
  finally{button.textContent="استيراد البيانات";updateImportReadiness();}
 });
}

async function initSettings(){
 if(!await ensurePageSession())return;
 setupLogout();
 const passwordlessToggle=$("passwordless-login-toggle"),passwordlessMessage=$("passwordless-login-message");
 const form=$("change-password-form"),message=$("password-change-message"),button=$("change-password-btn");
 const newGroup=$("new-password-group"),confirmGroup=$("confirm-password-group");
 const newInput=$("new-password"),confirmInput=$("confirm-new-password");
 const setupPasswordPin=(input,entryId)=>{
  const entry=$(entryId);
  input?.addEventListener("input",()=>{
   const clean=(input.value||"").replace(/[^0-9]/g,"").slice(0,4);
   if(input.value!==clean)input.value=clean;
  });
  entry?.addEventListener("click",()=>input?.focus());
 };
 setupPasswordPin(newInput,"new-password-entry");
 setupPasswordPin(confirmInput,"confirm-password-entry");
 let storedPasswordless=false;
 const renderPasswordFields=()=>{
  const passwordEnabled=!!passwordlessToggle.checked;
  if(newGroup)newGroup.hidden=!passwordEnabled;
  if(confirmGroup)confirmGroup.hidden=!passwordEnabled;
  if(newInput){newInput.required=passwordEnabled;newInput.maxLength=4;}
  if(confirmInput){confirmInput.required=passwordEnabled;confirmInput.maxLength=4;}
  if(button)button.hidden=!passwordEnabled;
  if(passwordlessMessage){
   passwordlessMessage.textContent="";
   passwordlessMessage.className="import-message";
  }
 };
 try{
  const loginSettings=await api("get_login_settings");
  storedPasswordless=!!loginSettings.passwordless;
  passwordlessToggle.checked=!storedPasswordless;
  renderPasswordFields();
 }catch(error){
  if(passwordlessMessage){passwordlessMessage.textContent=error.message||"تعذر قراءة إعداد الدخول.";passwordlessMessage.className="import-message error";}
 }
 passwordlessToggle?.addEventListener("change",async()=>{
  const passwordEnabled=passwordlessToggle.checked;
  if(passwordEnabled){renderPasswordFields();return;}
  passwordlessToggle.disabled=true;
  if(passwordlessMessage){passwordlessMessage.textContent="جارٍ حفظ الإعداد...";passwordlessMessage.className="import-message";}
  try{
   const saved=await api("set_login_settings",{passwordless:true});
   storedPasswordless=!!saved.passwordless;
   passwordlessToggle.checked=!storedPasswordless;
   renderPasswordFields();
  }catch(error){
   passwordlessToggle.checked=!storedPasswordless;
   renderPasswordFields();
   if(passwordlessMessage){passwordlessMessage.textContent=error.message||"تعذر حفظ الإعداد.";passwordlessMessage.className="import-message error";}
  }finally{passwordlessToggle.disabled=false;}
 });
 form?.addEventListener("submit",async event=>{
  event.preventDefault();
  const next=newInput?.value||"",confirmPassword=confirmInput?.value||"";
  if(!/^[0-9]{1,4}$/.test(next)){message.textContent="أدخل رقمًا سريًا من 1 إلى 4 أرقام.";message.className="import-message error";return;}
  if(next!==confirmPassword){message.textContent="تأكيد كلمة المرور غير مطابق.";message.className="import-message error";return;}
  button.disabled=true;button.textContent="جارٍ الحفظ...";
  try{
   await api("change_password",{newPassword:next});
   storedPasswordless=false;
   passwordlessToggle.checked=true;
   form.reset();
   renderPasswordFields();
   message.textContent="تم حفظ كلمة المرور. سيُطلب إدخالها عند تسجيل الدخول.";message.className="import-message success";
  }catch(error){message.textContent=error.message||"تعذر تغيير كلمة المرور.";message.className="import-message error";}
  finally{button.disabled=false;button.textContent="حفظ كلمة المرور";}
 });
 const inventoryToggle=$("inventory-feature-toggle"),pricingToggle=$("pricing-feature-toggle"),featureMessage=$("feature-settings-message");
 try{
  const saved=await api("get_feature_settings");
  inventoryToggle.checked=!!saved.inventory_enabled;pricingToggle.checked=!!saved.pricing_enabled;
 }catch(error){featureMessage.textContent=error.message||"تعذر قراءة إعدادات العرض.";featureMessage.className="import-message error";}
 const saveFeatureSettings=async()=>{
  inventoryToggle.disabled=true;pricingToggle.disabled=true;featureMessage.textContent="جارٍ حفظ الإعدادات...";featureMessage.className="import-message";
  try{await api("set_feature_settings",{inventory_enabled:inventoryToggle.checked,pricing_enabled:pricingToggle.checked});featureMessage.textContent="تم حفظ إعدادات العرض.";featureMessage.className="import-message success";}
  catch(error){featureMessage.textContent=error.message||"تعذر حفظ الإعدادات.";featureMessage.className="import-message error";}
  finally{inventoryToggle.disabled=false;pricingToggle.disabled=false;}
 };
 inventoryToggle?.addEventListener("change",saveFeatureSettings);
 pricingToggle?.addEventListener("change",saveFeatureSettings);
 $("export-excel-btn")?.addEventListener("click",async()=>{
  const btn=$("export-excel-btn"),status=$("export-message");
  btn.disabled=true;btn.textContent="جارٍ تجهيز الملف...";
  try{
   const XLSX=await import("xlsx");
   const result=await api("export_inventory");
   if(!Array.isArray(result?.items))throw new Error("تعذر قراءة بيانات الأصناف من SQLite.");
   if(result.items.length===0)throw new Error("لا توجد أصناف لتصديرها. لم يتم إنشاء ملف فارغ.");
   const labels={row_no:"رقم الصف",group_name:"المجموعة",barcode:"الباركود",item_no:"رقم الصنف",item_name:"اسم الصنف",unit:"الوحدة",quantity:"الكمية",cost:"تكلفة الوحدة",total_cost:"إجمالي التكلفة",sale_price:"سعر البيع",total_sale_price:"إجمالي سعر البيع",brand:"الماركة",negative_qty:"الكمية السالبة",qty_in:"الكميات الداخلة",qty_out:"الكميات الخارجة",discount_price:"سعر التخفيض",total_discount_price:"إجمالي سعر التخفيض",inventory_count:"الجرد",item_category:"الفئة",item_status:"الحالة"};
   const fields=Object.keys(labels);
   const rows=result.items.map(item=>Object.fromEntries(fields.map(key=>[labels[key],item[key]??""])));
   const sheet=XLSX.utils.json_to_sheet(rows);
   sheet["!cols"]=fields.map(key=>({wch:Math.max(14,Math.min(32,labels[key].length+5))}));
   sheet["!rows"]=[{hpt:26}];
   sheet["!autofilter"]={ref:sheet["!ref"]};
   const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,"الأصناف");
   const baseName="Stock-Inventory-"+new Date().toISOString().slice(0,10)+".xlsx";
   if(Capacitor.isNativePlatform()&&Capacitor.getPlatform()==="android"){
    const base64=XLSX.write(book,{bookType:"xlsx",type:"base64",compression:true});
    if(!base64||base64.length<100)throw new Error("تعذر إنشاء محتوى ملف Excel.");
    const prepared=await StockFilePicker.prepareExcelFile({name:baseName,base64});
    if(!prepared?.fileToken||!Number(prepared.size))throw new Error("تعذر تجهيز ملف Excel في مساحة التطبيق المؤقتة.");
    let saved;
    try{
     saved=await StockFilePicker.saveExcelFile({name:baseName,fileToken:prepared.fileToken});
    }catch(error){
     await StockFilePicker.discardPreparedExcel({fileToken:prepared.fileToken}).catch(()=>{});
     throw error;
    }
    if(saved?.cancelled){status.textContent="تم إلغاء حفظ الملف.";status.className="import-message";return;}
    if(!saved?.saved||!Number(saved.size))throw new Error("لم يؤكد Android حفظ ملف Excel بصورة كاملة.");
    status.textContent="تم حفظ ملف Excel: "+(saved.name||baseName)+" ("+number(rows.length)+" صنف).";
    status.className="import-message success";
    return;
   }else{
    XLSX.writeFile(book,baseName,{compression:true});
   }
   status.textContent="تم تنزيل ملف Excel ("+number(rows.length)+" صنف).";status.className="import-message success";
  }catch(error){status.textContent=error.message||"تعذر تصدير البيانات.";status.className="import-message error";}
  finally{btn.disabled=false;btn.textContent="تصدير إلى Excel";}
 });
}


const page=document.body.dataset.page;
if(isNativeApp){
  import("@capacitor/app").then(({ App }) => {
    App.addListener("backButton", () => {
      // يغلق النافذة المفتوحة أولاً، ثم ينفذ مسار الرجوع المعتاد للصفحة.
      const activeDialog = document.querySelector("dialog[open]");
      if (activeDialog) {
        activeDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
        return;
      }
      const scannerModal = $("scanner-modal");
      if (scannerModal && !scannerModal.classList.contains("hidden")) {
        $("close-scanner")?.click();
        return;
      }
      const activeModal = ["sort-modal", "filter-modal"]
        .find(id => $(id) && !$(id).classList.contains("hidden"));
      if (activeModal) {
        $(activeModal).classList.add("hidden");
        return;
      }
      // Follow explicit app destinations; never traverse stale WebView history.
      if(page==="item"){
        const params=new URLSearchParams(location.search);
        const savedTarget=sessionStorage.getItem("stock_item_back_target")
          ||sessionStorage.getItem("stock_items_return_url");
        const fromItems=params.get("from")==="items"
          &&savedTarget&&/(^|\/)items\.html(?:\?|$)/.test(savedTarget);
        if(fromItems){
          location.replace(savedTarget);
          return;
        }
        const referrer=new URL(document.referrer||location.href);
        const target=referrer.origin===location.origin&&referrer.pathname!==location.pathname
          ? referrer.href
          : "dashboard.html";
        location.replace(target);
        return;
      }
      if(page==="inventory-details"){
        location.replace("item.html?id="+encodeURIComponent(new URLSearchParams(location.search).get("id")||""));
        return;
      }
      if(page==="items"||page==="settings"||page==="import"||page==="inventoried-items"){
        location.replace(page==="import"?"settings.html":"dashboard.html");
        return;
      }
      if(page==="dashboard"||page==="login"){
        if(page==="dashboard"){clearAnalysisPreferences();sessionStorage.removeItem("stock_session");sessionStorage.removeItem("stock_is_admin");}
        App.exitApp();
        return;
      }
      location.replace("dashboard.html");
    });
  }).catch(error => console.warn("Native back handler unavailable:", error));
}
if(page==="login")initLogin();
if(page==="dashboard")initDashboard();
if(page==="settings")initSettings();
if(page==="import")initImport();
if(page==="item")initItem();
if(page==="items")initItems();
if(page==="inventory-details")initInventoryDetails();
if(page==="inventoried-items")initInventoriedItems();
