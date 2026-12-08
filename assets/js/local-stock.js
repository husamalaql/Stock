const DB_NAME="stock_local",DB_VERSION=1,LOCAL_SCHEMA_VERSION=2;
const COLUMNS=["id","row_no","group_name","barcode","item_no","item_name","unit","quantity","cost","total_cost","sale_price","total_sale_price","brand","negative_qty","qty_in","qty_out","discount_price","total_discount_price","inventory_detail","inventory_count","item_category","item_status"];
const NUMERIC=new Set(["id","row_no","quantity","cost","total_cost","sale_price","total_sale_price","negative_qty","qty_in","qty_out","discount_price","total_discount_price","inventory_count"]);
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
  const schemaStatements=[
   "CREATE TABLE IF NOT EXISTS stock_items (id INTEGER PRIMARY KEY NOT NULL,row_no INTEGER,group_name TEXT,barcode TEXT,item_no TEXT,item_name TEXT,unit TEXT,quantity REAL,cost REAL,total_cost REAL,sale_price REAL,total_sale_price REAL,brand TEXT,negative_qty REAL,qty_in REAL,qty_out REAL,discount_price REAL,total_discount_price REAL,inventory_detail TEXT DEFAULT '',inventory_count REAL DEFAULT 0,item_category TEXT,item_status TEXT)",
   "CREATE TABLE IF NOT EXISTS \"تخفيض\" (id INTEGER PRIMARY KEY NOT NULL,previous_sale_price REAL,previous_discount_price REAL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
   "CREATE TABLE IF NOT EXISTS \"جرد\" (entry_id INTEGER PRIMARY KEY AUTOINCREMENT,id INTEGER NOT NULL,inventory REAL NOT NULL,time TEXT NOT NULL,date TEXT NOT NULL)",
   "CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY,value TEXT NOT NULL)",
   "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY NOT NULL CHECK(id=1),password_hash TEXT,is_enabled INTEGER NOT NULL DEFAULT 1 CHECK(is_enabled IN (0,1)))",
   "CREATE INDEX IF NOT EXISTS idx_stock_barcode ON stock_items(barcode)",
   "CREATE INDEX IF NOT EXISTS idx_stock_item_no ON stock_items(item_no)",
   "CREATE INDEX IF NOT EXISTS idx_stock_item_name ON stock_items(item_name)"
  ];
  for(const statement of schemaStatements)await db.execute(statement);
  const savedSchemaVersion=Number((await rows("SELECT value FROM app_settings WHERE key='local_schema_version' LIMIT 1"))[0]?.value||0);
  if(savedSchemaVersion<LOCAL_SCHEMA_VERSION){
   await ensureInventoryColumns();
   await ensurePriceHistory();
   await migrateCompactSchema();
   await run("INSERT INTO app_settings(key,value) VALUES('local_schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[String(LOCAL_SCHEMA_VERSION)]);
  }
  return true;
 })().catch(e=>{db=null;throw e;}).finally(()=>{initPromise=null;});
 return initPromise;
}
async function ensurePriceHistory(){
 const existing=new Set((await rows('PRAGMA table_info("تخفيض")')).map(x=>x.name));
 if(!existing.has("previous_sale_price"))await db.execute('ALTER TABLE "تخفيض" ADD COLUMN previous_sale_price REAL');
 if(!existing.has("previous_discount_price"))await db.execute('ALTER TABLE "تخفيض" ADD COLUMN previous_discount_price REAL');
 await db.run('UPDATE "تخفيض" SET previous_sale_price=(SELECT sale_price FROM stock_items WHERE stock_items.id="تخفيض".id),previous_discount_price=(SELECT discount_price FROM stock_items WHERE stock_items.id="تخفيض".id) WHERE previous_sale_price IS NULL OR previous_discount_price IS NULL',[],false);
 await db.run('INSERT OR IGNORE INTO "تخفيض"(id,previous_sale_price,previous_discount_price) SELECT id,sale_price,discount_price FROM stock_items',[],false);
}
async function ensureInventoryColumns(){
 const existing=new Set((await rows("PRAGMA table_info(stock_items)")).map(x=>x.name));
 const additions={inventory_detail:"TEXT DEFAULT ''",inventory_count:"REAL DEFAULT 0"};
 for(const [name,type] of Object.entries(additions))if(!existing.has(name))await db.execute("ALTER TABLE stock_items ADD COLUMN "+name+" "+type);
}
async function rows(sql,values=[]){const r=await db.query(sql,values);return r.values||[];}
async function run(sql,values=[],transaction=false){return db.run(sql,values,transaction);}
function cleanItem(item,index=0){
 const x={};for(const k of COLUMNS){let v=item[k]??null;if(NUMERIC.has(k)&&v!==null&&v!=="")v=Number(v);x[k]=v;}
 if(!(Number(x.id)>0))x.id=index+1;x.row_no=Number(x.row_no)||index+1;x.inventory_detail=String(x.inventory_detail??"");x.inventory_count=Number(x.inventory_count||0);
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
  await db.run("DELETE FROM \"جرد\"",[],false);
  await db.run("DELETE FROM \"تخفيض\"",[],false);
  await db.run("DELETE FROM stock_items",[],false);
  for(let i=0;i<items.length;i+=150){
   const batch=items.slice(i,i+150).map((x,j)=>cleanItem(x,i+j));
   await db.executeSet(batch.map(x=>({statement:UPSERT,values:valuesOf(x)})),false);
   await db.executeSet(batch.map(x=>({statement:'INSERT INTO "تخفيض"(id,previous_sale_price,previous_discount_price) VALUES(?,?,?)',values:[x.id,x.sale_price,x.discount_price]})),false);
  }
  await db.commitTransaction();
 }catch(e){try{await db.rollbackTransaction();}catch(_){}throw e;}
 return items.length;
}
async function migrateCompactSchema(){
 const tableRows=await rows("SELECT name FROM sqlite_master WHERE type='table'");
 const tables=new Set(tableRows.map(x=>x.name));
 const oldMeta=tables.has("app_meta")?(await rows("SELECT value FROM app_meta WHERE key='passwordless_login' LIMIT 1"))[0]:null;
 const oldPasswordless=["1","true","yes"].includes(String(oldMeta?.value??"").toLowerCase());
 const userColumns=await rows("PRAGMA table_info(users)");
 const legacy=userColumns.some(x=>x.name==="user_id")||userColumns.some(x=>x.name==="password_hash"&&!userColumns.some(y=>y.name==="is_enabled"));
 let passwordHash=null,isEnabled=1;
 if(legacy){
  const oldUser=(await rows("SELECT user_id,password_hash FROM users ORDER BY CASE WHEN user_id=1 THEN 0 ELSE 1 END LIMIT 1"))[0];
  isEnabled=oldPasswordless?0:1;
  passwordHash=isEnabled?(oldUser?.password_hash||null):null;
  if(!passwordHash&&isEnabled)passwordHash=await (await bcrypt()).hash("1234",12);
  // Run each schema statement inside one explicit transaction.
  // Pass transaction=false to every nested execute/run call to avoid BEGIN within BEGIN.
  await db.beginTransaction();
  try{
   await db.execute("DROP TABLE IF EXISTS users_compact",false);
   await db.execute("CREATE TABLE users_compact (id INTEGER PRIMARY KEY NOT NULL CHECK(id=1),password_hash TEXT,is_enabled INTEGER NOT NULL DEFAULT 1 CHECK(is_enabled IN (0,1)))",false);
   await db.run("INSERT INTO users_compact (id,password_hash,is_enabled) VALUES (1,?,?)",[passwordHash,isEnabled],false);
   await db.execute("DROP TABLE users",false);
   await db.execute("ALTER TABLE users_compact RENAME TO users",false);
   await db.commitTransaction();
  }catch(error){try{await db.rollbackTransaction();}catch(_){}throw error;}
 }else{
  const existing=(await rows("SELECT id,password_hash,is_enabled FROM users LIMIT 1"))[0];
  if(existing){
   isEnabled=Number(existing.is_enabled)===1?1:0;
   passwordHash=isEnabled?(existing.password_hash||null):null;
   if(isEnabled&&!passwordHash)passwordHash=await (await bcrypt()).hash("1234",12);
   await run("UPDATE users SET password_hash=?,is_enabled=? WHERE id=1",[passwordHash,isEnabled]);
  }else{
   passwordHash=await (await bcrypt()).hash("1234",12);
   await run("INSERT INTO users (id,password_hash,is_enabled) VALUES (1,?,1)",[passwordHash]);
  }
 }
 const seedMarker=tables.has("app_meta")?(await rows("SELECT value FROM app_meta WHERE key='initial_seed_v1' LIMIT 1"))[0]:null;
 const applicationId=Number((await rows("PRAGMA application_id"))[0]?.application_id||0);
 const inventoryCount=Number((await rows("SELECT COUNT(*) AS count FROM stock_items"))[0]?.count||0);
 if(!inventoryCount&&applicationId!==1398035011&&!seedMarker){
  const {default:seedData}=await import("../../data/local-seed.json");
  if(seedData.inventory?.length)await writeInventory(seedData.inventory);
 }
 await db.execute("PRAGMA application_id=1398035011");
 for(const table of ["pass_log","app_sessions","app_meta"])if(tables.has(table))await db.execute("DROP TABLE IF EXISTS "+table);
}
function makeSessionId(){const b=new Uint8Array(32);crypto.getRandomValues(b);return Array.from(b).map(x=>x.toString(16).padStart(2,"0")).join("");}
async function sessionUser(id){
 if(!id)return null;
 const u=(await rows("SELECT id,is_enabled FROM users WHERE id=1 LIMIT 1"))[0];
 return u?{user_id:1,is_admin:1,is_enabled:Number(u.is_enabled)}:null;
}
async function login(password,biometricAuthenticated=false){
 const entered=String(password??"");
 const u=(await rows("SELECT id,password_hash,is_enabled FROM users WHERE id=1 LIMIT 1"))[0];
 if(!u)throw new Error("تعذر العثور على إعداد الدخول.");
 if(Number(u.is_enabled)===1&&!biometricAuthenticated){
  if(!/^[0-9]{1,4}$/.test(entered))throw new Error("أدخل رقمًا سريًا من رقم إلى 4 أرقام.");
  const lib=await bcrypt();
  if(!u.password_hash||!(await lib.compare(entered,u.password_hash)))throw new Error("الرقم السري غير صحيح.");
 }
 return {token:makeSessionId(),is_admin:true};
}
function sumItems(items){
 const r={items:items.length,quantity:0,qty_in:0,qty_out:0,negative_qty:0,total_cost:0,total_sale_price:0,total_discount_price:0,inventory_count:0};
 for(const x of items){for(const k of ["quantity","qty_in","qty_out","negative_qty","total_cost","total_sale_price","total_discount_price","inventory_count"])r[k]+=Number(x[k]||0);}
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
  const user=(await rows("SELECT is_enabled FROM users WHERE id=1 LIMIT 1"))[0];
  return {passwordless:Number(user?.is_enabled??1)===0};
 }
 if(action==="login")return login(payload.password,payload.biometricAuthenticated===true);
 if(action==="logout")return {ok:true};
 if(action==="session_status"||action==="admin_status"){
  const user=await sessionUser(sid);
  if(!user){if(action==="session_status")return {valid:false};throw new Error("انتهت الجلسة. سجّل الدخول مجدداً.");}
  return action==="session_status"?{valid:true,is_admin:true}:{is_admin:true};
 }
 if(action==="touch_session"){const user=await sessionUser(sid);return {valid:!!user,is_admin:true};}
 const user=await sessionUser(sid);if(!user)throw new Error("انتهت الجلسة. سجّل الدخول مجدداً.");
 if(action==="set_login_settings"){
  if(!payload.passwordless)throw new Error("لتفعيل كلمة المرور، أدخل رقمًا سريًا جديدًا من 1 إلى 4 أرقام.");
  await run("UPDATE users SET password_hash=NULL,is_enabled=0 WHERE id=1");
  return {passwordless:true};
 }
 if(action==="import_inventory"){const r=await replaceLocalInventory(payload.rows||[]);return {result:{imported_count:r.count}};}
 if(action==="export_inventory")return {items:await allItems()};
 if(action==="get_feature_settings"){
  const saved=await rows("SELECT key,value FROM app_settings WHERE key IN ('inventory_enabled','pricing_enabled')");
  const map=Object.fromEntries(saved.map(x=>[x.key,x.value]));
  return {inventory_enabled:map.inventory_enabled!=="0",pricing_enabled:map.pricing_enabled!=="0"};
 }
 if(action==="set_feature_settings"){
  const inv=payload.inventory_enabled===true?"1":"0",price=payload.pricing_enabled===true?"1":"0";
  await run("INSERT INTO app_settings(key,value) VALUES('inventory_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[inv]);
  await run("INSERT INTO app_settings(key,value) VALUES('pricing_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[price]);
  return {inventory_enabled:inv==="1",pricing_enabled:price==="1"};
 }
 if(action==="change_password"){
  const next=String(payload.newPassword??"");
  if(!/^[0-9]{1,4}$/.test(next))throw new Error("يجب أن تكون كلمة المرور رقمًا من 1 إلى 4 أرقام.");
  const stored=(await rows("SELECT password_hash,is_enabled FROM users WHERE id=1 LIMIT 1"))[0];
  if(!stored)throw new Error("تعذر العثور على إعداد الدخول.");
  const hash=await (await bcrypt()).hash(next,12);
  await run("UPDATE users SET password_hash=?,is_enabled=1 WHERE id=1",[hash]);
  return {ok:true,passwordless:false};
 }
 if(action==="search"){
  const terms=String(payload.query||"").split("/").map(value=>value.trim()).filter(Boolean);
  if(!terms.length)return {items:[]};
  const columnConditions=COLUMNS.map(column=>"CAST(\""+column+"\" AS TEXT) LIKE ? ESCAPE char(92)");
  const where=terms.map(()=> "(" + columnConditions.join(" OR ") + ")").join(" AND ");
  const values=terms.flatMap(term=>{
   const like="%"+term.replace(/[%_]/g,"\\$&")+"%";
   return COLUMNS.map(()=>like);
  });
  return {items:await rows("SELECT * FROM stock_items WHERE "+where+" ORDER BY row_no LIMIT 80",values)};
 }
 if(action==="item"){const item=(await rows('SELECT s.*,h.previous_sale_price,h.previous_discount_price FROM stock_items s LEFT JOIN "تخفيض" h ON h.id=s.id WHERE s.id=? LIMIT 1',[Number(payload.id)]))[0];if(!item)throw new Error("الصنف غير موجود في قاعدة SQLite.");return {item};}
 if(action==="inventory_history"){
  const id=Number(payload.id);
  if(!Number.isInteger(id))throw new Error("معرف الصنف غير صالح.");
  const item=(await rows("SELECT * FROM stock_items WHERE id=? LIMIT 1",[id]))[0];
  if(!item)throw new Error("الصنف غير موجود.");
  const entries=await rows("SELECT entry_id,inventory,time,date FROM \"جرد\" WHERE id=? ORDER BY entry_id",[id]);
  return {item,entries};
 }
 if(action==="inventoried_items"){
  const items=await rows('SELECT s.* FROM stock_items s WHERE EXISTS (SELECT 1 FROM "جرد" g WHERE g.id=s.id) ORDER BY s.row_no,s.id');
  const summary=items.reduce((total,item)=>{
   total.quantity+=Number(item.quantity||0);
   total.inventory_count+=Number(item.inventory_count||0);
   total.remaining+=Number(item.inventory_count||0)-Number(item.quantity||0)-Number(item.negative_qty||0);
   return total;
  },{items:items.length,quantity:0,inventory_count:0,remaining:0});
  return {items,summary};
 }
 if(action==="delete_inventory_entry"){
  const id=Number(payload.id),entryId=Number(payload.entryId);
  if(!Number.isInteger(id)||!Number.isInteger(entryId))throw new Error("بيانات حركة الجرد غير صالحة.");
  const entry=(await rows('SELECT entry_id FROM "جرد" WHERE entry_id=? AND id=? LIMIT 1',[entryId,id]))[0];
  if(!entry)throw new Error("حركة الجرد غير موجودة أو سبق حذفها.");
  let history=[],total=0;
  await db.beginTransaction();
  try{
   await run('DELETE FROM "جرد" WHERE entry_id=? AND id=?',[entryId,id],false);
   history=await rows('SELECT inventory FROM "جرد" WHERE id=? ORDER BY entry_id',[id]);
   const detail=history.map(x=>Number(x.inventory)).join(",");
   total=history.reduce((sum,x)=>sum+Number(x.inventory||0),0);
   await run("UPDATE stock_items SET inventory_detail=?,inventory_count=? WHERE id=?",[detail,total,id],false);
   await db.commitTransaction();
  }catch(error){try{await db.rollbackTransaction();}catch(_){}throw error;}
  return {deleted:true,inventory_count:total,remaining_entries:history.length};
 }
 if(action==="save_inventory"){
  const id=Number(payload.id),amount=Number(payload.inventory);
  if(!Number.isInteger(id)||!Number.isFinite(amount)||amount===0)throw new Error("أدخل كمية جرد صحيحة لا تساوي صفرًا.");
  const item=(await rows("SELECT id FROM stock_items WHERE id=? LIMIT 1",[id]))[0];if(!item)throw new Error("الصنف غير موجود.");
  const now=new Date(),time=now.toLocaleTimeString("en-GB",{hour12:false}),date=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  await db.beginTransaction();
  try{
   await run("INSERT INTO \"جرد\"(id,inventory,time,date) VALUES(?,?,?,?)",[id,amount,time,date],false);
   const history=await rows("SELECT inventory FROM \"جرد\" WHERE id=? ORDER BY entry_id",[id]);
   const detail=history.map(x=>Number(x.inventory)).join(",");
   const total=history.reduce((sum,x)=>sum+Number(x.inventory||0),0);
   await run("UPDATE stock_items SET inventory_detail=?,inventory_count=? WHERE id=?",[detail,total,id],false);
   await db.commitTransaction();
  }catch(error){try{await db.rollbackTransaction();}catch(_){}throw error;}
  return {item:(await rows('SELECT s.*,h.previous_sale_price,h.previous_discount_price FROM stock_items s LEFT JOIN "تخفيض" h ON h.id=s.id WHERE s.id=? LIMIT 1',[id]))[0],message:"تم حفظ حركة الجرد."};
 }
 if(action==="update_prices"){
  const id=Number(payload.id),sp=Number(payload.sale_price),dp=Number(payload.discount_price);
  if(!Number.isInteger(id)||!Number.isFinite(sp)||sp<0||!Number.isFinite(dp)||dp<0)throw new Error("تحقق من السعرين.");
  const before=(await rows("SELECT id FROM stock_items WHERE id=? LIMIT 1",[id]))[0];if(!before)throw new Error("الصنف غير موجود.");
  await db.beginTransaction();
  try{
   await run('INSERT OR IGNORE INTO "تخفيض"(id,previous_sale_price,previous_discount_price) SELECT id,sale_price,discount_price FROM stock_items WHERE id=?',[id],false);
   await run("UPDATE stock_items SET sale_price=?,discount_price=?,total_sale_price=?*quantity,total_discount_price=?*quantity WHERE id=?",[sp,dp,sp,dp,id],false);
   await db.commitTransaction();
  }catch(error){try{await db.rollbackTransaction();}catch(_){}throw error;}
  return {item:(await rows('SELECT s.*,h.previous_sale_price,h.previous_discount_price FROM stock_items s LEFT JOIN "تخفيض" h ON h.id=s.id WHERE s.id=? LIMIT 1',[id]))[0],message:"تم حفظ الأسعار."};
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
