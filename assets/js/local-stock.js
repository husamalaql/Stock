
const DB_NAME = "stock_local";
const DB_VERSION = 1;
const COLUMNS = [
  "id","row_no","group_name","barcode","item_no","item_name","unit","quantity",
  "cost","total_cost","sale_price","total_sale_price","brand","negative_qty",
  "qty_in","qty_out","discount_price","total_discount_price","item_category","item_status"
];
const NUMERIC = new Set([
  "id","row_no","quantity","cost","total_cost","sale_price","total_sale_price",
  "negative_qty","qty_in","qty_out","discount_price","total_discount_price"
]);
let sqlite;
let db;
let initPromise;
let Preferences;
async function preferences() {
  if (!Preferences) Preferences = (await import("@capacitor/preferences")).Preferences;
  return Preferences;
}
export const isNativeApp = !!(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.getPlatform?.() === "android");

export async function initLocalStock() {
  if (!isNativeApp) return false;
  if (db) return true;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const { CapacitorSQLite, SQLiteConnection } = await import("@capacitor-community/sqlite");
    sqlite = new SQLiteConnection(CapacitorSQLite);
    const consistency = await sqlite.checkConnectionsConsistency();
    const connected = (await sqlite.isConnection(DB_NAME, false)).result;
    db = consistency.result && connected
      ? await sqlite.retrieveConnection(DB_NAME, false)
      : await sqlite.createConnection(DB_NAME, false, "no-encryption", DB_VERSION, false);
    await db.open();
    await db.execute(
      "CREATE TABLE IF NOT EXISTS stock_items (" +
      "id INTEGER PRIMARY KEY NOT NULL,row_no INTEGER,group_name TEXT,barcode TEXT,item_no TEXT," +
      "item_name TEXT,unit TEXT,quantity REAL,cost REAL,total_cost REAL,sale_price REAL," +
      "total_sale_price REAL,brand TEXT,negative_qty REAL,qty_in REAL,qty_out REAL," +
      "discount_price REAL,total_discount_price REAL,item_category TEXT,item_status TEXT," +
      "pending_sync INTEGER NOT NULL DEFAULT 0,local_updated_at TEXT" +
      ");" +
      "CREATE INDEX IF NOT EXISTS idx_stock_barcode ON stock_items(barcode);" +
      "CREATE INDEX IF NOT EXISTS idx_stock_item_no ON stock_items(item_no);" +
      "CREATE INDEX IF NOT EXISTS idx_stock_item_name ON stock_items(item_name);"
    );
    return true;
  })().catch(error => {
    db = null;
    throw error;
  }).finally(() => { initPromise = null; });
  return initPromise;
}

async function rows(sql, values = []) {
  const result = await db.query(sql, values);
  return result.values || [];
}
async function run(sql, values = []) {
  return db.run(sql, values);
}
function cleanItem(item) {
  const result = {};
  for (const key of COLUMNS) result[key] = item[key] ?? null;
  return result;
}
function rowValues(item) {
  return COLUMNS.map(key => item[key] ?? null);
}
const UPSERT_SQL = "INSERT INTO stock_items (" + COLUMNS.join(",") + ") VALUES (" +
  COLUMNS.map(() => "?").join(",") + ") ON CONFLICT(id) DO UPDATE SET " +
  COLUMNS.filter(key => key !== "id").map(key => key + "=excluded." + key).join(",") +
  " WHERE stock_items.pending_sync=0";

export async function replaceRemoteInventory(items) {
  await initLocalStock();
  await db.execute("DELETE FROM stock_items WHERE pending_sync=0");
  const chunkSize = 150;
  for (let i = 0; i < items.length; i += chunkSize) {
    const set = items.slice(i, i + chunkSize).map(item => ({
      statement: UPSERT_SQL,
      values: rowValues(cleanItem(item))
    }));
    await db.executeSet(set);
  }
  const prefs = await preferences();
  await prefs.set({ key: "stock_last_sync", value: new Date().toISOString() });
  return items.length;
}

export async function getPendingPriceChanges() {
  await initLocalStock();
  return rows("SELECT id,sale_price,discount_price,local_updated_at FROM stock_items WHERE pending_sync=1 ORDER BY local_updated_at,id");
}
export async function upsertRemoteItem(item) {
  await initLocalStock();
  await run(UPSERT_SQL, rowValues(cleanItem(item)));
}
export async function markPriceSynced(id, localUpdatedAt = null) {
  if (localUpdatedAt) await run("UPDATE stock_items SET pending_sync=0 WHERE id=? AND local_updated_at=?", [id, localUpdatedAt]);
  else await run("UPDATE stock_items SET pending_sync=0 WHERE id=?", [id]);
}
export async function updateLocalPrices(id, salePrice, discountPrice) {
  await initLocalStock();
  const before = (await rows("SELECT * FROM stock_items WHERE id=? LIMIT 1", [id]))[0];
  if (!before) throw new Error("الصنف غير موجود في قاعدة البيانات المحلية.");
  const quantity = Number(before.quantity || 0);
  await run(
    "UPDATE stock_items SET sale_price=?,discount_price=?,total_sale_price=?,total_discount_price=?," +
    "pending_sync=1,local_updated_at=? WHERE id=?",
    [salePrice, discountPrice, salePrice * quantity, discountPrice * quantity, new Date().toISOString(), id]
  );
  return (await rows("SELECT * FROM stock_items WHERE id=? LIMIT 1", [id]))[0];
}
async function allItems() {
  return rows("SELECT * FROM stock_items ORDER BY row_no,id");
}
function sumItems(items) {
  const result = { items: items.length, quantity: 0, qty_in: 0, qty_out: 0, negative_qty: 0,
    total_cost: 0, total_sale_price: 0, total_discount_price: 0 };
  for (const item of items) {
    for (const key of ["quantity","qty_in","qty_out","negative_qty","total_cost","total_sale_price","total_discount_price"]) {
      result[key] += Number(item[key] || 0);
    }
  }
  for (const key of ["total_cost","total_sale_price","total_discount_price"]) result[key] = Math.round(result[key] * 100) / 100;
  return result;
}
function dimValue(item, dimension) {
  const column = dimension;
  const value = String(item[column] ?? "").trim();
  return value || (dimension === "item_category" ? "غير مصنف" : "غير محدد");
}
function applyFilters(items, filters = []) {
  return items.filter(item => filters.every(filter => dimValue(item, filter.dimension) === filter.value));
}
function aggregate(items, dimensions) {
  const map = new Map();
  for (const item of items) {
    const values = dimensions.map(d => dimValue(item, d));
    const key = JSON.stringify(values);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  const nodes = Array.from(map.entries()).map(([key, group]) => {
    const values = JSON.parse(key);
    return {
      name: values.join(" "),
      filters: dimensions.map((dimension, i) => ({ dimension, value: values[i] })),
      ...sumItems(group)
    };
  }).sort((a,b) => b.quantity - a.quantity || a.name.localeCompare(b.name, "ar"));
  return { dimensions, nodes, overall: sumItems(items), count: items.length };
}

export async function localStockApi(action, payload = {}) {
  if (!isNativeApp || !db) return null;
  if (action === "search") {
    const q = String(payload.query || "").trim();
    if (!q) return { items: [] };
    const like = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
    const found = await rows(
      "SELECT * FROM stock_items WHERE barcode LIKE ? ESCAPE '\\' OR item_no LIKE ? ESCAPE '\\' " +
      "OR item_name LIKE ? ESCAPE '\\' OR brand LIKE ? ESCAPE '\\' OR item_category LIKE ? ESCAPE '\\' " +
      "OR group_name LIKE ? ESCAPE '\\' ORDER BY row_no LIMIT 80",
      [like,like,like,like,like,like]
    );
    return { items: found };
  }
  if (action === "item") {
    const item = (await rows("SELECT * FROM stock_items WHERE id=? LIMIT 1", [Number(payload.id)]))[0];
    if (!item) throw new Error("الصنف غير موجود محلياً. اتصل بالإنترنت لمزامنة الأصناف.");
    return { item };
  }
  if (action === "update_prices") {
    const item = await updateLocalPrices(Number(payload.id), Number(payload.sale_price), Number(payload.discount_price));
    return { item, pending_sync: true, message: "تم الحفظ محلياً، وستتم المزامنة عند عودة الاتصال." };
  }
  const inventory = await allItems();
  if (action === "summary") return { summary: { overall: sumItems(inventory) }, count: inventory.length };
  if (action === "filtered_items") {
    const found = applyFilters(inventory, payload.filters || []);
    return { items: found, count: found.length };
  }
  if (action === "analysis") {
    const filtered = applyFilters(inventory, payload.filters || []);
    return aggregate(filtered, payload.dimensions || ["item_category"]);
  }
  if (action === "filter_options") {
    const filtered = applyFilters(inventory, payload.filters || []);
    const query = String(payload.query || "").toLocaleLowerCase();
    const used = new Set((payload.filters || []).map(f => f.dimension));
    const options = [];
    for (const dimension of ["item_category","group_name","brand","item_status"]) {
      if (used.has(dimension)) continue;
      const values = new Set(filtered.map(item => dimValue(item, dimension))
        .filter(value => value.toLocaleLowerCase().includes(query)));
      Array.from(values).sort((a,b) => a.localeCompare(b, "ar")).slice(0,12)
        .forEach(value => options.push({ dimension, value }));
    }
    return { options };
  }
  return null;
}

export async function syncLocalStock(apiCall) {
  if (!isNativeApp || !navigator.onLine) return { synced: 0, skipped: true };
  await initLocalStock();
  let synced = 0;
  const pending = await getPendingPriceChanges();
  for (const change of pending) {
    await apiCall("update_prices", {
      id: change.id,
      sale_price: change.sale_price,
      discount_price: change.discount_price
    });
    await markPriceSynced(change.id, change.local_updated_at);
    synced++;
  }
  const snapshot = await apiCall("inventory_snapshot");
  if (!Array.isArray(snapshot.items)) throw new Error("استجابة مزامنة الأصناف غير صالحة.");
  await replaceRemoteInventory(snapshot.items);
  return { synced, count: snapshot.items.length };
}



export async function hasFreshLocalInventory(maxAgeMs = 60 * 1000) {
  if (!isNativeApp) return false;
  await initLocalStock();
  const prefs = await preferences();
  const [lastSync, countRow, pendingRow] = await Promise.all([
    prefs.get({ key: "stock_last_sync" }),
    rows("SELECT COUNT(*) AS count FROM stock_items"),
    rows("SELECT COUNT(*) AS count FROM stock_items WHERE pending_sync=1")
  ]);
  const count = Number(countRow[0]?.count || 0);
  const pending = Number(pendingRow[0]?.count || 0);
  const syncedAt = Date.parse(lastSync.value || "");
  return count > 0 && (pending > 0 || (Number.isFinite(syncedAt) && Date.now() - syncedAt < maxAgeMs));
}

export async function syncLocalStockIfNeeded(apiCall, maxAgeMs = 5 * 60 * 1000) {
  if (!isNativeApp || !navigator.onLine) return { synced: 0, skipped: true };
  await initLocalStock();
  const prefs = await preferences();
  const [lastSync, syncLock] = await Promise.all([
    prefs.get({ key: "stock_last_sync" }),
    prefs.get({ key: "stock_sync_started" })
  ]);
  const count = await getLocalInventoryCount();
  const lastSyncTime = Date.parse(lastSync.value || "");
  if (count > 0 && Number.isFinite(lastSyncTime) && Date.now() - lastSyncTime < maxAgeMs) {
    return { synced: 0, count, skipped: true, reason: "recent-sync" };
  }
  const lockTime = Date.parse(syncLock.value || "");
  if (Number.isFinite(lockTime) && Date.now() - lockTime < 90000) {
    return { synced: 0, count, skipped: true, reason: "sync-in-progress" };
  }
  await prefs.set({ key: "stock_sync_started", value: new Date().toISOString() });
  try {
    return await syncLocalStock(apiCall);
  } finally {
    await prefs.remove({ key: "stock_sync_started" }).catch(() => {});
  }
}

export async function saveNativeSession(token, expiresAt, isAdmin = false) {
  if (!isNativeApp) return;
  const prefs = await preferences();
  await prefs.set({ key: "stock_session", value: token });
  await prefs.set({ key: "stock_session_expiry", value: expiresAt || "" });
  await prefs.set({ key: "stock_is_admin", value: isAdmin ? "1" : "0" });
}
export async function restoreNativeSession() {
  if (!isNativeApp) return;
  const prefs = await preferences();
  const [saved, expiry] = await Promise.all([
    prefs.get({ key: "stock_session" }),
    prefs.get({ key: "stock_session_expiry" })
  ]);
  if (saved.value && expiry.value && Date.parse(expiry.value) > Date.now()) {
    sessionStorage.setItem("stock_session", saved.value);
  } else {
    await clearNativeSession();
  }
}
export async function clearNativeSession() {
  if (!isNativeApp) return;
  const prefs = await preferences();
  await Promise.all([
    prefs.remove({ key: "stock_session" }),
    prefs.remove({ key: "stock_session_expiry" }),
    prefs.remove({ key: "stock_is_admin" })
  ]);
}

export async function getLocalInventoryCount() {
  if (!isNativeApp) return 0;
  await initLocalStock();
  const result = (await rows("SELECT COUNT(*) AS count FROM stock_items"))[0];
  return Number(result?.count || 0);
}
