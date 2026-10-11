// Re-test after the WS fix round (T-127). Usage: node tests/ws-e2e/retest-e2e.mjs [on|shadow|off]
// Covers WS-CR-001/002/003/005/006/012, WS-BUG-001..004, placeholders, grandfather review API, on-site date order, warranty check.
import { ObjectId, seed, connect, http, loginAll, PHONES, check, day, J, rmaBody, summary } from "./lib.mjs";
const MODE = process.argv[2] || "on";
const ON = MODE === "on", SH = MODE === "shadow", OFF = MODE === "off";
const ids = await seed();
const { client, db } = await connect();
const T = await loginAll(PHONES);
for (const F of ["A", "B"]) await db.collection("firms").updateOne({ _id: ids["firm" + F] }, { $set: { serialAnchorMode: MODE } });
let n = 0; const sn = (p) => `${p}${String(++n).padStart(4, "0")}`;
const createRma = (F, items, tok = T["emp" + F], contact) => http("POST", "/api/employee/service-requests", { token: tok, body: rmaBody(ids, F, items, contact) });
const editRma = (F, id, items, tok = T["emp" + F]) => http("PUT", `/api/employee/service-requests/${id}`, { token: tok, body: rmaBody(ids, F, items) });
const anchor = (tok, q) => http("GET", `/api/serial-anchors?${q}`, { token: tok });
const dbRma = (id) => db.collection("serviceRequests").findOne({ _id: new ObjectId(id) });
const dbItem = async (id, s) => (await dbRma(id)).servicedProducts.flatMap((p) => p.items).find((i) => i.serialNumber === s);
const dbAnchor = (F, s) => db.collection("serialPurchaseAnchors").findOne({ firmId: ids["firm" + F], serialKey: s.trim().replace(/\s+/g, " ").toUpperCase() });
async function otp(F, rmaId, s) { await db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 6e5), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: [s] } } }); }
const closeItem = async (F, id, s) => { await otp(F, id, s); return http("PUT", `/api/employee/service-requests/${id}/batch-status-update`, { token: T["emp" + F], body: { otp: "123456", updates: [{ serialNumber: s, newStatus: "closed", details: { notes: "done" } }] } }); };
const replace = async (F, id, o, nw) => { await otp(F, id, o); return http("PUT", `/api/employee/service-requests/${id}/batch-status-update`, { token: T["emp" + F], body: { otp: "123456", updates: [{ serialNumber: o, newStatus: "same_day_replacement", details: { replacements: [{ oldSerial: o, newSerial: nw }], notes: "doa" } }] } }); };
const osCreate = (serial, date, tok = T.empA, phone = "9876543210") => http("POST", "/api/on-site/requests", { token: tok, body: { customerDetails: { name: "Rahul", phone, address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" }, billingDetails: date === null ? {} : { billingDate: date }, notifyCustomer: false } });
const sec = (t) => console.log(`\n== [${MODE}] ${t}`);
const istDay = (d = new Date()) => new Date(d.getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
const addDays = (s, k) => new Date(Date.parse(s + "T00:00:00Z") + k * 864e5).toISOString().slice(0, 10);

sec("A WS-CR-001: forced anchor-store failure (collection rejects every write)");
{
  await createRma("A", [{ serial: sn("WARM"), date: "2026-01-01" }]); // make sure the collection + indexes exist
  const coll = "serialPurchaseAnchors";
  const existing = sn("PRE"); const pre = await createRma("A", [{ serial: existing, date: "2026-02-05" }]);
  await db.command({ collMod: coll, validator: { $jsonSchema: { bsonType: "object", required: ["__never__"] } }, validationLevel: "strict", validationAction: "error" });
  try {
    const s = sn("DOWN");
    const c = await createRma("A", [{ serial: s, date: "2026-03-03" }]);
    if (SH || OFF) {
      check("A1", "RMA create succeeds with the typed date although the anchor store rejects writes", c.status === 201, J(c));
      if (c.status === 201) check("A1b", "the job stored the typed date", day((await dbItem(c.json.id, s)).purchaseDate) === "2026-03-03");
    } else {
      check("A1", "mode on: the anchor decides, create refused (4xx/5xx) and no job saved", c.status >= 400 && (await db.collection("serviceRequests").countDocuments({ "servicedProducts.items.serialNumber": s })) === 0, J(c).slice(0, 300));
    }
    const e = await editRma("A", pre.json.id, [{ serial: existing, date: "2026-04-04" }]);
    if (SH || OFF) check("A2", "RMA edit succeeds in shadow while the anchor store is failing", e.status === 200, J(e).slice(0, 300));
    else console.log("   info: mode on edit with failing store ->", e.status);
    // challan swap receive
    if (SH) {
      const sw = sn("SW"), swNew = sn("SWN");
      const rs = await db.command({ collMod: coll, validator: {}, validationLevel: "off" }); // allow the setup registration
      const r0 = await createRma("A", [{ serial: sw, date: "2026-02-05" }]);
      await db.command({ collMod: coll, validator: { $jsonSchema: { bsonType: "object", required: ["__never__"] } }, validationLevel: "strict", validationAction: "error" });
      const scId = new ObjectId();
      await db.collection("service_contacts").insertOne({ _id: scId, firmId: ids.firmA, name: "SC", phone: "9300000001", address: "x", createdAt: new Date() });
      const ch = await http("POST", "/api/firm-admin/transport-challans", { token: T.adminA, body: { serviceCenterId: String(scId), serviceCenterName: "SC", items: [{ serviceRequestId: r0.json.id, rmaCode: r0.json.rmaCode, customerName: "Rahul A", serialNumber: sw, productName: "Split AC A", modelNo: "X1A", problemDescription: "x", status: "in_for_service" }] } });
      await http("PUT", `/api/firm-admin/transport-challans/${ch.json._id}/status`, { token: T.adminA, body: { status: "sent", logistics: { mode: "courier", totalCourierCharge: 0 } } });
      const rc = await http("POST", "/api/firm-admin/transport-challans/receive", { token: T.adminA, body: { items: [{ originChallanId: ch.json._id, serialNumber: sw, action: "replaced", repairCost: "0", newSerialNumber: swNew, remarks: "" }] } });
      const saved = await db.collection("transportChallans").findOne({ _id: new ObjectId(ch.json._id) });
      check("A3", "challan receive commits although linking fails", rc.status === 200 && saved.items[0].received === true, J(rc).slice(0, 300));
      const back = (await dbRma(r0.json.id)).statusUpdates.filter((u) => u.status === "back_from_service");
      check("A4", "WS-CR-016: back_from_service written once; WS-CR-007: shadow writes no newSerialNumber to the job", back.length === 1 && back[0].details?.newSerialNumber === undefined, J(back.map((b) => b.details)));
    }
    // view endpoint with failing store: not a 500 for reads
    const v = await anchor(T.empA, `serial=${existing}`);
    console.log("   info: view with write-rejecting store ->", v.status);
  } finally {
    await db.command({ collMod: coll, validator: {}, validationLevel: "off" });
  }
}

sec("B WS-CR-003 server + WS-BUG-001: closed items");
{
  const s = sn("CLS");
  const r1 = await createRma("A", [{ serial: s, date: "2026-02-05" }]);
  await closeItem("A", r1.json.id, s);
  const before = await dbItem(r1.json.id, s);
  const e = await editRma("A", r1.json.id, [{ serial: s, date: "2026-01-05", extra: { inWarranty: false, serviceCharge: 500 } }]);
  const after = await dbItem(r1.json.id, s);
  check("B1", ON ? "edit of a request with a closed item: inWarranty, serviceCharge and date unchanged" : "shadow/off keep today's behaviour (form wins) - by design, guard is mode on only", e.status === 200 && (!ON || (after.inWarranty === before.inWarranty && (after.serviceCharge ?? 0) === (before.serviceCharge ?? 0) && day(after.purchaseDate) === day(before.purchaseDate))), J({ st: e.status, b: [before.inWarranty, before.serviceCharge, day(before.purchaseDate)], a: [after.inWarranty, after.serviceCharge, day(after.purchaseDate)] }));
  if (!OFF) {
    const v = (await anchor(T.empA, `serial=${s}&jobKind=rma&jobId=${r1.json.id}`)).json.anchor;
    if (ON) check("B2", "WS-BUG-001: view for the closed only job: canEditOnThisJob=false, locked, lockedReason anchored", v.canEditOnThisJob === false && v.locked === true && v.lockedReason === "anchored", J(v));
    else check("B2", "shadow: never locked", v.locked === false);
  }
  // an open item beside a closed one, both on the same request: the open one stays editable
  const s2 = sn("CLS"), s3 = sn("CLS");
  const r2 = await createRma("A", [{ serial: s2, date: "2026-02-05" }, { serial: s3, date: "2026-02-05" }]);
  await closeItem("A", r2.json.id, s2);
  const e2 = await editRma("A", r2.json.id, [{ serial: s2, date: "2026-02-05", extra: { inWarranty: false, serviceCharge: 700 } }, { serial: s3, date: "2026-02-05", extra: { inWarranty: false, serviceCharge: 300 } }]);
  const c = await dbItem(r2.json.id, s2), o = await dbItem(r2.json.id, s3);
  check("B3", "closed item keeps flag/charge (mode on only), the open item beside it takes the edit", e2.status === 200 && (!ON || (c.inWarranty === true && (c.serviceCharge ?? 0) === 0)) && o.inWarranty === false && o.serviceCharge === 300, J({ st: e2.status, c: [c.inWarranty, c.serviceCharge], o: [o.inWarranty, o.serviceCharge] }));
}

sec("C WS-BUG-002 / WS-CR-006: strict dates, shadow keeps typed dates");
{
  const cases = [["2026-02-30", false], ["05/02/2026", false], ["2026-2-5", false], ["20260205", false], ["2026-02-05 ", null], ["2026-02-05T20:00:00.000Z", true], ["2026-02-29", false], ["2024-02-29", true], ["0000-00-00", false], ["not-a-date", false]];
  for (const [d, ok] of cases) {
    const s = sn("DT"); const r = await createRma("A", [{ serial: s, date: d }]);
    if (ON) {
      if (ok === null) console.log(`   info: '${d}' -> ${r.status} ${r.json?.code || ""} ${r.json?.items?.[0]?.purchaseDate || ""}`);
      else check(`C-${d}`, ok ? "valid -> 201" : "invalid -> 400 PURCHASE_DATE_INVALID", ok ? r.status === 201 : r.status === 400 && r.json?.code === "PURCHASE_DATE_INVALID", J(r).slice(0, 200));
    } else if (SH) {
      const it = r.status === 201 ? await dbItem(r.json.id, s) : null;
      check(`C-${d}`, "shadow: save succeeds (never rejected)", r.status === 201, J(r).slice(0, 200));
      if (!ok && r.status === 201) console.log(`   info: shadow '${d}' stored=${it.purchaseDate && new Date(it.purchaseDate).toISOString?.()} anchorCheck=${J(it.anchorCheck)} anchor=${!!(await dbAnchor("A", s))}`);
    } else check(`C-${d}`, "off: unchanged behaviour, never 400 for the date", r.status !== 400 || r.json?.code !== "PURCHASE_DATE_INVALID", J(r).slice(0, 200));
  }
  if (SH) {
    // typed date differs from anchor: stored typed, anchorCheck shows it
    const s = sn("SHC"); await createRma("A", [{ serial: s, date: "2026-02-05" }]);
    const r = await createRma("A", [{ serial: s, date: "2026-03-20" }], T.empA, ids.ct2A); const it = await dbItem(r.json.id, s);
    check("C-sh1", "shadow second job keeps its typed date and records anchorCheck", day(it.purchaseDate) === "2026-03-20" && it.anchorCheck && day(it.anchorCheck.anchorDate) === "2026-02-05", J(it.anchorCheck));
    const bad = sn("SHC"); const rb = await createRma("A", [{ serial: bad, date: "2026-02-30" }]); const ib = rb.status === 201 ? await dbItem(rb.json.id, bad) : null;
    console.log("   info: shadow feb30 -> stored", ib && ib.purchaseDate, "anchorCheck", J(ib?.anchorCheck));
    const fut = sn("SHC"); const rf = await createRma("A", [{ serial: fut, date: "2099-01-01" }]);
    check("C-sh2", "shadow future date: saved (typed kept), not rejected", rf.status === 201, J(rf).slice(0, 200));
  }
  if (ON) {
    const today = istDay(), tmr = addDays(today, 1);
    const a = await createRma("A", [{ serial: sn("IST"), date: today }]); const b = await createRma("A", [{ serial: sn("IST"), date: tmr }]);
    check("C-ist1", `IST today (${today}) accepted`, a.status === 201, J(a).slice(0, 200));
    check("C-ist2", `IST tomorrow (${tmr}) refused`, b.status === 400 && b.json?.code === "PURCHASE_DATE_INVALID", J(b).slice(0, 200));
  }
}

sec("D WS-BUG-004: IST day in labels");
if (!OFF) {
  const s = sn("ISTL"); await createRma("A", [{ serial: s, date: "2026-02-05" }]);
  await db.collection("serialPurchaseAnchors").updateOne({ firmId: ids.firmA, serialKey: s }, { $set: { "firstRegistration.at": new Date("2026-10-11T20:30:00Z") } });
  const a = (await anchor(T.empA, `serial=${s}`)).json.anchor;
  check("D1", "registered 02:00 IST on 12 Oct: label and firstRegisteredOn say 12 Oct", /12 Oct 2026/.test(a.label || "") && a.root?.firstRegisteredOn === "2026-10-12", J({ l: a.label, r: a.root }));
  const doc = await dbAnchor("A", s); console.log("   info: anchor.firstRegistration keys", Object.keys(doc.firstRegistration || {}).join());
}

sec("E WS-BUG-003: replacementDetails.newSerial rename");
{
  const sl = sn("LEG"), sl2 = sn("LEGN");
  const rl = await createRma("A", [{ serial: sl, date: "2026-02-05" }]);
  const ren = await http("PUT", `/api/employee/service-requests/${rl.json.id}/items/${sl}/status`, { token: T.empA, body: { status: "in_for_service", details: { notes: "x" }, replacementDetails: { newSerial: sl2 } } });
  const items = (await dbRma(rl.json.id)).servicedProducts.flatMap((p) => p.items).map((i) => i.serialNumber);
  console.log("   info: rename ->", ren.status, items.join(), "anchor(new)=", !!(await dbAnchor("A", sl2)), "anchor(old)=", !!(await dbAnchor("A", sl)), ren.json?.error || "");
  if (ON) {
    const vnew = (await anchor(T.empA, `serial=${sl2}`)).json.anchor;
    check("E1", "after the rename the new serial is linked to / inherits the old serial's date (or the rename is refused)", ren.status >= 400 || (vnew.purchaseDate === "2026-02-05"), J(vnew));
  }
}

sec("F Placeholders: lists, validation, effect");
{
  const get = (tok, q = "") => http("GET", `/api/firm-admin/serial-anchors/placeholders${q}`, { token: tok });
  const put = (tok, values, q = "") => http("PUT", `/api/firm-admin/serial-anchors/placeholders${q}`, { token: tok, body: { values } });
  const g0 = await get(T.adminA);
  check("F1", "GET returns the list shape (values[] + builtIn) for the firm admin", g0.status === 200 && Array.isArray(g0.json?.values), J(g0).slice(0, 300));
  console.log("   info: GET keys", Object.keys(g0.json || {}).join(), "builtIn sample", J(g0.json?.builtIn)?.slice(0, 200));
  check("F2", "employee 403, anonymous 401, engineer 403", (await get(T.empA)).status === 403 && (await get(undefined)).status === 401 && (await get(T.engA)).status === 403);
  check("F3", "PUT as employee 403", (await put(T.empA, ["X"])).status === 403);
  for (const [lbl, vals] of [["501 entries", Array.from({ length: 501 }, (_, i) => "V" + i)], ["65-char entry", ["x".repeat(65)]], ["empty entry", [""]], ["non-array", "abc"], ["number entry", [5]], ["object entry", [{ $ne: 1 }]]]) {
    const r = await put(T.adminA, vals);
    check(`F4-${lbl}`, `PUT ${lbl} -> 400 PLACEHOLDER_LIST_INVALID`, r.status === 400 && r.json?.code === "PLACEHOLDER_LIST_INVALID", J(r).slice(0, 200));
  }
  const ok500 = await put(T.adminA, Array.from({ length: 500 }, (_, i) => "V" + i)); check("F5", "exactly 500 entries accepted", ok500.status === 200, J(ok500).slice(0, 200));
  const norm = await put(T.adminA, ["  junk  one ", "JUNK ONE", "junk one", "x".repeat(64)]);
  check("F6", "values trimmed, space-collapsed, upper-cased, de-duplicated", norm.status === 200 && norm.json.values.filter((v) => v === "JUNK ONE").length === 1 && norm.json.values.length === 2, J(norm.json));
  await put(T.adminA, []);
  // effect
  const s = sn("PLH");
  const r1 = await createRma("A", [{ serial: s, date: "2026-02-05" }]);
  const hasAnchor = !!(await dbAnchor("A", s));
  const p = await put(T.adminA, [s.toLowerCase()]);
  if (!OFF) check("F7", "PUT reports inertAnchors >= 1 for the anchored serial now in the list", p.json?.inertAnchors >= 1, J(p.json));
  else console.log("   info: off-mode inertAnchors", J(p.json));
  if (!OFF) {
    const v = (await anchor(T.empA, `serial=${s}`)).json.anchor;
    check("F8", "view of that serial: state placeholder, not locked, no date forced", v.state === "placeholder" && v.locked === false, J(v));
    const r2 = await createRma("A", [{ serial: s }]);
    check("F9", "RMA with no date for it is accepted in every mode (placeholder)", r2.status === 201, J(r2).slice(0, 200));
    const r3 = await createRma("A", [{ serial: s, date: "2026-07-07" }], T.empA, ids.ct2A); const i3 = await dbItem(r3.json.id, s);
    check("F10", "another job keeps its own date (not anchored)", day(i3.purchaseDate) === "2026-07-07" && !i3.anchored, J(i3).slice(0, 200));
    const lk = await anchor(T.adminB, `serial=${s}`);
    check("F11", "firm B unaffected by firm A's list", (await put(T.adminB, [])).status === 200 && (await anchor(T.empB, `serial=${s}`)).json.anchor.state === "none");
    if (ON) check("F12", "correction on a listed serial -> 422 PLACEHOLDER_SERIAL", (await http("POST", "/api/firm-admin/serial-anchors/correct", { token: T.adminA, body: { serial: s, purchaseDate: "2026-02-01", reason: "Customer invoice INV-884 dated" } })).json?.code === "PLACEHOLDER_SERIAL");
    const back = await put(T.adminA, []);
    const v2 = (await anchor(T.empA, `serial=${s}`)).json.anchor;
    check("F13", "removing the value brings the anchor back (active again, date kept)", v2.state === "anchored" && v2.purchaseDate === "2026-02-05", J(v2));
    const a = await get(T.adminA); console.log("   info: audit presence", J(Object.keys(a.json || {})));
    const audit = (await db.collection("firms").findOne({ _id: ids.firmA })).anchorPlaceholderAudit || [];
    check("F14", "audit rows written (added / removed)", audit.length >= 2 && audit.at(-1).removed?.length === 1, J(audit.slice(-2)));
  }
  // dummy-number patterns and built-ins
  if (!OFF) for (const [sr, expect] of [["2222", "placeholder"], ["12345", "placeholder"], ["012345", "placeholder"], ["000012", "placeholder"], ["1234", "none"], ["23456", "none"], ["000123", "none"], ["CHANGE SN", "placeholder"], ["sem stock", "placeholder"], ["hold", "placeholder"], ["AB", "placeholder"], ["ABC1", "none"]]) {
    const v = (await anchor(T.empA, `serial=${encodeURIComponent(sr)}`)).json.anchor;
    check(`F15-${sr}`, `'${sr}' -> ${expect}`, v.state === expect, v.state);
  }
}

sec("G On-site: date validated before the ticket number; warranty check");
{
  const ctr = async () => (await db.collection("counters").findOne({ _id: `on-site:${ids.firmA}:${new Date().getFullYear()}` }))?.sequenceValue ?? 0;
  const c0 = await ctr();
  const bad = await osCreate(sn("OSB"), "2099-01-01");
  const c1 = await ctr();
  if (ON) check("G1", "bad on-site date refused without burning a ticket number (WS-CR-005)", bad.status === 400 && c1 === c0, J({ st: bad.status, c0, c1 }));
  else console.log(`   info: ${MODE} bad future date -> ${bad.status}, counter ${c0}->${c1}`);
  const bad2 = await osCreate(sn("OSB"), "2026-02-30"); const c2 = await ctr();
  if (ON) check("G2", "feb30 on-site refused, counter unchanged", bad2.status === 400 && c2 === c1, J({ st: bad2.status, c1, c2 }));
  else console.log(`   info: ${MODE} feb30 on-site -> ${bad2.status}, counter ${c1}->${c2}`);
  const noDate = await osCreate(sn("OSB"), null); const c3 = await ctr();
  if (ON) check("G3", "missing date refused without burning a ticket number", noDate.status === 400 && noDate.json?.code === "PURCHASE_DATE_REQUIRED" && c3 === c2, J({ st: noDate.status, c2, c3 }));
  // warranty check
  const s = sn("OSW");
  const t = await osCreate(s, ON ? "2026-02-05" : null);
  if (t.status === 200) {
    await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(t.json.id) }, { $set: { status: "work_in_progress", assignedEngineerId: ids.engA } });
    // the ticket anchored? make a brand-new unanchored real serial ticket in non-on modes by direct approach
    const w1 = await http("POST", `/api/on-site/requests/${t.json.id}/warranty`, { token: T.engA, body: { noInvoice: true, warrantyMonths: 12, exclusions: [] } });
    if (ON) check("G4", "anchored serial: engineer 'no invoice' is overridden by the anchor (200, anchored, date)", w1.status === 200 && w1.json?.anchored === true && String(w1.json?.purchaseDate).startsWith("2026-02-05"), J(w1).slice(0, 300));
    else console.log("   info:", MODE, "warranty noInvoice ->", w1.status, J(w1.json).slice(0, 200));
  }
  if (ON) {
    // undated real serial: ticket placed on a serial, then remove its anchor so there is no date at all
    const s2 = sn("OSU"); const t2 = await osCreate(s2, "2026-02-05");
    await db.collection("serialPurchaseAnchors").updateOne({ firmId: ids.firmA, serialKey: s2 }, { $set: { purchaseDate: null } });
    await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(t2.json.id) }, { $set: { status: "work_in_progress", assignedEngineerId: ids.engA } });
    const v = (await anchor(T.empA, `serial=${s2}`)).json.anchor;
    console.log("   info: undated view state/origin/label ->", v.state, v.origin, v.label);
    check("G5", "undated: origin 'none' and label says the purchase date is required", v.origin === "none" && /purchase date is required/i.test(v.label || ""), J(v));
    const w2 = await http("POST", `/api/on-site/requests/${t2.json.id}/warranty`, { token: T.engA, body: { noInvoice: true, warrantyMonths: 12, exclusions: [] } });
    check("G6", "undated real serial + no invoice -> 400 PURCHASE_DATE_REQUIRED", w2.status === 400 && w2.json?.code === "PURCHASE_DATE_REQUIRED", J(w2).slice(0, 300));
    const w3 = await http("POST", `/api/on-site/requests/${t2.json.id}/warranty`, { token: T.engA, body: { saleDate: "2099-01-01", invoiceUrl: "http://127.0.0.1:9000/x.jpg", warrantyMonths: 12, exclusions: [] } });
    check("G7", "undated + future sale date -> 400 PURCHASE_DATE_INVALID", w3.status === 400 && w3.json?.code === "PURCHASE_DATE_INVALID", J(w3).slice(0, 300));
    const w4 = await http("POST", `/api/on-site/requests/${t2.json.id}/warranty`, { token: T.engA, body: { saleDate: "2026-02-30", invoiceUrl: "http://127.0.0.1:9000/x.jpg", warrantyMonths: 12, exclusions: [] } });
    check("G8", "undated + feb30 sale date -> 400", w4.status === 400, J(w4).slice(0, 300));
    // placeholder serial + no invoice remains allowed
    const t3 = await osCreate("NO SN", null); await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(t3.json.id) }, { $set: { status: "work_in_progress", assignedEngineerId: ids.engA } });
    const w5 = await http("POST", `/api/on-site/requests/${t3.json.id}/warranty`, { token: T.engA, body: { noInvoice: true, warrantyMonths: 12, exclusions: [] } });
    check("G9", "placeholder serial + no invoice still allowed", w5.status === 200, J(w5).slice(0, 300));
  }
}

sec("H WS-CR-012: rate limit on the view");
{
  let last = 0, got429 = 0, retry = null;
  const tok = T.empA;
  for (let i = 0; i < 130; i++) { const r = await fetch(`${process.env.WS_BASE || "http://127.0.0.1:3300"}/api/serial-anchors?serial=RL${i}`, { headers: { authorization: `Bearer ${tok}`, "x-real-ip": "10.99.0.1" } }); last = r.status; if (r.status === 429) { got429++; retry ??= r.headers.get("retry-after"); } }
  check("H1", "130 lookups in a minute -> some 429 with Retry-After (limit 120/min)", got429 >= 1 && retry !== null, J({ got429, retry, last }));
  const other = await anchor(T.adminA, "serial=RL1");
  check("H2", "another user is not throttled", other.status === 200, J(other).slice(0, 100));
}

sec("I Grandfather review API surface (no grandfathered data here)");
if (!OFF) {
  const s = sn("GF"); await createRma("A", [{ serial: s, date: "2026-02-05" }]);
  const rv = (tok, b) => http("POST", "/api/firm-admin/serial-anchors/grandfathered/review", { token: tok, body: b });
  check("I1", "review on a normal anchor -> 422 NOT_GRANDFATHERED", (await rv(T.adminA, { serial: s })).json?.code === "NOT_GRANDFATHERED");
  check("I2", "employee 403, anonymous 401, unknown serial 404 ANCHOR_NOT_FOUND", (await rv(T.empA, { serial: s })).status === 403 && (await rv(undefined, { serial: s })).status === 401 && (await rv(T.adminA, { serial: "NEVER-1" })).json?.code === "ANCHOR_NOT_FOUND");
  check("I3", "note over 300 chars -> 4xx", (await rv(T.adminA, { serial: s, note: "n".repeat(301) })).status >= 400);
  check("I4", "firm B admin cannot review firm A's serial", [404, 422].includes((await rv(T.adminB, { serial: s })).status));
  const ex = await http("GET", "/api/firm-admin/serial-anchors/exceptions", { token: T.adminA });
  check("I5", "exceptions list: 200 {grandfathered: []}; employee 403", ex.status === 200 && Array.isArray(ex.json?.grandfathered) && (await http("GET", "/api/firm-admin/serial-anchors/exceptions", { token: T.empA })).status === 403, J(ex).slice(0, 200));
  const sobj = await rv(T.adminA, { serial: { $ne: "" } }); check("I6", "serial object -> 4xx not 500", sobj.status < 500);
} else {
  const r = await http("POST", "/api/firm-admin/serial-anchors/grandfathered/review", { token: T.adminA, body: { serial: "X-1" } });
  check("I0", "off: review -> 409 ANCHOR_MODE_OFF", r.status === 409 && r.json?.code === "ANCHOR_MODE_OFF", J(r));
}

await client.close();
summary();
