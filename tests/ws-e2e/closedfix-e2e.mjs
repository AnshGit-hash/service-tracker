// T-140 closed-job fixes over HTTP. Usage: node tests/ws-e2e/closedfix-e2e.mjs [off|shadow|on]
import { ObjectId, seed, connect, http, loginAll, PHONES, check, day, J, rmaBody, summary } from "./lib.mjs";
const MODE = process.argv[2] || "off"; const ON = MODE === "on", OFF = MODE === "off", SH = MODE === "shadow";
const ids = await seed(); const { client, db } = await connect(); const T = await loginAll(PHONES);
for (const F of ["A", "B"]) await db.collection("firms").updateOne({ _id: ids["firm" + F] }, { $set: { serialAnchorMode: MODE } });
let n = 0; const sn = (p) => `${p}${String(++n).padStart(4, "0")}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const createRma = (items, tok = T.empA) => http("POST", "/api/employee/service-requests", { token: tok, body: rmaBody(ids, "A", items) });
const rma = (id) => db.collection("serviceRequests").findOne({ _id: new ObjectId(id) });
const items = async (id) => (await rma(id)).servicedProducts.flatMap((p) => p.items);
const item = async (id, s) => (await items(id)).find((i) => i.serialNumber === s);
const edit = (id, list, tok = T.empA) => http("PUT", `/api/employee/service-requests/${id}`, { token: tok, body: rmaBody(ids, "A", list) });
const close = async (id, s) => {
  await db.collection("serviceRequests").updateOne({ _id: new ObjectId(id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 6e5), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: [s] } } });
  return http("PUT", `/api/employee/service-requests/${id}/batch-status-update`, { token: T.empA, body: { otp: "123456", updates: [{ serialNumber: s, newStatus: "closed", details: { notes: "done" } }] } });
};
const corr = (id, body, tok = T.adminA) => http("PATCH", `/api/on-site/requests/${id}/closed-correction`, { token: tok, body });
const tk = (id) => db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) });
const mkTicket = (serial, date = "2026-02-05", phone = "9876543210") => http("POST", "/api/on-site/requests", { token: T.empA, body: { customerDetails: { name: "Rahul", phone, address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" }, billingDetails: date === null ? {} : { billingDate: date }, notifyCustomer: false } });
const lines = (r, s) => (r.statusUpdates || []).filter((u) => /Serial corrected/.test(u.details?.changes || ""));
console.log(`== [${MODE}] closed-job fixes`);

// ---- RMA edit: closed item serial correction
{
  const a = sn("CL"), b = sn("OP"), a2 = sn("CLX");
  const r = await createRma([{ serial: a, date: "2026-02-05" }, { serial: b, date: "2026-02-05" }]);
  await close(r.json.id, a); await sleep(50);
  await db.collection("serviceRequests").updateOne({ _id: new ObjectId(r.json.id) }, { $set: { "servicedProducts.0.items.0.inWarranty": false, "servicedProducts.0.items.0.serviceCharge": 450 } });
  const before = await item(r.json.id, a);
  check("A0", "fixture: item closed, charge 450, out of warranty", before.status === "closed" && before.closedAt && before.serviceCharge === 450 && before.inWarranty === false, J(before));
  // form as the clients send it: values as loaded
  const e = await edit(r.json.id, [{ serial: a2, date: "2026-02-05", extra: { inWarranty: false, serviceCharge: 450, previousSerialNumber: a } }, { serial: b, date: "2026-02-05", extra: { previousSerialNumber: b } }]);
  const it = await item(r.json.id, a2);
  check("A1", "closed item renamed (with previousSerialNumber): 200, keeps status closed + closedAt", e.status === 200 && it?.status === "closed" && +new Date(it.closedAt) === +new Date(before.closedAt), J(e).slice(0, 300) + J(it));
  check("A2", "keeps charge 450 and inWarranty=false", it?.serviceCharge === 450 && it?.inWarranty === false, J(it));
  const doc = await rma(r.json.id); const ln = lines(doc);
  check("A3", "history line 'Serial corrected from X to Y by <name>' (one)", ln.length === 1 && ln[0].details.changes === `Serial corrected from ${a} to ${a2} by WS adminA`.replace("adminA", "empA") && ln[0].details.serialCorrection?.from === a && ln[0].details.serialCorrection?.to === a2 && ln[0].status === "informationUpdated", J(ln));
  check("A4", "old serial gone, open item untouched", !(await item(r.json.id, a)) && (await item(r.json.id, b))?.status === "in_for_service", J((await items(r.json.id)).map((i) => [i.serialNumber, i.status])));
  const olderNamingOld = (doc.statusUpdates || []).filter((u) => JSON.stringify(u.details || {}).includes(a) && !/Serial corrected/.test(JSON.stringify(u.details)) && !u.details?.serialRenames);
  check("A5", "earlier history lines naming the old serial follow the new one", olderNamingOld.length === 0, J(olderNamingOld).slice(0, 300));
  // same without previousSerialNumber (rule 3), and form sends different flag/charge
  const a3 = sn("CLY");
  const e2 = await edit(r.json.id, [{ serial: a3, date: "2026-02-05", extra: { inWarranty: true, serviceCharge: 0 } }, { serial: b, date: "2026-02-05" }]);
  const it2 = await item(r.json.id, a3);
  check("A6", "no previousSerialNumber, single rename: still matched (rule 3), stays closed", e2.status === 200 && it2?.status === "closed", J(e2).slice(0, 200) + J(it2));
  console.log(`   info [${MODE}] closed item renamed with form inWarranty:true charge:0 -> stored inWarranty=${it2?.inWarranty} charge=${it2?.serviceCharge} (closed-item rule: only mode on documented to hold)`);
  if (ON) check("A6b", "mode on: closed item charge/flag kept even when the form differs", it2?.serviceCharge === 450 && it2?.inWarranty === false, `charge=${it2?.serviceCharge} inWarranty=${it2?.inWarranty}`);
  check("A7", "two corrections -> two history lines in order", lines(await rma(r.json.id)).length === 2, "");
  // item status uses new serial
  const st = await http("PUT", `/api/employee/service-requests/${r.json.id}/items/${b}/status`, { token: T.empA, body: { status: "in_for_service", details: { notes: "x" } } });
  check("A8", "item-status on unchanged open item ok", st.status === 200, J(st));
}
// ---- multiple renames in one edit
{
  const s1 = sn("M"), s2 = sn("M"), s3 = sn("M");
  const r = await createRma([{ serial: s1, date: "2026-02-05" }, { serial: s2, date: "2026-02-05" }, { serial: s3, date: "2026-02-05" }]);
  await close(r.json.id, s1);
  const c0 = await item(r.json.id, s1);
  const n1 = sn("MN"), n2 = sn("MN"), n3 = sn("MN");
  const e = await edit(r.json.id, [{ serial: n1, date: "2026-02-05", extra: { previousSerialNumber: s1 } }, { serial: n2, date: "2026-02-05", extra: { previousSerialNumber: s2 } }, { serial: n3, date: "2026-02-05", extra: { previousSerialNumber: s3 } }]);
  const got = Object.fromEntries((await items(r.json.id)).map((i) => [i.serialNumber, i.status]));
  check("B1", "3 renames at once with previousSerialNumber: closed stays closed, open stay open, none fresh", e.status === 200 && got[n1] === "closed" && got[n2] === "in_for_service" && got[n3] === "in_for_service" && Object.keys(got).length === 3, J(e).slice(0, 200) + J(got));
  check("B2", "closedAt kept on the closed one; 3 history lines", +new Date((await item(r.json.id, n1)).closedAt) === +new Date(c0.closedAt) && lines(await rma(r.json.id)).length === 3, "");
  // swap: n1 <-> n2
  const e2 = await edit(r.json.id, [{ serial: n2, date: "2026-02-05", extra: { previousSerialNumber: n1 } }, { serial: n1, date: "2026-02-05", extra: { previousSerialNumber: n2 } }, { serial: n3, date: "2026-02-05", extra: { previousSerialNumber: n3 } }]);
  const g2 = Object.fromEntries((await items(r.json.id)).map((i) => [i.serialNumber, i.status]));
  console.log(`   info swap n1<->n2 -> ${e2.status} ${J(g2)} (expected: closed one is now ${n2})`);
  check("B3", "swapping two serials via previousSerialNumber follows the item (closed one now has n2)", e2.status === 200 && g2[n2] === "closed" && g2[n1] === "in_for_service", J(e2).slice(0, 200) + J(g2));
  // previousSerialNumber for a non-existing serial -> falls back
  const e3 = await edit(r.json.id, [{ serial: n2, date: "2026-02-05", extra: { previousSerialNumber: "NOPE-1" } }, { serial: n1, date: "2026-02-05" }, { serial: n3, date: "2026-02-05" }]);
  check("B4", "unknown previousSerialNumber ignored; same-serial match wins, no state lost", e3.status === 200 && (await item(r.json.id, n2))?.status === "closed", J(e3).slice(0, 200));
  // previousSerialNumber garbage types
  for (const [k, v] of [["number", 5], ["object", { $ne: 1 }], ["array", ["x"]], ["long", "Z".repeat(5000)], ["null", null]]) {
    const eg = await edit(r.json.id, [{ serial: n2, date: "2026-02-05", extra: { previousSerialNumber: v } }, { serial: n1, date: "2026-02-05" }, { serial: n3, date: "2026-02-05" }]);
    check(`B5-${k}`, `previousSerialNumber ${k} is not a 500 and keeps state`, eg.status < 500 && (await item(r.json.id, n2))?.status === "closed", J(eg).slice(0, 200));
  }
  // rename onto another item's serial (duplicate)
  const e4 = await edit(r.json.id, [{ serial: n1, date: "2026-02-05", extra: { previousSerialNumber: n2 } }, { serial: n1, date: "2026-02-05", extra: { previousSerialNumber: n1 } }, { serial: n3, date: "2026-02-05" }]);
  console.log(`   info duplicate serial in one edit -> ${e4.status} ${J(e4.json).slice(0, 150)}`);
  check("B6", "duplicate serials in a request do not 500", e4.status < 500, J(e4));
}
// ---- open item rename + status route with new serial
{
  const s = sn("OR"), s2 = sn("ORX");
  const r = await createRma([{ serial: s, date: "2026-02-05" }]);
  const st0 = await http("PUT", `/api/employee/service-requests/${r.json.id}/items/${s}/status`, { token: T.empA, body: { status: "in_for_service", details: { notes: "x" } } });
  const e = await edit(r.json.id, [{ serial: s2, date: "2026-02-05", extra: { previousSerialNumber: s } }]);
  const it = await item(r.json.id, s2);
  check("C1", "open item rename keeps in_for_service + history", e.status === 200 && it?.status === "in_for_service" && lines(await rma(r.json.id)).length === 1, J(e).slice(0, 200));
  const stNew = await http("PUT", `/api/employee/service-requests/${r.json.id}/items/${encodeURIComponent(s2)}/status`, { token: T.empA, body: { status: "in_for_service", details: { notes: "after rename" } } });
  const stOld = await http("PUT", `/api/employee/service-requests/${r.json.id}/items/${s}/status`, { token: T.empA, body: { status: "in_for_service", details: { notes: "old" } } });
  check("C2", "item-status with the NEW serial works", stNew.status === 200, J(stNew));
  check("C3", "item-status with the OLD serial now fails (4xx, not 500)", stOld.status >= 400 && stOld.status < 500, J(stOld));
  const fin = await http("GET", `/api/employee/service-requests/${r.json.id}`, { token: T.empA });
  check("C4", "GET shows the new serial", JSON.stringify(fin.json).includes(s2) && !JSON.stringify(fin.json.servicedProducts ?? fin.json).includes(`"serialNumber":"${s}"`), J(fin).slice(0, 200));
  // user name in line
  const ln = lines(await rma(r.json.id))[0];
  check("C5", "line names the acting user (WS empA)", ln?.details?.changes === `Serial corrected from ${s} to ${s2} by WS empA`, J(ln?.details));
}
// ---- ambiguous
{
  const s1 = sn("AM"), s2 = sn("AM"), n1 = sn("AMN"), n2 = sn("AMN");
  const r = await createRma([{ serial: s1, date: "2026-02-05" }, { serial: s2, date: "2026-02-05" }]);
  await close(r.json.id, s1);
  const e = await edit(r.json.id, [{ serial: n1, date: "2026-02-05" }, { serial: n2, date: "2026-02-05" }]);
  const got = await items(r.json.id);
  check("D1", "two renames without previousSerialNumber: nothing guessed, both start fresh (in_for_service), no correction lines", e.status === 200 && got.every((i) => i.status === "in_for_service" && !i.closedAt) && lines(await rma(r.json.id)).length === 0, J(e).slice(0, 150) + J(got.map((i) => [i.serialNumber, i.status])));
}
// ---- different product: rename + product change is not matched by rule 3 (separate productId)
// ---- tenancy: firm B cannot edit A with previousSerialNumber
{
  const s = sn("TN"); const r = await createRma([{ serial: s, date: "2026-02-05" }]);
  const x = await http("PUT", `/api/employee/service-requests/${r.json.id}`, { token: T.empB, body: rmaBody(ids, "B", [{ serial: "ZZ", date: "2026-02-05", extra: { previousSerialNumber: s } }]) });
  check("D2", "firm B cannot edit firm A's RMA", x.status === 404 || x.status === 403, J(x));
}

// ---- on-site closed correction
const closeTicket = async (id) => db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { status: "closed" } });
{
  const s = sn("ONS"), s2 = sn("ONSX");
  const t = await mkTicket(s, "2026-02-05"); const id = t.json.id;
  const open = await corr(id, { serialNumber: s2, reason: "typo in the serial number" });
  check("E1", "open ticket refused 409 NOT_CLOSED", open.status === 409 && open.json?.code === "NOT_CLOSED", J(open));
  await closeTicket(id);
  const before = await tk(id);
  for (const [k, tok] of [["employee", T.empA], ["engineer", T.engA], ["firmB admin", T.adminB], ["employee B", T.empB]]) {
    const r = await corr(id, { serialNumber: s2, reason: "typo in the serial number" }, tok);
    check(`E2-${k}`, `${k} -> 403/404 and nothing changed`, (r.status === 403 || (k.includes("B") && r.status === 404)) && (await tk(id)).productDetails.serialNumber === s, J(r));
  }
  const anon = await http("PATCH", `/api/on-site/requests/${id}/closed-correction`, { body: { serialNumber: s2, reason: "typo in the serial number" } });
  check("E2-anon", "anonymous 401", anon.status === 401, J(anon));
  const bad = [
    ["no reason", { serialNumber: s2 }, "REASON_REQUIRED"], ["short reason (9)", { serialNumber: s2, reason: "123456789" }, "REASON_REQUIRED"],
    ["spaces reason", { serialNumber: s2, reason: "          " }, "REASON_REQUIRED"], ["301 reason", { serialNumber: s2, reason: "x".repeat(301) }, "REASON_REQUIRED"],
    ["reason number", { serialNumber: s2, reason: 1234567890123 }, "REASON_REQUIRED"],
    ["extra key status", { serialNumber: s2, reason: "typo in the serial number", status: "open" }, "FIELD_NOT_ALLOWED"],
    ["extra key customerDetails", { serialNumber: s2, reason: "typo in the serial number", customerDetails: { name: "x" } }, "FIELD_NOT_ALLOWED"],
    ["extra key __proto__", JSON.parse('{"serialNumber":"AAA1","reason":"typo in the serial number","__proto__":{"x":1},"constructor":1}'), "FIELD_NOT_ALLOWED"],
    ["only reason", { reason: "typo in the serial number" }, "NOTHING_TO_CORRECT"],
    ["empty serial", { serialNumber: "  ", reason: "typo in the serial number" }, "SERIAL_INVALID"], ["121 serial", { serialNumber: "S".repeat(121), reason: "typo in the serial number" }, "SERIAL_INVALID"],
    ["serial object", { serialNumber: { $ne: 1 }, reason: "typo in the serial number" }, "SERIAL_INVALID"], ["serial number type", { serialNumber: 123, reason: "typo in the serial number" }, "SERIAL_INVALID"],
    ["date garbage", { purchaseDate: "garbage", reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 400],
    ["date future", { purchaseDate: "2099-01-01", reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 400],
    ["date pre-2000", { purchaseDate: "1999-12-31", reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 400],
    ["date dd/mm/yyyy", { purchaseDate: "05/02/2026", reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 400],
    ["date 2026-02-30", { purchaseDate: "2026-02-30", reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 400],
    ["date 2025-02-29", { purchaseDate: "2025-02-29", reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 400],
    ["date empty", { purchaseDate: "", reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID"],
    ["date number", { purchaseDate: 20260101, reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 422], ["date null", { purchaseDate: null, reason: "typo in the serial number" }, "PURCHASE_DATE_INVALID", 422],
    ["same serial", { serialNumber: s, reason: "typo in the serial number" }, "NO_CHANGE"], ["same serial padded", { serialNumber: `  ${s}  `, reason: "typo in the serial number" }, "NO_CHANGE"],
    ["same date", { purchaseDate: "2026-02-05", reason: "typo in the serial number" }, "NO_CHANGE"],
  ];
  for (let [lbl, body, code, st] of bad) {
    // Mode on: the ticket's serial is anchored, so a date-only request is judged by the lock first (409 DATE_LOCKED), whatever the date is.
    if (ON && body.purchaseDate !== undefined && body.serialNumber === undefined && typeof body.purchaseDate === "string" && body.purchaseDate !== "") { code = "DATE_LOCKED"; st = 409; }
    const r = await corr(id, body);
    const after = await tk(id);
    check(`E3-${lbl}`, `${lbl} -> ${code}, nothing changed`, r.json?.code === code && (st === undefined || r.status === st) && after.productDetails.serialNumber === s && day(after.billingDetails.billingDate) === "2026-02-05" && after.logs.length === before.logs.length, `${r.status} ${J(r.json)}`);
  }
  for (const raw of ["{bad", "[]", "null", '"str"', "5"]) { const r = await http("PATCH", `/api/on-site/requests/${id}/closed-correction`, { token: T.adminA, raw }); check(`E4-${raw}`, `body ${raw} -> 4xx not 500`, r.status >= 400 && r.status < 500, `${r.status} ${r.text.slice(0, 150)}`); }
  const badId = await http("PATCH", `/api/on-site/requests/not-an-id/closed-correction`, { token: T.adminA, body: { serialNumber: s2, reason: "typo in the serial number" } });
  check("E5", "invalid ticket id -> 4xx not 500", badId.status >= 400 && badId.status < 500, `${badId.status} ${badId.text.slice(0, 150)}`);
  const nf = await http("PATCH", `/api/on-site/requests/${new ObjectId()}/closed-correction`, { token: T.adminA, body: { serialNumber: s2, reason: "typo in the serial number" } });
  check("E5b", "unknown ticket -> 404", nf.status === 404, J(nf));

  // success: serial + date together
  const ok = await corr(id, { serialNumber: `  ${s2.toLowerCase()}  `, purchaseDate: "2026-01-20", reason: "Customer's invoice shows a different serial" });
  const a = await tk(id);
  console.log(`   info [${MODE}] success body: ${J(ok.json)}`);
  if (!ON) {
    check("E6", "serial+date success 200: both stored (trimmed), changes list, locked false", ok.status === 200 && a.productDetails.serialNumber === s2.toLowerCase() && day(a.billingDetails.billingDate) === "2026-01-20" && ok.json.changes?.length === 2 && ok.json.locked === false && ok.json.purchaseDate === "2026-01-20", J(ok));
  } else check("E6", "mode on: serial+date -> 200, new serial registered with the date sent", ok.status === 200 && ok.json.purchaseDate === "2026-01-20", J(ok));
  const lg = a.logs.at(-1);
  check("E7", "one log entry: status closed, notes old -> new, metadata closedCorrection", a.logs.length === before.logs.length + 1 && lg.status === "closed" && /Closed ticket corrected by WS adminA: serial number .* -> .*; purchase date 2026-02-05 -> 2026-01-20\. Reason: Customer's invoice shows a different serial/.test(lg.notes) && lg.metadata?.closedCorrection === true && String(lg.updatedByUserId) === String(ids.adminA), J(lg));
  check("E8", "status stays closed; no other field changed", a.status === "closed" && J(a.customerDetails) === J(before.customerDetails) && J(a.productDetails.name) === J(before.productDetails.name) && a.ticketId === before.ticketId, "");
  // date only
  const d2 = await corr(id, { purchaseDate: "2026-01-21", reason: "Date typo on the invoice" });
  const a2 = await tk(id);
  if (ON) check("E9", "mode on: date-only change on an anchored serial -> 409 DATE_LOCKED, nothing changed", d2.status === 409 && d2.json?.code === "DATE_LOCKED" && day(a2.billingDetails.billingDate) === "2026-01-20", J(d2));
  else check("E9", `${MODE}: date-only change ok`, d2.status === 200 && day(a2.billingDetails.billingDate) === "2026-01-21" && d2.json.changes.length === 1 && d2.json.changes[0].field === "purchaseDate", J(d2));
  // history route / serial-history sees the corrected serial?
  const h = await http("GET", `/api/on-site/serial-history?serial=${encodeURIComponent(s2)}`, { token: T.empA });
  check("E10", "serial-history for the new serial shows the ticket", JSON.stringify(h.json).includes(before.ticketId), J(h).slice(0, 200));
  // stale concurrent: TICKET_CHANGED simulated by racing two corrections
  const s5 = sn("RACE"), s6 = sn("RACEX"), s7 = sn("RACEY");
  const t5 = await mkTicket(s5, "2026-02-05"); await closeTicket(t5.json.id);
  const race = await Promise.all([corr(t5.json.id, { serialNumber: s6, reason: "race one correction" }), corr(t5.json.id, { serialNumber: s7, reason: "race two correction" })]);
  const fin = await tk(t5.json.id);
  console.log(`   info race: ${race.map((r) => r.status + ":" + (r.json?.code || "ok")).join(" ")} final=${fin.productDetails.serialNumber} logs=${fin.logs.length}`);
  check("E11", "two parallel corrections: no 500, final serial is one of them, consistent with its log", race.every((r) => r.status < 500) && [s6, s7].includes(fin.productDetails.serialNumber) && fin.logs.filter((l) => l.metadata?.closedCorrection).length === race.filter((r) => r.status === 200).length, J(race.map((r) => r.json)));
  // cancelled
  const t6 = await mkTicket(sn("CAN"), "2026-02-05");
  await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(t6.json.id) }, { $set: { status: "cancelled" } });
  const cc = await corr(t6.json.id, { serialNumber: sn("CANX"), reason: "cancelled ticket fix" });
  check("E12", "cancelled ticket refused 409 NOT_CLOSED", cc.status === 409 && cc.json?.code === "NOT_CLOSED", J(cc));
  // generic PATCH still refuses a closed ticket
  const gp = await http("PATCH", `/api/on-site/requests/${id}`, { token: T.adminA, body: { customerDetails: { name: "X", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: "HACK1", problemDescription: "x" } } });
  check("E13", "normal PATCH on a closed ticket still 400 'Completed requests cannot be edited'", gp.status === 400 && /cannot be edited/.test(gp.text), J(gp));
  // case/space-only serial change
  const t7 = await mkTicket("abc-" + n, "2026-02-05"); await closeTicket(t7.json.id);
  const cs = await corr(t7.json.id, { serialNumber: "ABC-" + n, reason: "make the serial upper case" });
  console.log(`   info case-only serial change -> ${cs.status} ${J(cs.json)}`);
  { const x = await tk(t7.json.id); const lg7 = x.logs.at(-1);
    check("E18", "case-only serial change: 200, stored as typed, one log entry naming old -> new, status closed", cs.status === 200 && x.productDetails.serialNumber === "ABC-" + n && x.status === "closed" && lg7?.metadata?.closedCorrection === true && lg7.notes.includes("abc-" + n) && lg7.notes.includes("ABC-" + n) && cs.json.changes?.length === 1, J(cs.json) + J(lg7));
    const again = await corr(t7.json.id, { serialNumber: "ABC-" + n, reason: "make the serial upper case" });
    check("E18b", "repeat of the same case-only change -> 422 NO_CHANGE", again.status === 422 && again.json?.code === "NO_CHANGE", J(again));
    const lowAgain = await corr(t7.json.id, { serialNumber: ("ABC-" + n).toLowerCase(), reason: "back to lower case again" });
    check("E18c", "case change back is allowed too (200)", lowAgain.status === 200 && (await tk(t7.json.id)).productDetails.serialNumber === "abc-" + n, J(lowAgain));
    if (ON) {
      const anc = await db.collection("serialPurchaseAnchors").find({ firmId: ids.firmA, serialKey: ("ABC-" + n).toUpperCase() }).toArray();
      check("E18d", "mode on: case-only change leaves the anchor untouched (still one anchor, same date)", anc.length === 1 && day(anc[0].purchaseDate ?? anc[0].date) === "2026-02-05", J(anc).slice(0, 300));
      const t7b = await mkTicket("def-" + n, "2026-02-05", "9222222222"); await closeTicket(t7b.json.id);
      const cd = await corr(t7b.json.id, { serialNumber: "DEF-" + n, purchaseDate: "2026-01-10", reason: "upper case and new date" });
      check("E18e", "mode on: case-only change PLUS a date on an anchored serial -> 409 DATE_LOCKED, nothing changed", cd.status === 409 && cd.json?.code === "DATE_LOCKED" && (await tk(t7b.json.id)).productDetails.serialNumber === "def-" + n, J(cd));
    } else {
      const t7b = await mkTicket("def-" + n, "2026-02-05", "9222222222"); await closeTicket(t7b.json.id);
      const cd = await corr(t7b.json.id, { serialNumber: "DEF-" + n, purchaseDate: "2026-01-10", reason: "upper case and new date" });
      const x2 = await tk(t7b.json.id);
      check("E18e", `${MODE}: case-only change plus date -> 200, both stored`, cd.status === 200 && x2.productDetails.serialNumber === "DEF-" + n && day(x2.billingDetails.billingDate) === "2026-01-10", J(cd));
    }
    // bad dates on a ticket whose serial is a placeholder (never anchored): 400 in every mode, nothing changed
    { const tp = await mkTicket("NO SN", "2026-02-05", "9444444444"); await closeTicket(tp.json.id);
      for (const [lbl, d] of [["2026-02-30", "2026-02-30"], ["garbage", "garbage"], ["future", "2099-01-01"], ["pre-2000", "1999-12-31"]]) {
        const r = await corr(tp.json.id, { purchaseDate: d, reason: "date fix on unanchored job" });
        check(`E18g-${lbl}`, `placeholder serial, date ${lbl}: 400 PURCHASE_DATE_INVALID in ${MODE}`, r.status === 400 && r.json?.code === "PURCHASE_DATE_INVALID" && day((await tk(tp.json.id)).billingDetails.billingDate) === "2026-02-05", J(r)); } }
    // bad date on an impossible day in every mode with a serial change as well
    const t7c = await mkTicket(sn("BD"), "2026-02-05", "9333333333"); await closeTicket(t7c.json.id);
    const bd2 = await corr(t7c.json.id, { serialNumber: sn("BDX"), purchaseDate: "2026-02-30", reason: "bad date with serial" });
    check("E18f", "serial change + 2026-02-30 -> 400 PURCHASE_DATE_INVALID, nothing changed", bd2.status === 400 && bd2.json?.code === "PURCHASE_DATE_INVALID", J(bd2));
  }
  // another firm's ticket id from firm B admin
  // clear serial / placeholder
  const t8 = await mkTicket(sn("PL"), "2026-02-05"); await closeTicket(t8.json.id);
  const pl = await corr(t8.json.id, { serialNumber: "NO SN", reason: "serial is not known" });
  check("E14", "change to a placeholder serial works (no 500)", pl.status < 500, J(pl));
  // mode-on collision: existing anchored serial from another ticket
  if (ON) {
    const o = sn("COL"); await mkTicket(o, "2026-02-05", "9111111111");
    const t9 = await mkTicket(sn("COLB"), "2026-06-06"); await closeTicket(t9.json.id);
    const col = await corr(t9.json.id, { serialNumber: o, reason: "serial was mistyped" });
    const x = await tk(t9.json.id);
    check("E15", "mode on: new serial already anchored -> anchored date wins", col.status === 200 && day(x.billingDetails.billingDate) === "2026-02-05" && col.json.locked === true, J(col));
    const t10 = await mkTicket(sn("NEWD"), "2026-06-06"); await closeTicket(t10.json.id);
    const nd = await corr(t10.json.id, { serialNumber: sn("FRESH"), reason: "serial was mistyped" });
    check("E16", "mode on: fresh serial registers with the ticket's date", nd.status === 200 && nd.json.purchaseDate === "2026-06-06", J(nd));
    const old = await db.collection("serialPurchaseAnchors").findOne({ firmId: ids.firmA, serialKey: sn("NEWD").toUpperCase() });
    const bd = await corr(t10.json.id, { serialNumber: sn("FRESH2"), purchaseDate: "2099-01-01", reason: "serial was mistyped" });
    check("E17", "mode on: bad date with serial change -> 400 PURCHASE_DATE_INVALID", bd.status === 400 && bd.json?.code === "PURCHASE_DATE_INVALID", J(bd));
  }
  // stale-state lock
}
await client.close(); summary();
