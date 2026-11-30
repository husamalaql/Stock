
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
let localSnapshotAvailability;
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

async function writeInventory(items, pendingSync) {
  await initLocalStock();
  await db.beginTransaction();
  try {
    await db.run("DELETE FROM stock_items", [], false);
    const chunkSize = 150;
    for (let i = 0; i < items.length; i += chunkSize) {
      const set = items.slice(i, i + chunkSize).map(item => ({
        statement: UPSERT_SQL,
        values: rowValues(cleanItem(item))
      }));
      await db.executeSet(set, false);
    }
    if (pendingSync) {
      await db.run(
        "UPDATE stock_items SET pending_sync=1,local_updated_at=?",
        [new Date().toISOString()],
        false
      );
    }
    await db.commitTransaction();
  } catch (error) {
    try { await db.rollbackTransaction(); } catch (_) {}
    throw error;
  }
  return items.length;
}

export async function replaceRemoteInventory(items) {
  const count = await writeInventory(items, false);
  const prefs = await preferences();
  await prefs.set({ key: "stock_last_sync", value: new Date().toISOString() });
  await prefs.set({ key: "stock_last_sync_count", value: String(count) });
  await prefs.remove({ key: "stock_pending_full_import" }).catch(() => {});
  await prefs.remove({ key: "stock_needs_refresh" }).catch(() => {});
  await prefs.remove({ key: "stock_has_pending_changes" }).catch(() => {});
  localSnapshotAvailability = count > 0;
  return count;
}

export async function replaceLocalInventory(items) {
  await initLocalStock();
  const prefs = await preferences();
  await prefs.set({ key: "stock_pending_full_import", value: "1" });
  await prefs.set({ key: "stock_has_pending_changes", value: "1" });
  const localRows = items.map((item, index) => ({
    ...item,
    id: Number(item.id) > 0 ? Number(item.id) : index + 1
  }));
  try {
    const count = await writeInventory(localRows, true);
    localSnapshotAvailability = count > 0;
    return { count, pendingSync: true };
  } catch (error) {
    await prefs.remove({ key: "stock_pending_full_import" }).catch(() => {});
    throw error;
  }
}

export async function hasPendingFullImport() {
  const prefs = await preferences();
  const pending = await prefs.get({ key: "stock_pending_full_import" });
  return pending.value === "1";
}

export async function hasLocalInventorySnapshot() {
  if (!isNativeApp) return false;
  if (localSnapshotAvailability !== undefined) return localSnapshotAvailability;
  await initLocalStock();
  const prefs = await preferences();
  const [expected, pendingFull, countRow, pendingRows] = await Promise.all([
    prefs.get({ key: "stock_last_sync_count" }),
    prefs.get({ key: "stock_pending_full_import" }),
    rows("SELECT COUNT(*) AS count FROM stock_items"),
    rows("SELECT COUNT(*) AS count FROM stock_items WHERE pending_sync=1")
  ]);
  const count = Number(countRow[0]?.count || 0);
  const pending = Number(pendingRows[0]?.count || 0);
  localSnapshotAvailability = count > 0 && (
    pendingFull.value === "1" ||
    pending > 0 ||
    Number(expected.value || 0) === count
  );
  return localSnapshotAvailability;
}

export async function getLocalSyncStatus() {
  await initLocalStock();
  const prefs = await preferences();
  const [count, pendingRows, pendingFullImport, needsRefresh] = await Promise.all([
    getLocalInventoryCount(),
    rows("SELECT COUNT(*) AS count FROM stock_items WHERE pending_sync=1"),
    hasPendingFullImport(),
    prefs.get({ key: "stock_needs_refresh" })
  ]);
  return {
    count,
    pendingCount: Number(pendingRows[0]?.count || 0),
    pendingFullImport,
    needsRefresh: needsRefresh.value === "1"
  };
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
  const prefs = await preferences();
  await prefs.set({ key: "stock_has_pending_changes", value: "1" });
  localSnapshotAvailability = true;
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

export async function syncLocalStockFromServer(apiCall) {
  if (!isNativeApp) throw new Error("مزامنة SQLite متاحة داخل تطبيق Android فقط.");
  if (!navigator.onLine) throw new Error("اتصل بالإنترنت أولاً ثم أعد المحاولة.");
  const status = await getLocalSyncStatus();
  if (!status.needsRefresh && (status.pendingFullImport || status.pendingCount > 0)) {
    throw new Error("توجد تعديلات محلية لم تُرسل بعد. استخدم «مزامنة إلى السيرفر» أولاً حتى لا تفقدها.");
  }
  const snapshot = await apiCall("inventory_snapshot");
  if (!Array.isArray(snapshot.items) || snapshot.items.length !== Number(snapshot.count)) {
    throw new Error("بيانات السيرفر غير مكتملة؛ لم يتم تغيير النسخة المحلية.");
  }
  await replaceRemoteInventory(snapshot.items);
  return { count: snapshot.items.length };
}

export async function syncLocalChangesToServer(apiCall) {
  if (!isNativeApp) throw new Error("مزامنة SQLite متاحة داخل تطبيق Android فقط.");
  if (!navigator.onLine) throw new Error("اتصل بالإنترنت أولاً ثم أعد المحاولة.");
  await initLocalStock();
  const prefs = await preferences();
  const pendingFullImport = await hasPendingFullImport();

  if (pendingFullImport) {
    const localItems = await allItems();
    if (!localItems.length) throw new Error("لا توجد بيانات محلية لإرسالها إلى السيرفر.");
    const rowsToSend = localItems.map(({ id, ...item }) => item);
    const result = await apiCall("import_inventory", { rows: rowsToSend });
    await run("UPDATE stock_items SET pending_sync=0,local_updated_at=NULL");
    await prefs.remove({ key: "stock_pending_full_import" });
    await prefs.remove({ key: "stock_has_pending_changes" });
    await prefs.remove({ key: "stock_last_sync_count" });
    await prefs.set({ key: "stock_needs_refresh", value: "1" });
    localSnapshotAvailability = false;
    let refreshed = false;
    try {
      const snapshot = await apiCall("inventory_snapshot");
      if (Array.isArray(snapshot.items) && snapshot.items.length === Number(snapshot.count)) {
        await replaceRemoteInventory(snapshot.items);
        refreshed = true;
      }
    } catch (error) {
      console.warn("Server import succeeded; local ID refresh deferred:", error);
    }
    return {
      fullImport: true,
      count: Number(result.result?.imported_count || localItems.length),
      batchId: result.result?.batch_id || null,
      refreshed
    };
  }

  const pending = await getPendingPriceChanges();
  let synced = 0;
  for (const change of pending) {
    const result = await apiCall("update_prices", {
      id: change.id,
      sale_price: change.sale_price,
      discount_price: change.discount_price
    });
    await markPriceSynced(change.id, change.local_updated_at);
    if (result.item) await upsertRemoteItem(result.item);
    synced++;
  }
  if (synced) {
    const remaining = await rows("SELECT COUNT(*) AS count FROM stock_items WHERE pending_sync=1");
    if (Number(remaining[0]?.count || 0) === 0) {
      await prefs.remove({ key: "stock_has_pending_changes" }).catch(() => {});
    }
  }
  return { fullImport: false, synced };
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
  const [saved, expiry, admin] = await Promise.all([
    prefs.get({ key: "stock_session" }),
    prefs.get({ key: "stock_session_expiry" }),
    prefs.get({ key: "stock_is_admin" })
  ]);
  if (saved.value && expiry.value && Date.parse(expiry.value) > Date.now()) {
    sessionStorage.setItem("stock_session", saved.value);
    sessionStorage.setItem("stock_is_admin", admin.value === "1" ? "1" : "0");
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
