import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../../data/supabase-config.js";
import {
  isNativeApp, initLocalStock, localStockApi, replaceRemoteInventory, replaceLocalInventory,
  hasLocalInventorySnapshot, getLocalSyncStatus,
  syncLocalStockFromServer, syncLocalChangesToServer,
  upsertRemoteItem, saveNativeSession,
  restoreNativeSession, clearNativeSession
} from "./local-stock.js";

const API = SUPABASE_URL + "/functions/v1/stock-api";
const $ = (id) => document.getElementById(id);
const money = (v) => new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(Number(v||0)) + " ر.ي";
const number = (v) => new Intl.NumberFormat("en-US",{maximumFractionDigits:0}).format(Number(v||0));
const token = () => sessionStorage.getItem("stock_session") || localStorage.getItem("stock_session") || "";

async function remoteApi(action, payload = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(API, {
      method:"POST",
      headers:{"Content-Type":"application/json","apikey":SUPABASE_PUBLISHABLE_KEY,...(token()?{"Authorization":"Bearer "+token()}:{})},
      body:JSON.stringify({action,...payload}),
      signal:controller.signal
    });
    const data = await response.json().catch(()=>({error:"تعذّر قراءة استجابة الخادم."}));
    if (!response.ok) {
      if (response.status === 401 && action !== "login") {
        sessionStorage.removeItem("stock_session");
        sessionStorage.removeItem("stock_is_admin");
        localStorage.removeItem("stock_session");
        localStorage.removeItem("stock_is_admin");
        clearNativeSession().catch(()=>{});
        location.href = "index.html";
      }
      throw new Error(data.error || "حدث خطأ غير متوقع.");
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}
const LOCAL_ACTIONS = new Set(["search","summary","analysis","filtered_items","filter_options","item"]);
async function api(action, payload = {}) {
  if (isNativeApp && action === "import_inventory") {
    if (!navigator.onLine) {
      const local = await replaceLocalInventory(payload.rows || []);
      return { local_only: true, result: { imported_count: local.count, batch_id: null } };
    }
    const status = await getLocalSyncStatus().catch(() => null);
    if (status && (status.pendingFullImport || status.pendingCount > 0)) {
      throw new Error("توجد تعديلات محلية غير مزامنة. استخدم «مزامنة إلى السيرفر» أولاً.");
    }
    const remote = await remoteApi(action, payload);
    try {
      const snapshot = await remoteApi("inventory_snapshot");
      if (Array.isArray(snapshot.items) && snapshot.items.length === Number(snapshot.count)) {
        await replaceRemoteInventory(snapshot.items);
      }
    } catch (error) {
      console.warn("Import succeeded remotely; local refresh can be done manually:", error);
      remote.local_refresh_pending = true;
    }
    return remote;
  }

  if (isNativeApp && action === "update_prices") {
    if (!navigator.onLine) {
      await initLocalStock();
      return localStockApi(action, payload);
    }
    try {
      const status = await getLocalSyncStatus();
      if (status.pendingFullImport || status.pendingCount > 0) {
        throw new Error("توجد تعديلات محلية غير مزامنة. استخدم «مزامنة إلى السيرفر» أولاً.");
      }
    } catch (error) {
      if (String(error.message || "").includes("توجد تعديلات محلية")) throw error;
      console.warn("Could not inspect local pending changes; saving price online:", error);
    }
    const remote = await remoteApi(action, payload);
    if (remote.item) {
      try { await upsertRemoteItem(remote.item); }
      catch (error) { console.warn("Could not refresh local price copy:", error); }
    }
    return remote;
  }

  // Once the user has explicitly downloaded a complete snapshot, SQLite
  // becomes the fast read source until the next manual "from server" action.
  if (isNativeApp && LOCAL_ACTIONS.has(action)) {
    try {
      if (await hasLocalInventorySnapshot()) return await localStockApi(action, payload);
    } catch (localError) {
      console.warn("Local inventory snapshot unavailable:", localError);
    }
    if (!navigator.onLine) {
      throw new Error("لا توجد نسخة محلية مكتملة. اتصل بالإنترنت ثم استخدم «مزامنة من السيرفر».");
    }
  }

  try {
    return await remoteApi(action, payload);
  } catch (error) {
    if (isNativeApp && LOCAL_ACTIONS.has(action)) {
      try {
        await initLocalStock();
        const count = await getLocalInventoryCount();
        if (count > 0) return await localStockApi(action, payload);
      } catch (localError) {
        console.warn("Local stock fallback unavailable:", localError);
      }
    }
    throw error;
  }
}
async function prepareNativeStock() {
  if (!isNativeApp) return false;
  try {
    await initLocalStock();
    return true;
  } catch (error) {
    console.warn("Native local inventory unavailable:", error);
    return false;
  }
}

function requireSession(){
  if(!token()) location.replace("index.html");
}
function setupLogout(){
  const btn=$("logout-btn");
  if(btn) btn.addEventListener("click",()=>{
    // Start server-side invalidation, but never let network or native
    // Preferences delays prevent the user from leaving the dashboard.
    api("logout").catch(error=>console.warn("Server logout deferred:",error));
    sessionStorage.removeItem("stock_session");
    sessionStorage.removeItem("stock_is_admin");
    localStorage.removeItem("stock_session");
    localStorage.removeItem("stock_is_admin");
    clearNativeSession().catch(error=>console.warn("Native session cleanup deferred:",error));
    location.replace("index.html");
  });
}

async function initLogin(){
  const form=$("login-form");
  const button=$("login-btn");
  const errorBox=$("login-error");

  // Bind login immediately; native preference restoration must never block the form.
  $("toggle-password")?.addEventListener("click",()=>{
    const password=$("password");
    password.type=password.type==="password"?"text":"password";
  });

  form?.addEventListener("submit",async(event)=>{
    event.preventDefault();
    if(!button||button.disabled)return;
    const password=$("password")?.value||"";
    button.disabled=true;
    button.textContent="جارٍ التحقق...";
    if(errorBox)errorBox.textContent="";
    try{
      const result=await api("login",{password});
      sessionStorage.setItem("stock_session",result.token);
      sessionStorage.setItem("stock_is_admin",result.is_admin?"1":"0");
      localStorage.setItem("stock_session",result.token);
      // Browser storage is the immediate login source. Do not wait for the
      // native Preferences bridge before entering the dashboard.
      if(isNativeApp){
        saveNativeSession(result.token,result.expires_at,result.is_admin)
          .catch(storageError=>console.warn("Native session backup unavailable:",storageError));
      }
      location.replace("dashboard.html");
    }catch(error){
      if(errorBox)errorBox.textContent=error.message||"تعذر تسجيل الدخول.";
      button.disabled=false;
      button.textContent="دخول";
    }
  });

  // A failed or unavailable native Preferences plugin must not prevent login.
  try{
    await restoreNativeSession();
  }catch(storageError){
    console.warn("Could not restore native session; continuing with web storage:",storageError);
  }

  if(token())location.replace("dashboard.html");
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
async function initManualSyncControls() {
  if (!isNativeApp) return;
  const panel = $("sync-controls");
  const fromButton = $("sync-from-server");
  const toButton = $("sync-to-server");
  const statusText = $("sync-status");
  if (!panel || !fromButton || !toButton || !statusText) return;
  panel.classList.remove("hidden");

  const refreshStatus = async () => {
    try {
      const state = await getLocalSyncStatus();
      if (state.pendingFullImport) {
        statusText.textContent = "يوجد استيراد محلي ينتظر الإرسال إلى السيرفر.";
      } else if (state.needsRefresh) {
        statusText.textContent = "تم الإرسال إلى السيرفر. استخدم «مزامنة من السيرفر» لتحديث أرقام الأصناف المحلية.";
      } else if (state.pendingCount) {
        statusText.textContent = "تعديلات محلية غير مزامنة: " + number(state.pendingCount);
      } else if (state.count) {
        statusText.textContent = "النسخة المحلية: " + number(state.count) + " صنف — لا توجد تعديلات معلقة.";
      } else {
        statusText.textContent = "لا توجد نسخة محلية. استخدم «مزامنة من السيرفر».";
      }
    } catch (error) {
      statusText.textContent = "تعذّر قراءة حالة SQLite.";
      console.warn("Local sync status unavailable:", error);
    }
  };

  const run = async (button, operation, successMessage) => {
    if (button.disabled) return;
    if (!navigator.onLine) {
      statusText.textContent = "لا يوجد اتصال بالإنترنت.";
      return;
    }
    fromButton.disabled = true;
    toButton.disabled = true;
    fromButton.textContent = "جارٍ التنفيذ...";
    toButton.textContent = "جارٍ التنفيذ...";
    statusText.textContent = "جارٍ تنفيذ المزامنة. لا تغلق التطبيق...";
    try {
      const result = await operation();
      if (result.fullImport) {
        statusText.textContent = "تم إرسال " + number(result.count) + " صنف إلى السيرفر." +
          (result.batchId ? " رقم النسخة الاحتياطية: " + result.batchId : "") +
          (result.refreshed ? " وتم تحديث SQLite." : " حدّث النسخة المحلية من السيرفر عند الحاجة.");
      } else if (typeof result.synced === "number") {
        statusText.textContent = result.synced
          ? "تم إرسال " + number(result.synced) + " تعديل إلى السيرفر."
          : "لا توجد تعديلات محلية لإرسالها.";
      } else {
        statusText.textContent = successMessage(result);
      }
      await refreshStatus();
      if (result.fullImport) {
        statusText.textContent = "تم إرسال " + number(result.count) + " صنف إلى السيرفر." +
          (result.batchId ? " النسخة الاحتياطية: " + result.batchId + "." : ".") +
          (result.refreshed ? " تم تحديث SQLite أيضاً." : " اضغط «مزامنة من السيرفر» لتحديث SQLite.");
      } else if (button === fromButton) {
        statusText.textContent = "تم تنزيل " + number(result.count) + " صنف من السيرفر إلى SQLite.";
      } else if (result.synced > 0) {
        statusText.textContent = "تم إرسال " + number(result.synced) + " تعديل إلى السيرفر.";
      }
    } catch (error) {
      statusText.textContent = error.message || "فشلت المزامنة.";
    } finally {
      fromButton.disabled = false;
      toButton.disabled = false;
      fromButton.textContent = "مزامنة من السيرفر";
      toButton.textContent = "مزامنة إلى السيرفر";
    }
  };

  fromButton.addEventListener("click", () => run(
    fromButton,
    () => syncLocalStockFromServer(remoteApi),
    result => "تم تنزيل " + number(result.count) + " صنف من السيرفر إلى SQLite."
  ));
  toButton.addEventListener("click", () => run(
    toButton,
    () => syncLocalChangesToServer(remoteApi),
    () => "اكتملت المزامنة إلى السيرفر."
  ));
  await refreshStatus();
}

async function initDashboard(){
  // Bind every dashboard control before any asynchronous native or network work.
  setupLogout();
  setupAnalysisControls();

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
  input?.addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(search,250);});
  initScanner(input);

  // A token written by the login page is already available in browser storage.
  // Only attempt Preferences restoration when no browser token exists, and cap
  // the wait so a stalled native bridge cannot freeze the dashboard.
  if(!token()){
    try{
      await Promise.race([
        restoreNativeSession(),
        new Promise(resolve=>setTimeout(resolve,3000))
      ]);
    }catch(error){
      console.warn("Native session restore unavailable:",error);
    }
  }
  if(!token()){
    requireSession();
    return;
  }

  // Admin visibility is independent of inventory rendering; do not make the
  // first data requests wait for this extra network round-trip.
  const settingsButton = $("settings-link");
  if (settingsButton) {
    settingsButton.classList.toggle("hidden", sessionStorage.getItem("stock_is_admin") !== "1");
  }
  if (navigator.onLine) {
    api("admin_status").then(access => {
      sessionStorage.setItem("stock_is_admin", access.is_admin ? "1" : "0");
      if (settingsButton) settingsButton.classList.toggle("hidden", !access.is_admin);
    }).catch(error => console.warn("Could not verify admin access:", error));
  }

  prepareNativeStock().then(() => initManualSyncControls())
    .catch(error => console.warn("Native stock preparation deferred:", error));

  // Load inventory and analysis independently; a slow summary must not block controls.
  loadAnalysis();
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
  }catch(error){
    $("stats-grid").innerHTML='<div class="loading-card">'+escapeHtml(error.message)+'</div>';
  }
}
function showToast(message){
  let toast=$("stock-toast");
  if(!toast){
    toast=document.createElement("div");
    toast.id="stock-toast";
    toast.className="stock-toast";
    toast.setAttribute("role","status");
    toast.setAttribute("aria-live","polite");
    document.body.appendChild(toast);
  }
  clearTimeout(showToast.timer);
  toast.textContent=message;
  toast.classList.add("visible");
  showToast.timer=setTimeout(()=>toast.classList.remove("visible"),3000);
}
function initScanner(input){
  const modal=$("scanner-modal"),video=$("scanner-video");
  let stream=null,active=false,reader=null,readerControls=null;
  const stop=()=>{
    active=false;
    try{readerControls?.stop();}catch(_){}
    readerControls=null;
    try{reader?.reset();}catch(_){}
    reader=null;
    if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}
    if(video)video.srcObject=null;
    modal?.classList.add("hidden");
  };
  $("camera-btn")?.addEventListener("click",async()=>{
    modal.classList.remove("hidden");
    try{
      if("BarcodeDetector" in window){
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
        video.srcObject=stream;
        await video.play();
        active=true;
        const detector=new BarcodeDetector({formats:["ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf","qr_code"]});
        const scan=async()=>{
          if(!active)return;
          try{
            const codes=await detector.detect(video);
            if(codes.length){
              input.value=codes[0].rawValue;
              input.dispatchEvent(new Event("input"));
              stop();
              return;
            }
          }catch(_){}
          if(active)requestAnimationFrame(scan);
        };
        scan();
      }else{
        const {BrowserMultiFormatReader}=await import("@zxing/browser");
        reader=new BrowserMultiFormatReader();
        active=true;
        readerControls=await reader.decodeFromVideoDevice(undefined,video,(result)=>{
          if(!active||!result)return;
          input.value=result.getText();
          input.dispatchEvent(new Event("input"));
          stop();
        });
      }
    }catch(error){
      console.error("Barcode scanner failed:",error);
      active=false;
      try{readerControls?.stop();}catch(_){}
      try{reader?.reset();}catch(_){}
      reader=null;
      if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}
      if(video)video.srcObject=null;
      modal?.classList.add("hidden");
      showToast(error?.name==="NotAllowedError"||error?.name==="PermissionDeniedError"
        ?"إذن الكاميرا غير متاح. تحقّق من صلاحية الكاميرا للتطبيق."
        :"تعذّر تشغيل الكاميرا. حاول مرة أخرى.");
    }
  });
  $("close-scanner")?.addEventListener("click",stop);
  modal?.addEventListener("click",e=>{if(e.target===modal)stop();});
  window.addEventListener("pagehide",stop);
}
function detailCell(label,value,ltr=false){
  if(value===null||value===undefined||value==="")return "";
  return `<div class="detail-cell"><span>${label}</span><strong class="${ltr?"ltr":""}">${escapeHtml(value)}</strong></div>`;
}
async function ensurePageSession(){
  if(!token()){
    try{
      await Promise.race([
        restoreNativeSession(),
        new Promise(resolve=>setTimeout(resolve,3000))
      ]);
    }catch(error){
      console.warn("Native session restore unavailable:",error);
    }
  }
  if(!token()){
    requireSession();
    return false;
  }
  return true;
}
async function initItems(){
  setupLogout();
  if(!await ensurePageSession())return;
  prepareNativeStock().catch(error=>console.warn("Native stock preparation deferred:",error));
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
  setupLogout();
  if(!await ensurePageSession())return;
  prepareNativeStock().catch(error=>console.warn("Native stock preparation deferred:",error));
  const id=new URLSearchParams(location.search).get("id");
  if(!id){$("item-content").innerHTML='<div class="empty-state">لم يتم تحديد الصنف المطلوب.</div>';return;}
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
        msg.textContent=updated.pending_sync?"تم الحفظ محلياً، وستتم المزامنة عند عودة الاتصال.":"تم الحفظ";msg.className="save-message saved";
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
let importWorkbook=null,importHeaders=[],importData=[],importMapping={};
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
 if(button){button.disabled=!importData.length||missing.length>0;}
 const status=$("mapping-status");
 if(status)status.textContent=missing.length?"اربط الحقول المطلوبة: "+missing.map(k=>IMPORT_TARGETS.find(x=>x[0]===k)[1]).join("، "):"تم ربط الحقول المطلوبة. راجع المعاينة قبل الاستيراد.";
}
function loadImportSheet(sheetName){
 if(!importWorkbook||!sheetName)return;
 const sheet=importWorkbook.Sheets[sheetName];
 const matrix=XLSX.utils.sheet_to_json(sheet,{header:1,defval:"",raw:false});
 if(matrix.length<2){importHeaders=[];importData=[];importMessage("الورقة لا تحتوي على صف عناوين وبيانات.","error");renderImportPreview();return;}
 importHeaders=matrix[0].map((v,i)=>String(v??"").trim()||("عمود "+(i+1)));
 importData=matrix.slice(1).filter(row=>row.some(v=>String(v??"").trim()!==""));
 importMapping={};
 renderImportPreview();
 importMessage("");
}
async function initSettings(){
 // Do not let a stalled Capacitor Preferences bridge prevent the import UI
 // from being initialized. Login already stores the session in browser storage.
 if(!token()){
  try{
   await Promise.race([
    restoreNativeSession(),
    new Promise(resolve=>setTimeout(resolve,3000))
   ]);
  }catch(error){
   console.warn("Native session restore unavailable on settings:",error);
  }
 }
 requireSession();
 if(!token())return;
 if(navigator.onLine){
  try{
   const access=await api("admin_status");
   sessionStorage.setItem("stock_is_admin",access.is_admin?"1":"0");
   if(!access.is_admin){location.replace("dashboard.html");return;}
  }catch(error){
   importMessage(error.message||"تعذر التحقق من صلاحية المدير. تحقق من الاتصال ثم أعد المحاولة.","error");
   return;
  }
 }else if(sessionStorage.getItem("stock_is_admin")!=="1"){
  importMessage("يلزم التحقق من صلاحية المدير عند الاتصال بالإنترنت قبل الاستيراد دون اتصال.","error");
  return;
 }
 const fileInput=$("excel-file");
 fileInput?.addEventListener("change",async()=>{
  const file=fileInput.files?.[0];if(!file)return;
  $("selected-file-name").textContent=file.name;
  $("import-file-info").classList.remove("hidden");
  importMessage("جارٍ قراءة الملف...");
  try{
   if(file.size>15*1024*1024)throw new Error("حجم الملف يتجاوز 15 ميجابايت.");
   const fileBuffer=typeof file.arrayBuffer==="function"
    ?await file.arrayBuffer()
    :await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error||new Error("تعذرت قراءة الملف من الجهاز."));
      reader.readAsArrayBuffer(file);
    });
   const XLSX=await import("xlsx");
   importWorkbook=XLSX.read(fileBuffer,{type:"array",cellDates:false});
   const select=$("worksheet-select");
   select.innerHTML=importWorkbook.SheetNames.map(name=>'<option value="'+escapeHtml(name)+'">'+escapeHtml(name)+'</option>').join("");
   $("worksheet-wrap").classList.remove("hidden");
   loadImportSheet(select.value);
  }catch(error){importWorkbook=null;importMessage(error.message||"تعذرت قراءة الملف.","error");}
 });
 $("worksheet-select")?.addEventListener("change",e=>loadImportSheet(e.target.value));
 $("confirm-import")?.addEventListener("click",async()=>{
  if(!importData.length)return;
  const missing=REQUIRED_IMPORT.filter(key=>!Object.values(importMapping).includes(key));
  if(missing.length){importMessage("أكمل ربط الحقول المطلوبة أولاً.","error");return;}
  const rows=importData.map((source,index)=>{
   const target={};
   Object.entries(importMapping).forEach(([sourceIndex,key])=>{
    let value=String(source[Number(sourceIndex)]??"").trim();
    if(NUMERIC_IMPORT.has(key))value=value.replace(/[٬,\s]/g,"").replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٫]/g,".");
    if(value!=="")target[key]=value;
   });
   target.row_no=target.row_no||String(index+1);
   return target;
  });
  const invalid=rows.filter(row=>REQUIRED_IMPORT.some(key=>!String(row[key]??"").trim()));
  if(invalid.length){importMessage("يوجد "+invalid.length+" صفاً ينقصه أحد الحقول المطلوبة. صحح الملف ثم أعد اختياره.","error");return;}
  if(!isNativeApp && !navigator.onLine){
   importMessage("الاستيراد دون اتصال متاح داخل تطبيق Android فقط.","error");
   return;
  }
  const offlineNative = isNativeApp && !navigator.onLine;
  const confirmText = offlineNative
   ? "سيتم استبدال نسخة SQLite المحلية فقط بعد تأكيدك. لن تتغير بيانات السيرفر الآن. عند الاتصال يمكنك إرسالها بزر «مزامنة إلى السيرفر». عدد الصفوف: "+rows.length+". هل تريد المتابعة؟"
   : (isNativeApp
      ? "سيتم استبدال جميع بيانات جدول 2026 على السيرفر بعد حفظ نسخة احتياطية تلقائياً، ثم تحديث SQLite في التطبيق. عدد الصفوف: "+rows.length+". هل تريد المتابعة؟"
      : "سيتم استبدال جميع بيانات جدول 2026 على السيرفر بعد حفظ نسخة احتياطية تلقائياً. عدد الصفوف: "+rows.length+". هل تريد المتابعة؟");
  if(!confirm(confirmText))return;
  const button=$("confirm-import");button.disabled=true;button.textContent="جارٍ الاستيراد...";
  importMessage(offlineNative ? "جارٍ استيراد الملف إلى SQLite..." : "جارٍ استيراد الملف إلى السيرفر...");
  try{
   const result=await api("import_inventory",{rows});
   const imported=number(result.result.imported_count);
   if(result.local_only){
    importMessage("تم استيراد "+imported+" صنف إلى SQLite فقط. لم تتغير بيانات السيرفر. عند توفر الإنترنت استخدم «مزامنة إلى السيرفر».","success");
   }else{
    importMessage("تم استيراد "+imported+" صنف إلى السيرفر وحفظ النسخة الاحتياطية."+ (result.local_refresh_pending ? " تعذر تحديث SQLite؛ استخدم «مزامنة من السيرفر»." : " وتم تحديث SQLite."),"success");
   }
   $("import-result").classList.remove("hidden");
   $("import-result-count").textContent=imported;
   $("import-backup-id").textContent=result.result.batch_id || "استيراد محلي — لم تُنشأ نسخة على السيرفر";
  }catch(error){importMessage(error.message||"فشل الاستيراد. لم تُعتمد العملية.","error");}
  finally{button.textContent="استيراد البيانات";updateImportReadiness();}
 });
}

const page=document.body.dataset.page;
if(isNativeApp){
  import("@capacitor/app").then(({ App }) => {
    App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) window.history.back();
      else if (page !== "dashboard" && page !== "login") location.href = "dashboard.html";
      else App.exitApp();
    });
  }).catch(error => console.warn("Native back handler unavailable:", error));
}
if(page==="login")initLogin();
if(page==="dashboard")initDashboard();
if(page==="settings")initSettings();
if(page==="item")initItem();
if(page==="items")initItems();
