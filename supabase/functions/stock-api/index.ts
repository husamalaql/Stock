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
function aggregateDimensions(rows:any[],dimensions:string[]){
  const numericKeys=["quantity","qty_in","qty_out","negative_qty","total_cost","total_sale_price","total_discount_price"];
  const metrics=(items:any[])=>{
    const out:any={items:items.length};
    for(const key of numericKeys){
      const value=items.reduce((sum,row)=>sum+Number(row[key]||0),0);
      out[key]=key==="total_cost"||key==="total_sale_price"||key==="total_discount_price"?Math.round(value*100)/100:value;
    }
    return out;
  };
  const build=(subset:any[],depth:number):any[]=>{
    const column=dimensionColumns[dimensions[depth]];
    const groups=new Map<string,any[]>();
    for(const row of subset){
      const raw=row[column];
      const value=String(raw??"").trim()||(column==="item_category"?"غير مصنف":"غير محدد");
      if(!groups.has(value))groups.set(value,[]);
      groups.get(value)!.push(row);
    }
    return Array.from(groups.entries()).map(([name,groupRows])=>({
      name,...metrics(groupRows),
      children:depth+1<dimensions.length?build(groupRows,depth+1):[]
    })).sort((a,b)=>b.quantity-a.quantity||a.name.localeCompare(b.name,"ar"));
  };
  return {dimensions,nodes:dimensions.length?build(rows,0):[],overall:metrics(rows),count:rows.length};
}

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
      const { data: users, error } = await db.from("pass").select("user_id").eq("password", password).eq("user_status", true).limit(2);
      if (error) throw error;
      if (!users || users.length !== 1) return json({ error: "كلمة المرور غير صحيحة أو الحساب غير مفعّل." }, 401);
      const token = makeToken();
      const tokenHash = await digest(token);
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
      const { error: sessionError } = await db.from("app_sessions").insert({ token_hash: tokenHash, user_id: users[0].user_id, expires_at: expiresAt });
      if (sessionError) throw sessionError;
      const { error: logError } = await db.from("pass_log").insert({ user_id: users[0].user_id });
      if (logError) throw logError;
      return json({ token, expires_at: expiresAt });
    }

    const auth = req.headers.get("authorization") || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token || token.length > 256) return json({ error: "انتهت الجلسة. سجّل الدخول مجدداً." }, 401);
    const tokenHash = await digest(token);
    const { data: session, error: sessionError } = await db.from("app_sessions")
      .select("user_id,expires_at,pass(user_status)")
      .eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session || !session.pass?.user_status) return json({ error: "الجلسة غير صالحة. سجّل الدخول مجدداً." }, 401);

    if (action === "logout") {
      await db.from("app_sessions").delete().eq("token_hash", tokenHash);
      return json({ ok: true });
    }

    if (action === "summary" || action === "search" || action === "analysis" || action === "filtered_items") {
      // Supabase may cap each REST response at 1000 rows even when limit is higher.
      // Read deterministic pages so reports and searches always include the full inventory.
      const rows: any[] = [];
      const pageSize = 500;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await db.from("2026").select(columns)
          .order("row_no", { ascending: true }).range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = data || [];
        rows.push(...batch);
        if (batch.length < pageSize) break;
      }
      if (action === "summary") return json({ summary: summarize(rows), count: rows.length });
      if (action === "analysis") {
        const requested = Array.isArray(body.dimensions) ? body.dimensions.map((v:any)=>String(v)) : [];
        const dimensions = requested.filter((v:string,i:number)=>Object.prototype.hasOwnProperty.call(dimensionColumns,v)&&requested.indexOf(v)===i);
        if (!dimensions.length || dimensions.length > 4 || dimensions.length !== requested.length) return json({ error: "خيارات التحليل غير صحيحة." }, 400);
        return json(aggregateDimensions(rows,dimensions));
      }
      if (action === "filtered_items") {
        const filters = Array.isArray(body.filters) ? body.filters : [];
        if (!filters.length || filters.length > 4) return json({ error: "معايير الفرز غير صحيحة." }, 400);
        const seen = new Set<string>();
        for (const filter of filters) {
          if (!filter || typeof filter.dimension !== "string" ||
              !Object.prototype.hasOwnProperty.call(dimensionColumns, filter.dimension) ||
              typeof filter.value !== "string" || !filter.value.trim() || filter.value.length > 256 ||
              seen.has(filter.dimension)) {
            return json({ error: "معايير الفرز غير صحيحة." }, 400);
          }
          seen.add(filter.dimension);
        }
        const items = rows.filter((row:any) => filters.every((filter:any) => {
          const column = dimensionColumns[filter.dimension];
          const value = String(row[column] ?? "").trim() ||
            (column === "item_category" ? "غير مصنف" : "غير محدد");
          return value === filter.value;
        }));
        return json({ items, count: items.length });
      }
      const q = String(body.query || "").trim().toLocaleLowerCase();
      if (!q) return json({ items: [] });
      const matches = rows.filter((r: any) => [r.barcode, r.item_no, r.item_name, r.brand, r.item_category, r.group_name]
        .some((v) => String(v ?? "").toLocaleLowerCase().includes(q))).slice(0, 80);
      return json({ items: matches });
    }

    if (action === "item") {
      const id = Number(body.id);
      if (!Number.isInteger(id)) return json({ error: "معرّف الصنف غير صحيح." }, 400);
      const { data, error } = await db.from("2026").select(columns).eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "الصنف غير موجود." }, 404);
      return json({ item: data });
    }

    if (action === "update_discount") {
      const id = Number(body.id);
      const price = Number(body.discount_price);
      if (!Number.isInteger(id) || !Number.isFinite(price) || price < 0) return json({ error: "تحقق من سعر التخفيض." }, 400);
      const { data, error } = await db.from("2026").update({ discount_price: price }).eq("id", id).select(columns).single();
      if (error) throw error;
      return json({ item: data, message: "تم حفظ سعر التخفيض." });
    }

    return json({ error: "طلب غير معروف." }, 400);
  } catch (error) {
    console.error(error);
    return json({ error: "حدث خطأ أثناء الاتصال بقاعدة البيانات." }, 500);
  }
});