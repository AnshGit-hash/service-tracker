// Shared helpers for the WS black-box run: HTTP against `next dev` (WS_BASE) + read-only/seed access to the *_test DB.
import { MongoClient, ObjectId } from "mongodb";
import { PASSWORD, seed } from "./seed.mjs";
export { ObjectId, seed };
export const BASE = process.env.WS_BASE || "http://127.0.0.1:3300";
export const results = [];
let ip = 1;
export async function connect() { const c = await MongoClient.connect(process.env.MONGODB_URI); return { client: c, db: c.db(process.env.MONGODB_DB) }; }
export async function http(method, path, { body, token, raw } = {}) {
  const h = { "x-real-ip": `10.55.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}` };
  if (body !== undefined || raw !== undefined) h["content-type"] = "application/json";
  if (token) h.authorization = `Bearer ${token}`;
  const r = await fetch(BASE + path, { method, headers: h, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined });
  const t = await r.text(); let json = null; try { json = JSON.parse(t); } catch {}
  return { status: r.status, json, text: t };
}
export async function loginAll(phones) {
  const out = {};
  for (const [k, ph] of Object.entries(phones)) {
    const r = await http("POST", "/api/auth/login", { body: { identifier: ph, password: PASSWORD } });
    if (!r.json?.token) throw new Error(`login ${k}: ${r.status} ${r.text.slice(0, 200)}`);
    out[k] = r.json.token;
  }
  return out;
}
export const PHONES = { adminA: "9100000011", empA: "9100000012", engA: "9100000013", empNoMod: "9100000014", adminB: "9100000021", empB: "9100000022" };
export function check(id, desc, pass, evidence = "") { results.push({ id, desc, pass: !!pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${id}  ${desc}${pass ? "" : "  :: " + String(evidence).slice(0, 400)}`); }
export const day = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);
export const J = (x) => JSON.stringify(x);
export function rmaBody(ids, F, items, contact) {
  return { contactId: String(contact ?? ids["ct" + F]), servicedProducts: [{ productId: String(ids["pr" + F]), productName: `Split AC ${F}`, modelNo: `X1${F}`, companyId: String(ids["co" + F]), companyName: `Acme${F}`, quantity: items.length,
    items: items.map((i) => ({ serialNumber: i.serial, problemDescription: i.problem ?? "Not cooling", purchaseDate: i.date ?? "", inWarranty: true, serviceCharge: 0, ...(i.extra || {}) })) }], billReferenceNo: "", overallServiceCharge: 0 };
}
export function summary() { const f = results.filter((r) => !r.pass); console.log(`\n${results.length - f.length}/${results.length} passed`); if (f.length) { console.log("FAILED:", f.map((x) => x.id).join(", ")); process.exitCode = 1; } }
