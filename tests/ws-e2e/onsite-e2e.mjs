// On-site flows over HTTP. Usage: node tests/ws-e2e/onsite-e2e.mjs [on|shadow|off]
import { ObjectId, seed, connect, http, loginAll, PHONES, check, day, J, rmaBody, summary } from "./lib.mjs";
const MODE = process.argv[2] || "on"; const ON = MODE === "on", OFF = MODE === "off", SH = MODE === "shadow";
const ids = await seed(); const { client, db } = await connect(); const T = await loginAll(PHONES);
for (const F of ["A", "B"]) await db.collection("firms").updateOne({ _id: ids["firm" + F] }, { $set: { serialAnchorMode: MODE } });
let n = 0; const sn = (p) => `${p}${String(++n).padStart(4, "0")}`;
const create = (serial, date, over = {}, tok = T.empA, phone = "9876543210") => http("POST", "/api/on-site/requests", { token: tok, body: { customerDetails: { name: "Rahul", phone, address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" }, billingDetails: date === null ? {} : { billingDate: date }, notifyCustomer: false, ...over } });
const patch = (id, body, tok = T.empA, serial) => http("PATCH", `/api/on-site/requests/${id}`, { token: tok, body: { customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" }, ...body } });
const ticket = (id) => db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) });
const anchor = (tok, q) => http("GET", `/api/serial-anchors?${q}`, { token: tok });
console.log(`== [${MODE}] on-site`);
{
  const s = sn("OS");
  const a = await create(s, null);
  check("O1", ON ? "new serial without a date -> 400 PURCHASE_DATE_REQUIRED" : "accepted (not on)", ON ? a.status === 400 && a.json?.code === "PURCHASE_DATE_REQUIRED" : a.status === 200, J(a));
  const b = await create(s, "2026-02-05");
  check("O2", "create with date ok", b.status === 200 && b.json.success, J(b));
  if (ON) check("O2b", "response purchaseDate 2026-02-05 source first_registration", b.json.purchaseDate === "2026-02-05" && b.json.purchaseDateSource === "first_registration", J(b.json));
  const c = await create(s, "2026-06-06", {}, T.empA, "9111111111");
  const tc = await ticket(c.json.id);
  check("O3", ON ? "2nd ticket other customer other date: anchored date stored, typed kept" : SH ? "shadow: typed kept + anchorCheck" : "off: typed kept", ON ? day(tc.billingDetails.billingDate) === "2026-02-05" && day(tc.billingDetails.typedPurchaseDate) === "2026-06-06" : SH ? day(tc.billingDetails.billingDate) === "2026-06-06" && !!tc.billingDetails.anchorCheck : day(tc.billingDetails.billingDate) === "2026-06-06", J(tc.billingDetails));
  const d = await create(s, null, {}, T.empA, "9222222222");
  check("O4", ON ? "3rd ticket with NO date (serial anchored) accepted, date filled" : "ok", d.status === 200 && (!ON || d.json.purchaseDate === "2026-02-05"), J(d));
  // edit locked
  const p = await patch(c.json.id, { billingDetails: { billingDate: "2026-07-07" } }, T.empA, s);
  const tp = await ticket(c.json.id);
  check("O5", ON ? "PATCH with another date: locked, anchored date stays, locked=true" : "patch ok", p.status === 200 && (!ON || (day(tp.billingDetails.billingDate) === "2026-02-05" && p.json.locked === true)), J(p));
  // same-job fix: only ticket
  const s2 = sn("OS"); const t1 = await create(s2, "2026-02-05");
  const f = await patch(t1.json.id, { billingDetails: { billingDate: "2026-01-05" } }, T.empA, s2);
  if (ON) check("O6", "only ticket: date fix moves anchor", f.status === 200 && day((await db.collection("serialPurchaseAnchors").findOne({ firmId: ids.firmA, serialKey: s2 })).purchaseDate) === "2026-01-05", J(f));
  const t2 = await create(s2, "2026-01-05", {}, T.empA, "9333333333");
  const f2 = await patch(t1.json.id, { billingDetails: { billingDate: "2026-03-03" } }, T.empA, s2);
  if (ON) check("O7", "after a second ticket the fix is refused", day((await ticket(t1.json.id)).billingDetails.billingDate) === "2026-01-05", J(f2));
  // invalid date
  if (ON) { const bad = await create(sn("OS"), "2099-01-01"); check("O8", "future date on create -> 4xx with PURCHASE_DATE_INVALID", bad.status === 400, J(bad)); }
  // placeholder
  const ph = await create("NO SN", null); check("O9", "placeholder serial needs no date, nothing anchored", ph.status === 200 && !(await db.collection("serialPurchaseAnchors").findOne({ serialKey: "NO SN" })), J(ph));
  const noSerial = await create("", null); check("O10", "ticket without serial still works", noSerial.status === 200, J(noSerial));
  // cross-firm
  const xf = await patch(t1.json.id, { billingDetails: { billingDate: "2026-03-03" } }, T.empB, s2);
  check("O11", "firm B employee cannot patch firm A ticket", xf.status === 404 || xf.status === 403, J(xf));
  // RMA then on-site same serial
  const s3 = sn("MIX");
  const rma = await http("POST", "/api/employee/service-requests", { token: T.empA, body: rmaBody(ids, "A", [{ serial: s3, date: "2026-02-05" }]) });
  const o = await create(s3, "2026-09-09", {}, T.empA, "9444444444");
  if (ON) check("O12", "on-site after RMA for same serial gets the RMA's date", o.json.purchaseDate === "2026-02-05", J(o.json));
  // engineer warranty check
  if (!OFF) {
    const w = await http("GET", `/api/on-site/requests/${o.json.id}/warranty`, { token: T.engA });
    console.log("   info: engineer GET warranty ->", w.status, J(w.json).slice(0, 250));
  }
  // serial-history
  const h = await http("GET", `/api/on-site/serial-history?serial=${s3}`, { token: T.empA });
  check("O13", OFF ? "off: history has no anchor" : "serial-history carries anchor", OFF ? !h.json?.history?.anchor : h.json?.history?.anchor?.purchaseDate === "2026-02-05", J(h.json).slice(0, 300));
}
await client.close(); summary();
