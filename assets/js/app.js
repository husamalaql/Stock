import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../data/supabase-config.js";

const API = SUPABASE_URL + "/functions/v1/stock-api";
const $ = (id) => document.getElementById(id);
const money = (v) => new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(Number(v||0)) + " ر.ي";
const number = (v) => new Intl.NumberFormat("en-US",{maximumFractionDigits:0}).format(Number(v||0));
const token = () => sessionStorage.getItem("stock_session") || "";

async function api(action, payload = {}) {
  const response = await fetch(API, {
    method:"POST",
    headers:{"Content-Type":"application/json","apikey":SUPABASE_PUBLISHABLE_KEY,...(token()?{"Authorization":"Bearer "+token()}:{})},
    body:JSON.stringify({action,...payload})
  });
  const data = await response.json().catch(()=>({error:"تعذّر قراءة استجابة الخادم."}));
  if (!response.ok) {
    if (response.status === 401 && action !== "login") {
      sessionStorage.removeItem("stock_session");
      location.href = "index.html";
    }
    throw new Error(data.error || "حدث خطأ غير متوقع.");
  }
  return data;
}

function requireSession(){
  if(!token()) location.replace("index.html");
}
function setupLogout(){
  const btn=$("logout-btn");
  if(btn) btn.addEventListener("click",async()=>{
    try{await api("logout")}catch(_){}
    sessionStorage.removeItem("stock_session");
    location.replace("index.html");
  });
}

function initLogin(){
  if(token()){location.replace("dashboard.html");return;}
  $("toggle-password")?.addEventListener("click",()=>{
    const p=$("password");p.type=p.type==="password"?"text":"password";
  });
  $("login-form")?.addEventListener("submit",async(e)=>{
    e.preventDefault();
    const btn=$("login-btn"),err=$("login-error"),password=$("password").value;
    btn.disabled=true;btn.textContent="جارٍ التحقق...";err.textContent="";
    try{
      const result=await api("login",{password});
      sessionStorage.setItem("stock_session",result.token);
      location.href="dashboard.html";
    }catch(error){err.textContent=error.message;btn.disabled=false;btn.innerHTML='تسجيل الدخول <span>←</span>';}
  });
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
function statCard(title,value,note,icon){
  return `<article class="stat-card"><div class="stat-top"><span>${title}</span><span class="stat-icon">${iconSvg(icon)}</span></div><div class="stat-value">${value}</div></article>`;
}
function reportRows(items){
  if(!items.length)return '<tr><td colspan="9">لا توجد بيانات.</td></tr>';
  const labels=["الاسم","الأصناف","الكمية","الداخل","الخارج","السالب","التكلفة","البيع","التخفيض"];
  return items.map(x=>`<tr><td data-label="${labels[0]}">${escapeHtml(x.name)}</td><td data-label="${labels[1]}">${number(x.items)}</td><td data-label="${labels[2]}">${number(x.quantity)}</td><td data-label="${labels[3]}">${number(x.qty_in)}</td><td data-label="${labels[4]}">${number(x.qty_out)}</td><td data-label="${labels[5]}">${number(x.negative_qty)}</td><td data-label="${labels[6]}">${money(x.total_cost)}</td><td data-label="${labels[7]}">${money(x.total_sale_price)}</td><td data-label="${labels[8]}">${money(x.total_discount_price)}</td></tr>`).join("");
}
function escapeHtml(value){
  return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function renderCard(item){
  return '<article class="result-card" data-id="'+item.id+'" tabindex="0" role="link">'+
    '<div class="result-top-row">'+
      '<div class="result-data-cell"><span>الباركود:</span><strong>'+escapeHtml(item.barcode||"—")+'</strong></div>'+
      '<div class="result-data-cell"><span>رقم الصنف:</span><strong>'+escapeHtml(item.item_no??"—")+'</strong></div>'+
    '</div>'+
    '<div class="result-name-row">'+escapeHtml(item.item_name||"صنف بدون اسم")+'</div>'+
    '<div class="result-bottom-row">'+
      '<div class="result-data-cell"><span>الكمية:</span><strong>'+number(item.quantity)+'</strong></div>'+
      '<div class="result-data-cell"><span>السعر:</span><strong>'+money(item.sale_price)+'</strong></div>'+
      '<div class="result-data-cell result-discount"><span>التخفيض:</span><strong>'+money(item.discount_price)+'</strong></div>'+
    '</div></article>';
}
const ANALYSIS_DIMENSIONS={item_category:"الفئة",group_name:"المجموعة",brand:"الماركة",item_status:"الحالة"};
const DIMENSION_ORDER=["item_category","group_name","brand","item_status"];
let selectedDimensions=["item_category"],selectedFilters=[];
function metricTiles(m){
 const values=[["عدد الأصناف",number(m.items)],["إجمالي الكمية",number(m.quantity)],["الكميات الداخلة",number(m.qty_in)],["الكميات الخارجة",number(m.qty_out)],["الكمية السالبة",number(m.negative_qty)],["إجمالي التكلفة",money(m.total_cost)],["قيمة البيع",money(m.total_sale_price)],["قيمة التخفيض",money(m.total_discount_price)]];
 return '<div class="analysis-metrics">'+values.map(v=>'<div><span>'+v[0]+'</span><strong>'+v[1]+'</strong></div>').join("")+'</div>';
}
function renderAnalysisNode(node){
 const linkFilters=[...selectedFilters];
 (node.filters||[]).forEach(f=>{if(!linkFilters.some(x=>x.dimension===f.dimension))linkFilters.push(f);});
 const href="items.html?filters="+encodeURIComponent(JSON.stringify(linkFilters));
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
 });
 $("sort-done").addEventListener("click",()=>{if(!selectedDimensions.length){selectedDimensions=["item_category"];renderSortChecks();}closeModal("sort-modal");loadAnalysis();});
 $("filter-by-btn").addEventListener("click",()=>{renderFilterFields();openModal("filter-modal");});
 DIMENSION_ORDER.forEach(dimension=>{
  const field=$("filter-input-"+dimension),host=$("filter-suggestions-"+dimension);
  field.addEventListener("input",()=>{
   selectedFilters=selectedFilters.filter(f=>f.dimension!==dimension);
   host.innerHTML="";host.classList.remove("is-open");host.parentElement?.classList.remove("has-suggestions");
   clearTimeout(filterSuggestTimer);
   filterSuggestTimer=setTimeout(()=>loadFilterSuggestions(dimension,field.value.trim()),180);
  });
  host.addEventListener("click",e=>{
   const option=e.target.closest(".filter-suggestion");if(!option)return;
   const value=option.dataset.value;
   selectedFilters=selectedFilters.filter(f=>f.dimension!==dimension);
   selectedFilters.push({dimension,value});
   field.value=value;host.innerHTML="";host.classList.remove("is-open");host.parentElement?.classList.remove("has-suggestions");
  });
 });
 $("filter-done").addEventListener("click",()=>{closeModal("filter-modal");loadAnalysis();});
 ["sort-modal","filter-modal"].forEach(id=>$(id).addEventListener("click",e=>{if(e.target.id===id)closeModal(id);}));
 document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeModal("sort-modal");closeModal("filter-modal");}});
}
async function initDashboard(){
  requireSession();setupLogout();setupAnalysisControls();
  try{
    const result=await api("summary");
    const s=result.summary.overall;
    $("stats-grid").innerHTML=[
      statCard("عدد الأصناف",number(s.items),"عدد السجلات في الجرد","inventory"),
      statCard("إجمالي الكمية",number(s.quantity),"إجمالي الوحدات المتوفرة","boxes"),
      statCard("إجمالي التكلفة",money(s.total_cost),"قيمة المخزون بالتكلفة","cost"),
      statCard("إجمالي قيمة البيع",money(s.total_sale_price),"قيمة المخزون بسعر البيع","sales"),
      statCard("إجمالي قيمة التخفيض",money(s.total_discount_price),"قيمة المخزون بسعر التخفيض","discount"),
      statCard("إجمالي الكميات الداخلة",number(s.qty_in),"مجموع حركة الإدخال","in"),
      statCard("إجمالي الكميات الخارجة",number(s.qty_out),"مجموع حركة الإخراج","out"),
      statCard("إجمالي الكمية السالبة",number(s.negative_qty),"الكمية المسجلة بالسالب","negative")
    ].join("");
  }catch(error){$("stats-grid").innerHTML='<div class="loading-card">'+escapeHtml(error.message)+'</div>';}
  loadAnalysis();
  const input=$("search-input"),grid=$("results-grid"),status=$("search-status"),count=$("result-count");
  let timer;
  async function search(){
    const q=input.value.trim();
    if(!q){grid.innerHTML="";status.textContent="";count.textContent="";return;}
    status.textContent="";count.textContent="";grid.innerHTML="";
    try{
      const result=await api("search",{query:q});
      grid.innerHTML=result.items.length?result.items.map(renderCard).join(""):'<div class="empty-state">لا توجد أصناف مطابقة لعبارة البحث.</div>';
      count.textContent=number(result.items.length)+" نتيجة";
      grid.querySelectorAll(".result-card").forEach(card=>{
        const open=()=>location.href="item.html?id="+encodeURIComponent(card.dataset.id);
        card.addEventListener("click",open);card.addEventListener("keydown",e=>{if(e.key==="Enter")open();});
      });
    }catch(error){status.textContent=error.message;}
  }
  input.addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(search,250);});
  initScanner(input);
}
function initScanner(input){
  const modal=$("scanner-modal"),video=$("scanner-video"),status=$("scanner-status");
  let stream=null,active=false;
  const stop=()=>{active=false;if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}video.srcObject=null;modal.classList.add("hidden");};
  $("camera-btn")?.addEventListener("click",async()=>{
    if(!("BarcodeDetector" in window)){status.textContent="متصفحك لا يدعم قراءة الباركود بالكاميرا. استخدم البحث اليدوي.";modal.classList.remove("hidden");return;}
    try{
      modal.classList.remove("hidden");status.textContent="وجّه الكاميرا نحو الباركود.";
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
      video.srcObject=stream;await video.play();active=true;
      const detector=new BarcodeDetector({formats:["ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf","qr_code"]});
      const scan=async()=>{
        if(!active)return;
        try{const codes=await detector.detect(video);if(codes.length){input.value=codes[0].rawValue;input.dispatchEvent(new Event("input"));stop();return;}}catch(_){}
        if(active)requestAnimationFrame(scan);
      };scan();
    }catch(error){status.textContent="تعذّر تشغيل الكاميرا. تحقق من إذن الوصول للكاميرا."; }
  });
  $("close-scanner")?.addEventListener("click",stop);
  modal?.addEventListener("click",e=>{if(e.target===modal)stop();});
  window.addEventListener("pagehide",stop);
}

function detailCell(label,value,ltr=false){
  if(value===null||value===undefined||value==="")return "";
  return `<div class="detail-cell"><span>${label}</span><strong class="${ltr?"ltr":""}">${escapeHtml(value)}</strong></div>`;
}
async function initItems(){
  requireSession();setupLogout();
  const host=$("filtered-items-grid"),heading=$("filtered-items-title"),count=$("filtered-items-count");
  let filters=[];
  try{
    filters=JSON.parse(new URLSearchParams(location.search).get("filters")||"[]");
    if(!Array.isArray(filters)||!filters.length||filters.length>4)throw new Error();
    const allowed=Object.keys(ANALYSIS_DIMENSIONS);
    if(filters.some(f=>!f||!allowed.includes(f.dimension)||typeof f.value!=="string"||!f.value.trim()))throw new Error();
  }catch(_){
    heading.textContent="تحديد غير صالح";
    host.innerHTML='<div class="empty-state">تعذّر تحديد مجموعة الأصناف المطلوبة.</div>';
    return;
  }
  heading.textContent=filters[filters.length-1].value;
  host.innerHTML='<div class="loading-card">جارٍ تحميل الأصناف...</div>';
  try{
    const result=await api("filtered_items",{filters});
    count.textContent=number(result.count)+" صنف";
    host.innerHTML=result.items.length?result.items.map(renderCard).join(""):'<div class="empty-state">لا توجد أصناف ضمن هذا التصنيف.</div>';
    host.querySelectorAll(".result-card").forEach(card=>{
      const open=()=>location.href="item.html?id="+encodeURIComponent(card.dataset.id);
      card.addEventListener("click",open);
      card.addEventListener("keydown",e=>{if(e.key==="Enter")open();});
    });
  }catch(error){
    count.textContent="";
    host.innerHTML='<div class="loading-card">'+escapeHtml(error.message)+'</div>';
  }
}

async function initItem(){
  requireSession();setupLogout();
  const id=new URLSearchParams(location.search).get("id");
  if(!id){$("item-content").innerHTML='<div class="loading-card">—</div>';return;}
  try{
    const {item}=await api("item",{id});
    const fields=[
      ["رقم الصنف",item.item_no,true],["الباركود",item.barcode,true],
      ["المجموعة",item.group_name],["الفئة",item.item_category],
      ["حالة الصنف",item.item_status],["الماركة",item.brand],["الوحدة",item.unit],
      ["الكمية",number(item.quantity)],["الكمية السالبة",number(item.negative_qty)],
      ["الكميات الداخلة",number(item.qty_in)],["الكميات الخارجة",number(item.qty_out)],
      ["تكلفة الوحدة",money(item.cost)],["إجمالي التكلفة",money(item.total_cost)],
      ["إجمالي سعر البيع",money(item.total_sale_price)],
      ["إجمالي سعر التخفيض",money(item.total_discount_price)],
      ["ترتيب الصف",item.row_no,true]
    ];
    $("item-content").innerHTML=`
      <section class="item-price-panel">
        <h1 class="item-product-name">${escapeHtml(item.item_name||"—")}</h1>
        <form id="prices-form" class="item-prices-form">
          <div class="item-prices">
            <label class="item-price-field" for="sale-price"><span>سعر البيع</span>
              <input id="sale-price" type="number" min="0" step="0.01" value="${Number(item.sale_price||0)}" required inputmode="decimal">
            </label>
            <label class="item-price-field" for="discount-price"><span>سعر التخفيض</span>
              <input id="discount-price" type="number" min="0" step="0.01" value="${Number(item.discount_price||0)}" required inputmode="decimal">
            </label>
          </div>
          <button class="item-prices-save" type="submit" id="save-prices">حفظ</button>
          <span class="save-message" id="save-message" role="status" aria-live="polite"></span>
        </form>
      </section>
      <section class="item-details-panel">
        <div class="detail-grid item-detail-table">${fields.map(f=>detailCell(f[0],f[1],f[2])).join("")}</div>
      </section>`;
    $("prices-form").addEventListener("submit",async(e)=>{
      e.preventDefault();
      const btn=$("save-prices"),msg=$("save-message");
      const salePrice=Number($("sale-price").value),discountPrice=Number($("discount-price").value);
      if(!Number.isFinite(salePrice)||salePrice<0||!Number.isFinite(discountPrice)||discountPrice<0){
        msg.textContent="تحقق من السعرين.";msg.className="save-message failed";return;
      }
      btn.disabled=true;msg.textContent="جارٍ الحفظ...";msg.className="save-message";
      try{
        const updated=await api("update_prices",{id:item.id,sale_price:salePrice,discount_price:discountPrice});
        Object.assign(item,updated.item);
        msg.textContent="تم الحفظ";msg.className="save-message saved";
        const totals={"إجمالي سعر البيع":money(item.total_sale_price),"إجمالي سعر التخفيض":money(item.total_discount_price)};
        document.querySelectorAll(".item-detail-table .detail-cell").forEach(cell=>{
          const label=cell.querySelector("span")?.textContent;
          if(totals[label])cell.querySelector("strong").textContent=totals[label];
        });
      }catch(error){msg.textContent=error.message||"تعذر الحفظ";msg.className="save-message failed";}
      btn.disabled=false;
    });
  }catch(error){$("item-content").innerHTML=`<div class="loading-card">${escapeHtml(error.message)}</div>`;}
}

const page=document.body.dataset.page;
if(page==="login")initLogin();
if(page==="dashboard")initDashboard();
if(page==="item")initItem();
if(page==="items")initItems();
