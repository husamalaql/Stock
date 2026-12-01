import seedData from "../../data/local-seed.json";
const DB_NAME="stock_local",DB_VERSION=1,SESSION_TIMEOUT_MS=300000;
const COLUMNS=["id","row_no","group_name","barcode","item_no","item_name","unit","quantity","cost","total_cost","sale_price","total_sale_price","brand","negative_qty","qty_in","qty_out","discount_price","total_discount_price","item_category","item_status"];
const NUMERIC=new Set(["id","row_no","quantity","cost","total_cost","sale_price","total_sale_price","negative_qty","qty_in","qty_out","discount_price","total_discount_price"]);
const DIMENSIONS=["item_category","group_name","brand","item_status"];
let sqlite,db,initPromise,bcryptPromise;
export const isNativeApp=!!(window.Capacitor?.isNativePlatform?.()||window.Capacitor?.getPlatform?.()==="android");
async function bcrypt(){if(!bcryptPromise)bcryptPromise=import("bcryptjs").then(m=>m.default||m);return bcryptPromise;}
export async function initLocalStock(){
 if(!isNativeApp)throw new Error("يجب تشغيل Stock داخل تطبيق Android لاستخدام قاعدة SQLite المحلية.");
 if(db)return true;if(initPromise)return initPromise;
 initPromise=(async()=>{
  const {CapacitorSQLite,SQLiteConnection}=await import("@capacitor-community/sqlite");
  sqlite=new SQLiteConnection(CapacitorSQLite);
  const consistency=await sqlite.checkConnectionsConsistency(),connected=(await sqlite.isConnection(DB_NAME,false)).result;
  db=consistency.result&&connected?await sqlite.retrieveConnection(DB_NAME,false):await sqlite.createConnection(DB_NAME,false,"no-encryption",DB_VERSION,false);
  await db.open();
  // Create each object separately: SQLite execute may stop after the first statement on some native plugin versions.
  const schemaStatements=[
   "CREATE TABLE IF NOT EXISTS stock_items (id INTEGER PRIMARY KEY NOT NULL,row_no INTEGER,group_name TEXT,barcode TEXT,item_no TEXT,item_name TEXT,unit TEXT,quantity REAL,cost REAL,total_cost REAL,sale_price REAL,total_sale_price REAL,brand TEXT,negative_qty REAL,qty_in REAL,qty_out REAL,discount_price REAL,total_discount_price REAL,item_category TEXT,item_status TEXT)",
   "CREATE TABLE IF NOT EXISTS users (user_id INTEGER PRIMARY KEY NOT NULL,username TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,user_status INTEGER NOT NULL DEFAULT 1,is_admin INTEGER NOT NULL DEFAULT 0)",
   "CREATE TABLE IF NOT EXISTS pass_log (id INTEGER PRIMARY KEY NOT NULL,user_id INTEGER NOT NULL,login_date TEXT NOT NULL,login_time TEXT NOT NULL)",
   "CREATE TABLE IF NOT EXISTS app_sessions (session_id TEXT PRIMARY KEY NOT NULL,user_id INTEGER NOT NULL,created_at TEXT NOT NULL,last_activity TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1)",
   "CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL)",
   "CREATE INDEX IF NOT EXISTS idx_stock_barcode ON stock_items(barcode)",
   "CREATE INDEX IF NOT EXISTS idx_stock_item_no ON stock_items(item_no)",
   "CREATE INDEX IF NOT EXISTS idx_stock_item_name ON stock_items(item_name)",
   "CREATE INDEX IF NOT EXISTS idx_pass_log_user ON pass_log(user_id)"
  ];
  for(const statement of schemaStatements) await db.execute(statement);
  // Verify metadata table exists before checking or importing the initial seed.
  const metaCheck=await rows("SELECT name FROM sqlite_master WHERE type='table' AND name='app_meta'");
  if(!metaCheck.length) throw new Error("تعذر إنشاء جدول بيانات التطبيق app_meta في SQLite.");
  const info=await rows("PRAGMA table_info(stock_items)");
  if(info.some(c=>c.name==="pending_sync"||c.name==="local_updated_at")){
   await db.execute("CREATE TABLE stock_items_clean (id INTEGER PRIMARY KEY NOT NULL,row_no INTEGER,group_name TEXT,barcode TEXT,item_no TEXT,item_name TEXT,unit TEXT,quantity REAL,cost REAL,total_cost REAL,sale_price REAL,total_sale_price REAL,brand TEXT,negative_qty REAL,qty_in REAL,qty_out REAL,discount_price REAL,total_discount_price REAL,item_category TEXT,item_status TEXT);" +
    "INSERT INTO stock_items_clean ("+COLUMNS.join(",")+") SELECT "+COLUMNS.join(",")+" FROM stock_items;DROP TABLE stock_items;ALTER TABLE stock_items_clean RENAME TO stock_items;" +
    "CREATE INDEX IF NOT EXISTS idx_stock_barcode ON stock_items(barcode);CREATE INDEX IF NOT EXISTS idx_stock_item_no ON stock_items(item_no);CREATE INDEX IF NOT EXISTS idx_stock_item_name ON stock_items(item_name);");
  }
  await seedInitialData();
  await ensureSingleUser();
  return true;
 })().catch(e=>{db=null;throw e;}).finally(()=>{initPromise=null;});
 return initPromise;
}
async function rows(sql,values=[]){const r=await db.query(sql,values);return r.values||[];}
async function run(sql,values=[]){return db.run(sql,values);}
function cleanItem(item,index=0){
 const x={};for(const k of COLUMNS){let v=item[k]??null;if(NUMERIC.has(k)&&v!==null&&v!=="")v=Number(v);x[k]=v;}
 if(!(Number(x.id)>0))x.id=index+1;x.row_no=Number(x.row_no)||index+1;
 x.quantity=Number(x.quantity||0);x.cost=Number(x.cost||0);x.sale_price=Number(x.sale_price||0);x.discount_price=Number(x.discount_price||0);
 x.total_cost=item.total_cost==null||item.total_cost===""?x.cost*x.quantity:Number(item.total_cost||0);
 x.total_sale_price=item.total_sale_price==null||item.total_sale_price===""?x.sale_price*x.quantity:Number(item.total_sale_price||0);
 x.total_discount_price=item.total_discount_price==null||item.total_discount_price===""?x.discount_price*x.quantity:Number(item.total_discount_price||0);
 return x;
}
const UPSERT="INSERT INTO stock_items ("+COLUMNS.join(",")+") VALUES ("+COLUMNS.map(()=>"?").join(",")+") ON CONFLICT(id) DO UPDATE SET "+COLUMNS.filter(k=>k!=="id").map(k=>k+"=excluded."+k).join(",");
function valuesOf(item){return COLUMNS.map(k=>item[k]??null);}
async function writeInventory(items){
 await db.beginTransaction();
 try{
  await db.run("DELETE FROM stock_items",[],false);
  for(let i=0;i<items.length;i+=150)await db.executeSet(items.slice(i,i+150).map((x,j)=>({statement:UPSERT,values:valuesOf(cleanItem(x,i+j))})),false);
  await db.commitTransaction();
 }catch(e){try{await db.rollbackTransaction();}catch(_){}throw e;}
 return items.length;
}
async function seedInitialData(){
 if((await rows("SELECT value FROM app_meta WHERE key='initial_seed_v1' LIMIT 1")).length)return;
 const inventoryCount=Number((await rows("SELECT COUNT(*) AS count FROM stock_items"))[0]?.count||0);
 const usersCount=Number((await rows("SELECT COUNT(*) AS count FROM users"))[0]?.count||0);
 const logsCount=Number((await rows("SELECT COUNT(*) AS count FROM pass_log"))[0]?.count||0);
 if(!inventoryCount&&seedData.inventory?.length)await writeInventory(seedData.inventory);
 if(!usersCount&&seedData.users?.length)await db.executeSet(seedData.users.map(u=>({statement:"INSERT OR IGNORE INTO users (user_id,username,password_hash,user_status,is_admin) VALUES (?,?,?,?,?)",values:[Number(u.user_id),String(u.username),String(u.password_hash),u.user_status?1:0,u.is_admin?1:0]})),true);
 if(!logsCount&&seedData.loginLogs?.length)await db.executeSet(seedData.loginLogs.map(l=>({statement:"INSERT OR IGNORE INTO pass_log (id,user_id,login_date,login_time) VALUES (?,?,?,?)",values:[Number(l.id),Number(l.user_id),String(l.login_date),String(l.login_time)]})),true);
 await run("INSERT OR REPLACE INTO app_meta (key,value) VALUES ('initial_seed_v1',?)",[String(seedData.exportedAt||"imported")]);
}

async function ensureSingleUser(){
 const marker=(await rows("SELECT value FROM app_meta WHERE key='single_user_v1' LIMIT 1"))[0];
 if(marker)return;
 const lib=await bcrypt();
 const hash=await lib.hash("1234",12);
 // SQLite may still report a transaction opened by seed/import initialization.
 // Reuse it instead of starting a nested transaction.
 const transactionState=await db.isTransactionActive();
 const alreadyActive=!!transactionState?.result;
 if(!alreadyActive)await db.beginTransaction();
 try{
  await db.run("UPDATE pass_log SET user_id=1",[],false);
  await db.run("DELETE FROM app_sessions",[],false);
  await db.run("INSERT OR REPLACE INTO users (user_id,username,password_hash,user_status,is_admin) VALUES (1,'stock',?,1,1)",[hash],false);
  await db.run("DELETE FROM users WHERE user_id<>1",[],false);
  await db.run("INSERT OR REPLACE INTO app_meta (key,value) VALUES ('single_user_v1','1')",[],false);
  await db.commitTransaction();
 }catch(error){try{if((await db.isTransactionActive())?.result)await db.rollbackTransaction();}catch(_){}throw error;}
}

function adenDateParts(){
 const n=new Date();
 return {date:new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Aden",year:"numeric",month:"2-digit",day:"2-digit"}).format(n),
 time:new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Aden",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(n)};
}
function makeSessionId(){const b=new Uint8Array(32);crypto.getRandomValues(b);return Array.from(b).map(x=>x.toString(16).padStart(2,"0")).join("");}
async function sessionUser(id,touch=false){
 if(!id)return null;
 const s=(await rows("SELECT s.session_id,s.user_id,s.last_activity,u.username,u.user_status,u.is_admin FROM app_sessions s JOIN users u ON u.user_id=s.user_id WHERE s.session_id=? AND s.active=1 LIMIT 1",[id]))[0];
 if(!s||!Number(s.user_status)){await run("DELETE FROM app_sessions WHERE session_id=?",[id]);return null;}
 const elapsed=Date.now()-Date.parse(s.last_activity);
 if(!Number.isFinite(elapsed)||elapsed>=SESSION_TIMEOUT_MS){await run("DELETE FROM app_sessions WHERE session_id=?",[id]);return null;}
 if(touch)await run("UPDATE app_sessions SET last_activity=? WHERE session_id=?",[new Date().toISOString(),id]);
 return s;
}
async function login(password){
 const entered=String(password||"");
 const pref=(await rows("SELECT value FROM app_meta WHERE key='passwordless_login' LIMIT 1"))[0];
 const passwordless=pref?.value==="1";
 if(!passwordless&&(!entered||entered.length>256))throw new Error("أدخل كلمة المرور.");
 const active=await rows("SELECT user_id,username,password_hash,user_status,is_admin FROM users WHERE user_status=1"),lib=passwordless?null:await bcrypt(),matches=[];
 if(passwordless){
  if(active.length===1)matches.push(active[0]);
 }else{
  for(const u of active)if(await lib.compare(entered,u.password_hash))matches.push(u);
 }
 if(matches.length!==1)throw new Error(passwordless?"تعذر الدخول دون كلمة مرور.":"كلمة المرور غير صحيحة أو الحساب غير مفعّل.");
 const u=matches[0],id=makeSessionId(),now=new Date().toISOString();
 await run("INSERT INTO app_sessions (session_id,user_id,created_at,last_activity,active) VALUES (?,?,?,?,1)",[id,Number(u.user_id),now,now]);
 const dt=adenDateParts();await run("INSERT INTO pass_log (user_id,login_date,login_time) VALUES (?,?,?)",[Number(u.user_id),dt.date,dt.time]);
 return {token:id,is_admin:!!Number(u.is_admin),expires_at:new Date(Date.now()+SESSION_TIMEOUT_MS).toISOString()};
}
function sumItems(items){
 const r={items:items.length,quantity:0,qty_in:0,qty_out:0,negative_qty:0,total_cost:0,total_sale_price:0,total_discount_price:0};
 for(const x of items)for(const k of ["quantity","qty_in","qty_out","negative_qty","total_cost","total_sale_price","total_discount_price"])r[k]+=Number(x[k]||0);
 for(const k of ["total_cost","total_sale_price","total_discount_price"])r[k]=Math.round(r[k]*100)/100;return r;
}
function dimValue(x,d){const v=String(x[d]??"").trim();return v||(d==="item_category"?"غير مصنف":"غير محدد");}
function applyFilters(items,filters=[]){return items.filter(x=>filters.every(f=>dimValue(x,f.dimension)===f.value));}
function validFilters(fs){return Array.isArray(fs)&&fs.length<=4&&fs.every((f,i)=>f&&DIMENSIONS.includes(f.dimension)&&typeof f.value==="string"&&f.value.trim()&&fs.findIndex(x=>x.dimension===f.dimension)===i);}
function aggregate(items,dims){
 const groups=new Map();for(const x of items){const vs=dims.map(d=>dimValue(x,d)),k=JSON.stringify(vs);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(x);}
 const nodes=Array.from(groups.entries()).map(([k,g])=>{const vs=JSON.parse(k);return {name:vs.join(" "),filters:dims.map((dimension,i)=>({dimension,value:vs[i]})),...sumItems(g)};}).sort((a,b)=>b.quantity-a.quantity||a.name.localeCompare(b.name,"ar"));
 return {dimensions:dims,nodes,overall:sumItems(items),count:items.length};
}
async function allItems(){return rows("SELECT * FROM stock_items ORDER BY row_no,id");}
export async function replaceLocalInventory(items){
 await initLocalStock();if(!Array.isArray(items)||!items.length||items.length>10000)throw new Error("عدد صفوف الاستيراد غير صالح.");
 return {count:await writeInventory(items.map((x,i)=>cleanItem(x,i)))};
}
export async function localStockApi(action,payload={}){
 await initLocalStock();const sid=String(payload.sessionId||"");
 if(action==="get_login_settings"){
  const setting=(await rows("SELECT value FROM app_meta WHERE key='passwordless_login' LIMIT 1"))[0];
  return {passwordless:setting?.value==="1"};
 }
 if(action==="login")return login(payload.password);
 if(action==="logout"){if(sid)await run("DELETE FROM app_sessions WHERE session_id=?",[sid]);return {ok:true};}
 if(action==="session_status"||action==="admin_status"){
  const u=await sessionUser(sid,false);if(!u){if(action==="session_status")return {valid:false};throw new Error("انتهت الجلسة. سجّل الدخول مجدداً.");}
  return action==="session_status"?{valid:true,is_admin:!!Number(u.is_admin)}:{is_admin:!!Number(u.is_admin)};
 }
 if(action==="touch_session"){const u=await sessionUser(sid,true);return {valid:!!u,is_admin:!!Number(u?.is_admin||0)};}
 const user=await sessionUser(sid,false);if(!user)throw new Error("انتهت الجلسة. سجّل الدخول مجدداً.");
 if(action==="set_login_settings"){
  const enabled=payload.passwordless? "1":"0";
  await run("INSERT OR REPLACE INTO app_meta (key,value) VALUES ('passwordless_login',?)",[enabled]);
  return {passwordless:enabled==="1"};
 }
 if(action==="import_inventory"){const r=await replaceLocalInventory(payload.rows||[]);return {result:{imported_count:r.count}};}
 if(action==="export_inventory")return {items:await allItems()};
 if(action==="change_password"){
  const current=String(payload.currentPassword||""),next=String(payload.newPassword||"");
  if(next.length<1||next.length>256)throw new Error("تحقق من كلمة المرور الجديدة.");
  const pref=(await rows("SELECT value FROM app_meta WHERE key='passwordless_login' LIMIT 1"))[0];
  const passwordless=pref?.value==="1";
  if(!passwordless&&!current)throw new Error("أدخل كلمة المرور الحالية.");
  const lib=await bcrypt();
  const stored=(await rows("SELECT password_hash FROM users WHERE user_id=? LIMIT 1",[Number(user.user_id)]))[0];
  if(!stored)throw new Error("تعذر العثور على المستخدم.");
  if(!passwordless&&!(await lib.compare(current,stored.password_hash)))throw new Error("كلمة المرور الحالية غير صحيحة.");
  const hash=await lib.hash(next,12);
  await run("UPDATE users SET password_hash=? WHERE user_id=?",[hash,Number(user.user_id)]);
  if(passwordless)await run("INSERT OR REPLACE INTO app_meta (key,value) VALUES ('passwordless_login','0')");
  return {ok:true};
 }
 if(action==="search"){
  const q=String(payload.query||"").trim();if(!q)return {items:[]};const like="%"+q.replace(/[%_]/g,"\\$&")+"%";
  return {items:await rows("SELECT * FROM stock_items WHERE barcode LIKE ? ESCAPE '\\' OR item_no LIKE ? ESCAPE '\\' OR item_name LIKE ? ESCAPE '\\' OR brand LIKE ? ESCAPE '\\' OR item_category LIKE ? ESCAPE '\\' OR group_name LIKE ? ESCAPE '\\' ORDER BY row_no LIMIT 80",[like,like,like,like,like,like])};
 }
 if(action==="item"){const item=(await rows("SELECT * FROM stock_items WHERE id=? LIMIT 1",[Number(payload.id)]))[0];if(!item)throw new Error("الصنف غير موجود في قاعدة SQLite.");return {item};}
 if(action==="update_prices"){
  const id=Number(payload.id),sp=Number(payload.sale_price),dp=Number(payload.discount_price);
  if(!Number.isInteger(id)||!Number.isFinite(sp)||sp<0||!Number.isFinite(dp)||dp<0)throw new Error("تحقق من السعرين.");
  const before=(await rows("SELECT quantity FROM stock_items WHERE id=? LIMIT 1",[id]))[0];if(!before)throw new Error("الصنف غير موجود.");
  const q=Number(before.quantity||0);await run("UPDATE stock_items SET sale_price=?,discount_price=?,total_sale_price=?,total_discount_price=? WHERE id=?",[sp,dp,sp*q,dp*q,id]);
  return {item:(await rows("SELECT * FROM stock_items WHERE id=? LIMIT 1",[id]))[0],message:"تم حفظ الأسعار في SQLite."};
 }
 const inventory=await allItems();
 if(action==="summary")return {summary:{overall:sumItems(inventory)},count:inventory.length};
 if(action==="filtered_items"){if(!validFilters(payload.filters)||!payload.filters.length)throw new Error("معايير التصفية غير صحيحة.");const found=applyFilters(inventory,payload.filters);return {items:found,count:found.length};}
 if(action==="analysis"){
  const dims=Array.isArray(payload.dimensions)?payload.dimensions:[];
  if(!dims.length||dims.length>4||dims.some((d,i)=>!DIMENSIONS.includes(d)||dims.indexOf(d)!==i)||!validFilters(payload.filters||[]))throw new Error("خيارات التحليل غير صحيحة.");
  return aggregate(applyFilters(inventory,payload.filters||[]),dims);
 }
 if(action==="filter_options"){
  if(!validFilters(payload.filters||[]))throw new Error("معايير التصفية غير صحيحة.");
  const filtered=applyFilters(inventory,payload.filters||[]),q=String(payload.query||"").toLocaleLowerCase(),used=new Set((payload.filters||[]).map(f=>f.dimension)),options=[];
  for(const d of DIMENSIONS){if(used.has(d))continue;const vals=new Set(filtered.map(x=>dimValue(x,d)).filter(v=>v.toLocaleLowerCase().includes(q)));Array.from(vals).sort((a,b)=>a.localeCompare(b,"ar")).slice(0,12).forEach(value=>options.push({dimension:d,value}));}
  return {options};
 }
 throw new Error("العملية غير معروفة.");
}
