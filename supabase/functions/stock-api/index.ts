import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

const hex = (bytes: Uint8Array) =>
  Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");

async function digest(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

function makeToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return hex(bytes);
}

const columns = "id,row_no,group_name,barcode,item_no,item_name,unit,quantity,cost,total_cost,sale_price,total_sale_price,brand,negative_qty,qty_in,qty_out,discount_price,total_discount_price,item_category,item_status";

function summarize(rows: any[]) {
  const total = () => ({ items: 0, quantity: 0, qty_in: 0, qty_out: 0, negative_qty: 0, total_cost: 0, total_sale_price: 0, total_discount_price: 0 });
  const overall = total();
  const groups: Record<string, any> = {};
  const categories: Record<string, any> = {};
  for (const row of rows) {
    const add = (target: any) => {
      target.items += 1;
      target.quantity += Number(row.quantity || 0);
      target.qty_in += Number(row.qty_in || 0);
      target.qty_out += Number(row.qty_out || 0);
      target.negative_qty += Number(row.negative_qty || 0);
      target.total_cost += Number(row.total_cost || 0);
      target.total_sale_price += Number(row.total_sale_price || 0);
      target.total_discount_price += Number(row.total_discount_price || 0);
    };
    add(overall);
    const g = row.group_name || "غير محدد";
    const c = row.item_category || "غير مصنف";
    groups[g] ??= { name: g, ...total() };
    categories[c] ??= { name: c, ...total() };
    add(groups[g]);
    add(categories[c]);
  }
  const round = (o: any) => Object.fromEntries(Object.entries(o).map(([k,v]) => [k, typeof v === "number" && k !== "items" && k !== "quantity" && k !== "qty_in" && k !== "qty_out" && k !== "negative_qty" ? Math.round(v * 100) / 100 : v]));
  return { overall: round(overall), groups: Object.values(groups).map(round).sort((a:any,b:any)=>b.quantity-a.quantity), categories: Object.values(categories).map(round).sort((a:any,b:any)=>b.quantity-a.quantity) };
}

const dimensionColumns: Record<string,string> = {
  group_name:"group_name",
  item_category:"item_category",
  item_status:"item_status",
  brand:"brand",
};
function normalizedDimensionValue(row:any,dimension:string){
 const column=dimensionColumns[dimension],value=String(row[column]??"").trim();
 return value||(column==="item_category"?"غير مصنف":"غير محدد");
}
function validateFilters(filters:any[]){
 if(!Array.isArray(filters)||filters.length>4)return false;const seen=new Set<string>();
 for(const filter of filters){if(!filter||typeof filter.dimension!=="string"||!Object.prototype.hasOwnProperty.call(dimensionColumns,filter.dimension)||typeof filter.value!=="string"||!filter.value.trim()||filter.value.length>256||seen.has(filter.dimension))return false;seen.add(filter.dimension);}
 return true;
}
function applyDimensionFilters(rows:any[],filters:any[]){return rows.filter(row=>filters.every(filter=>normalizedDimensionValue(row,filter.dimension)===filter.value));}
function aggregateDimensions(rows:any[],dimensions:string[]){
 const numericKeys=["quantity","qty_in","qty_out","negative_qty","total_cost","total_sale_price","total_discount_price"];
 const metrics=(items:any[])=>{const out:any={items:items.length};for(const key of numericKeys){const value=items.reduce((sum,row)=>sum+Number(row[key]||0),0);out[key]=["total_cost","total_sale_price","total_discount_price"].includes(key)?Math.round(value*100)/100:value;}return out;};
 const groups=new Map<string,any[]>();
 for(const row of rows){const values=dimensions.map(d=>normalizedDimensionValue(row,d)),key=JSON.stringify(values);if(!groups.has(key))groups.set(key,[]);groups.get(key)!.push(row);}
 const nodes=Array.from(groups.entries()).map(([key,items])=>{const values=JSON.parse(key);return {name:values.join(" "),filters:dimensions.map((dimension,index)=>({dimension,value:values[index]})),...metrics(items)};}).sort((a,b)=>b.quantity-a.quantity||a.name.localeCompare(b.name,"ar"));
 return {dimensions,nodes,overall:metrics(rows),count:rows.length};
}
let inventoryCache: { rows: any[]; expiresAt: number } | null = null;
let inventoryLoad: Promise<any[]> | null = null;
async function getInventoryRows(db: any) {
  if (inventoryCache && inventoryCache.expiresAt > Date.now()) return inventoryCache.rows;
  if (!inventoryLoad) {
    inventoryLoad = (async () => {
      const rows: any[] = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await db.from("2026").select(columns)
          .order("row_no", { ascending: true }).range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = data || [];
        rows.push(...batch);
        if (batch.length < pageSize) break;
      }
      inventoryCache = { rows, expiresAt: Date.now() + 15000 };
      return rows;
    })().finally(() => { inventoryLoad = null; });
  }
  return await inventoryLoad;
}
function invalidateInventoryCache() { inventoryCache = null; }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const secretEnv = Deno.env.get("SUPABASE_SECRET_KEYS");
    const secret = secretEnv ? JSON.parse(secretEnv).default : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !secret) throw new Error("Server configuration missing");
    const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const body = await req.json();
    const action = String(body.action || "");

    if (action === "login") {
      const password = String(body.password || "");
      if (!password || password.length > 256) return json({ error: "أدخل كلمة المرور." }, 400);
      const { data: users, error } = await db.from("pass").select("user_id,is_admin").eq("password", password).eq("user_status", true).limit(2);
      if (error) throw error;
      if (!users || users.length !== 1) return json({ error: "كلمة المرور غير صحيحة أو الحساب غير مفعّل." }, 401);
      const token = makeToken();
      const tokenHash = await digest(token);
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
      const { error: sessionError } = await db.from("app_sessions").insert({ token_hash: tokenHash, user_id: users[0].user_id, expires_at: expiresAt });
      if (sessionError) throw sessionError;
      const { error: logError } = await db.from("pass_log").insert({ user_id: users[0].user_id });
      if (logError) throw logError;
      return json({ token, expires_at: expiresAt, is_admin: !!users[0].is_admin });
    }

    const auth = req.headers.get("authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token || token.length > 256) return json({ error: "انتهت الجلسة. سجّل الدخول مجدداً." }, 401);
    const tokenHash = await digest(token);
    const { data: session, error: sessionError } = await db.from("app_sessions")
      .select("user_id,expires_at,pass(user_status,is_admin)")
      .eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session || !session.pass?.user_status) return json({ error: "الجلسة غير صالحة. سجّل الدخول مجدداً." }, 401);

    if (action === "admin_status") return json({ is_admin: !!session.pass?.is_admin });

    if (action === "import_inventory") {
      if (!session.pass?.is_admin) return json({ error: "ليست لديك صلاحية الاستيراد." }, 403);
      if (!Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 10000) return json({ error: "عدد صفوف الاستيراد غير صالح." }, 400);
      const { data, error } = await db.rpc("replace_stock_inventory", { p_rows: body.rows });
      if (error) throw error;
      invalidateInventoryCache();
      return json({ result: data });
    }

    if (action === "logout") {
      await db.from("app_sessions").delete().eq("token_hash", tokenHash);
      return json({ ok: true });
    }

    if (action === "search") {
      const q = String(body.query || "").trim().toLocaleLowerCase().replace(/[(),%_*\\\\]/g, " ").trim();
      if (!q) return json({ items: [] });
      const { data, error } = await db.from("2026").select(columns)
        .or(["barcode","item_no","item_name","brand","item_category","group_name"].map((column) => column + ".ilike.*" + q + "*").join(","))
        .order("row_no", { ascending: true }).limit(80);
      if (error) throw error;
      return json({ items: data || [] });
    }

    if (action === "inventory_snapshot") {
      const rows = await getInventoryRows(db);
      return json({ items: rows, count: rows.length });
    }

    if (action === "summary" || action === "analysis" || action === "filtered_items" || action === "filter_options") {
      const rows = await getInventoryRows(db);
      if (action === "summary") return json({ summary: summarize(rows), count: rows.length });
      if (action === "analysis") {
        const requested=Array.isArray(body.dimensions)?body.dimensions.map((v:any)=>String(v)):[];
        const dimensions=requested.filter((v:string,i:number)=>Object.prototype.hasOwnProperty.call(dimensionColumns,v)&&requested.indexOf(v)===i);
        const filters=Array.isArray(body.filters)?body.filters:[];
        if(!dimensions.length||dimensions.length>4||dimensions.length!==requested.length||!validateFilters(filters))return json({error:"خيارات التحليل غير صحيحة."},400);
        return json(aggregateDimensions(applyDimensionFilters(rows,filters),dimensions));
      }
      if (action === "filtered_items") {
        const filters=Array.isArray(body.filters)?body.filters:[];
        if(!filters.length||!validateFilters(filters))return json({error:"معايير التصفية غير صحيحة."},400);
        const items=applyDimensionFilters(rows,filters);return json({items,count:items.length});
      }
      if (action === "filter_options") {
        const filters=Array.isArray(body.filters)?body.filters:[];
        if(!validateFilters(filters))return json({error:"معايير التصفية غير صحيحة."},400);
        const query=String(body.query||"").trim().toLocaleLowerCase(),filteredRows=applyDimensionFilters(rows,filters);
        const chosen=new Set(filters.map((x:any)=>x.dimension)),options:any[]=[];
        for(const dimension of Object.keys(dimensionColumns)){
          if(chosen.has(dimension))continue;const values=new Set<string>();
          for(const row of filteredRows){const value=normalizedDimensionValue(row,dimension);if(value.toLocaleLowerCase().includes(query))values.add(value);}
          Array.from(values).sort((a,b)=>a.localeCompare(b,"ar")).slice(0,12).forEach(value=>options.push({dimension,value}));
        }
        return json({options});
      }
    }

    if (action === "item") {
      const id = Number(body.id);
      if (!Number.isInteger(id)) return json({ error: "معرّف الصنف غير صحيح." }, 400);
      const { data, error } = await db.from("2026").select(columns).eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "الصنف غير موجود." }, 404);
      return json({ item: data });
    }

    if (action === "update_prices" || action === "update_discount") {
      const id = Number(body.id);
      const updates: Record<string, number> = {};
      if (body.sale_price !== undefined) {
        const salePrice = Number(body.sale_price);
        if (!Number.isFinite(salePrice) || salePrice < 0) return json({ error: "تحقق من سعر البيع." }, 400);
        updates.sale_price = salePrice;
      }
      if (body.discount_price !== undefined) {
        const discountPrice = Number(body.discount_price);
        if (!Number.isFinite(discountPrice) || discountPrice < 0) return json({ error: "تحقق من سعر التخفيض." }, 400);
        updates.discount_price = discountPrice;
      }
      if (!Number.isInteger(id) || Object.keys(updates).length === 0) return json({ error: "بيانات الأسعار غير صحيحة." }, 400);
      const { data: current, error: readError } = await db.from("2026").select("quantity").eq("id", id).maybeSingle();
      if (readError) throw readError;
      if (!current) return json({ error: "الصنف غير موجود." }, 404);
      const quantity = Number(current.quantity || 0);
      if (updates.sale_price !== undefined) updates.total_sale_price = Math.round(updates.sale_price * quantity * 100) / 100;
      if (updates.discount_price !== undefined) updates.total_discount_price = Math.round(updates.discount_price * quantity * 100) / 100;
      const { data, error } = await db.from("2026").update(updates).eq("id", id).select(columns).single();
      if (error) throw error;
      invalidateInventoryCache();
      return json({ item: data, message: "تم حفظ الأسعار." });
    }

    return json({ error: "طلب غير معروف." }, 400);
  } catch (error) {
    console.error(error);
    return json({ error: "حدث خطأ أثناء الاتصال بقاعدة البيانات." }, 500);
  }
});