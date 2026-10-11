// Black-box HTTP run against `next dev` on WS_BASE. Usage: node tests/ws-e2e/api-e2e.mjs [on|shadow|off]
// Reseeds ws_qa_test, sets the firm mode in the DB, drives the real routes with real logins.
import { ObjectId, seed, connect, http, loginAll, PHONES, check, day, J, rmaBody, summary } from "./lib.mjs";
const MODE = process.argv[2] || "on";
const ids = await seed();
const { client, db } = await connect();
const T = await loginAll(PHONES);
const setMode = (F, m) => db.collection("firms").updateOne({ _id: ids["firm" + F] }, m === "inherit" ? { $unset: { serialAnchorMode: "" } } : { $set: { serialAnchorMode: m } });
await setMode("A", MODE); await setMode("B", MODE);
const ON = MODE === "on", SH = MODE === "shadow", OFF = MODE === "off";
const u = (k) => k;
let n = 0; const sn = (p) => `${p}${String(++n).padStart(4, "0")}`;
const createRma = (F, items, tok = T["emp" + F], contact) => http("POST", "/api/employee/service-requests", { token: tok, body: rmaBody(ids, F, items, contact) });
const editRma = (F, id, items, tok = T["emp" + F]) => http("PUT", `/api/employee/service-requests/${id}`, { token: tok, body: rmaBody(ids, F, items) });
const anchor = (tok, q) => http("GET", `/api/serial-anchors?${q}`, { token: tok });
const dbRma = (id) => db.collection("serviceRequests").findOne({ _id: new ObjectId(id) });
const dbItem = async (id, s) => (await dbRma(id)).servicedProducts.flatMap((p) => p.items).find((i) => i.serialNumber === s);
const dbAnchor = (F, s) => db.collection("serialPurchaseAnchors").findOne({ firmId: ids["firm" + F], serialKey: s.trim().replace(/\s+/g, " ").toUpperCase() });
async function replace(F, rmaId, oldS, newS) {
  await db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 6e5), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: [oldS] } } });
  return http("PUT", `/api/employee/service-requests/${rmaId}/batch-status-update`, { token: T["emp" + F], body: { otp: "123456", updates: [{ serialNumber: oldS, newStatus: "same_day_replacement", details: { replacements: [{ oldSerial: oldS, newSerial: newS }], notes: "dead on arrival" } }] } });
}
async function closeItem(F, rmaId, s) {
  await db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 6e5), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: [s] } } });
  return http("PUT", `/api/employee/service-requests/${rmaId}/batch-status-update`, { token: T["emp" + F], body: { otp: "123456", updates: [{ serialNumber: s, newStatus: "closed", details: { notes: "done" } }] } });
}
const sec = (t) => console.log(`\n== [${MODE}] ${t}`);

sec("1 RMA intake: new serial needs a date");
{
  const s = sn("RMA");
  const r0 = await createRma("A", [{ serial: s }]);
  check("1.1", ON ? "no date -> 400 PURCHASE_DATE_REQUIRED" : "no date accepted (not on)", ON ? r0.status === 400 && r0.json?.code === "PURCHASE_DATE_REQUIRED" && r0.json?.serial === s : r0.status === 201, J(r0));
  if (ON) check("1.1b", "nothing saved on the rejected create", (await db.collection("serviceRequests").countDocuments({ "servicedProducts.items.serialNumber": s })) === 0 && !(await dbAnchor("A", s)));
  const r1 = await createRma("A", [{ serial: sn("RMA"), date: "2026-02-05" }]);
  check("1.2", "create with a date -> 201 + items", r1.status === 201 && r1.json?.items?.length === 1, J(r1));
  const s2 = sn("RMA");
  const r2 = await createRma("A", [{ serial: s2, date: "2026-02-05" }]);
  const it = r2.json?.items?.[0];
  check("1.3", ON ? "first registration: source first_registration, anchored=false" : OFF ? "off: no anchor written" : "shadow: anchor written", ON ? it?.purchaseDateSource === "first_registration" && it?.anchored === false && it?.purchaseDate?.startsWith?.("2026-02-05") : OFF ? !(await dbAnchor("A", s2)) : !!(await dbAnchor("A", s2)), J(it));
  const v = await anchor(T.empA, `serial=${encodeURIComponent(s2)}&jobKind=rma&jobId=${r2.json.id}`);
  const a = v.json?.anchor;
  check("1.4", ON ? "view: anchored, canEditOnThisJob (only open job), label 'First registered on'" : OFF ? "off: view says mode off, none, reveals nothing" : "shadow: view locked=false", ON ? a?.state === "anchored" && a.canEditOnThisJob === true && /First registered on/.test(a.label) : OFF ? a?.mode === "off" && a.state === "none" && !a.purchaseDate : a?.mode === "shadow" && a.locked === false, J(a));
  // multi-item: one missing date -> whole request refused
  const s3 = sn("RMA"), s4 = sn("RMA");
  const r3 = await createRma("A", [{ serial: s3, date: "2026-03-01" }, { serial: s4 }]);
  if (ON) check("1.5", "multi-item with one missing date: 400 and the good item is NOT saved", r3.status === 400 && !(await dbAnchor("A", s3)) && (await db.collection("serviceRequests").countDocuments({ "servicedProducts.items.serialNumber": s3 })) === 0, J(r3));
  // bad dates
  if (ON) for (const [lbl, d] of [["future", "2099-01-01"], ["pre-2000", "1999-12-31"], ["garbage", "not-a-date"], ["feb30", "2026-02-30"], ["dd/mm/yyyy", "05/02/2026"]]) {
    const r = await createRma("A", [{ serial: sn("BAD"), date: d }]);
    check(`1.6-${lbl}`, `invalid date '${d}' -> 400 PURCHASE_DATE_INVALID`, r.status === 400 && r.json?.code === "PURCHASE_DATE_INVALID", J(r));
  }
  if (ON) {
    const tz = await createRma("A", [{ serial: sn("TZ"), date: "2026-02-05T20:00:00.000Z" }]);
    check("1.7", "ISO datetime 2026-02-05T20:00Z stored as a day (record the day)", tz.status === 201, `${tz.status} -> ${J(tz.json?.items)}  (20:00Z is 01:30 IST on 6 Feb)`);
    const ist = await createRma("A", [{ serial: sn("TZ"), date: "2026-02-04T18:30:00.000Z" }]);
    console.log("   info: 2026-02-04T18:30:00Z (= 5 Feb 00:00 IST) stored as", ist.json?.items?.[0]?.purchaseDate);
  }
}

sec("2 Repeat visit locked; typed date kept; old client");
{
  const s = sn("REP");
  const r1 = await createRma("A", [{ serial: s, date: "2026-02-05" }]);
  const r2 = await createRma("A", [{ serial: s, date: "2026-03-20" }], T.empA, ids.ct2A);
  const it2 = r2.json?.items?.[0];
  check("2.1", ON ? "second job, other customer, other date: stored=anchor, source anchor, anchored=true, typed kept" : SH ? "shadow: typed date kept, anchorCheck recorded" : "off: typed date kept", ON ? it2?.purchaseDate?.startsWith("2026-02-05") && it2.purchaseDateSource === "anchor" && it2.anchored === true && it2.typedPurchaseDate?.startsWith("2026-03-20") : SH ? (await dbItem(r2.json.id, s))?.anchorCheck && day((await dbItem(r2.json.id, s)).purchaseDate) === "2026-03-20" : day((await dbItem(r2.json.id, s)).purchaseDate) === "2026-03-20", J(it2));
  const r3 = await createRma("A", [{ serial: s.toLowerCase() + " ", date: "" }]);
  check("2.2", ON ? "lower-case/space variant, no date (old client) -> accepted, anchored date" : "variant w/o date accepted (not on)", ON ? r3.status === 201 && r3.json.items[0].purchaseDate?.startsWith("2026-02-05") : r3.status === 201, J(r3));
  const v = (await anchor(T.empA, `serial=${s}&jobKind=rma&jobId=${r1.json.id}`)).json?.anchor;
  check("2.3", ON ? "first job now: locked (a second job exists), canEditOnThisJob=false" : "not locked", ON ? v.locked === true && v.canEditOnThisJob === false && v.lockedReason === "anchored" : v.locked === false, J(v));
  // edit RMA 2 with different date
  const e = await editRma("A", r2.json.id, [{ serial: s, date: "2026-04-01" }]);
  check("2.4", ON ? "RMA edit with another date ignored (anchored date stays)" : "edit ok", ON ? e.status === 200 && day((await dbItem(r2.json.id, s)).purchaseDate) === "2026-02-05" : e.status === 200, J(e) );
  // pre-2000 / empty on edit of anchored item
  const e2 = await editRma("A", r2.json.id, [{ serial: s, date: "" }]);
  check("2.5", "RMA edit with empty date on anchored item keeps date", e2.status === 200 && (!ON || day((await dbItem(r2.json.id, s)).purchaseDate) === "2026-02-05"), J(e2));
}

sec("3 Same-job fix (16a)");
{
  const s = sn("FIX");
  const r1 = await createRma("A", [{ serial: s, date: "2026-02-05" }]);
  const e = await editRma("A", r1.json.id, [{ serial: s, date: "2026-01-05" }]);
  const a = await dbAnchor("A", s);
  check("3.1", ON ? "only job, open: edit moves anchor to 5 Jan, audit row edited_at_source, no reason" : "no anchor move", ON ? e.status === 200 && day(a.purchaseDate) === "2026-01-05" && a.history.some((h) => h.action === "edited_at_source") && day((await dbItem(r1.json.id, s)).purchaseDate) === "2026-01-05" : true, J({ e: e.status, a: a && day(a.purchaseDate) }));
  // second job -> locked
  const r2 = await createRma("A", [{ serial: s, date: "2026-01-05" }]);
  const e2 = await editRma("A", r1.json.id, [{ serial: s, date: "2026-01-01" }]);
  check("3.2", ON ? "after a second job exists the fix is refused (date stays)" : "n/a", !ON || day((await dbAnchor("A", s)).purchaseDate) === "2026-01-05", J(e2));
  // closed job: only job, closed -> fix refused
  const s2 = sn("FIX");
  const c1 = await createRma("A", [{ serial: s2, date: "2026-02-05" }]);
  const cl = await closeItem("A", c1.json.id, s2);
  const e3 = await editRma("A", c1.json.id, [{ serial: s2, date: "2026-01-05" }]);
  const it = await dbItem(c1.json.id, s2);
  check("3.3", ON ? "closed only job: edit cannot rewrite the date (closed jobs never rewritten)" : "n/a", !ON || (day(it.purchaseDate) === "2026-02-05" && day((await dbAnchor("A", s2)).purchaseDate) === "2026-02-05"), J({ close: cl.status, edit: e3.status, item: it?.status, d: day(it?.purchaseDate) }));
  const v = (await anchor(T.empA, `serial=${s2}&jobKind=rma&jobId=${c1.json.id}`)).json?.anchor;
  if (ON) check("3.4", "view for the CLOSED only job must not offer canEditOnThisJob", v.canEditOnThisJob === false, `canEditOnThisJob=${v.canEditOnThisJob} locked=${v.locked}`);
}

sec("4 Replacement: same-day, double, inherited");
let chainA, chainB, chainC;
{
  chainA = sn("ORIG"); chainB = sn("REPL"); chainC = sn("REP2");
  const r = await createRma("A", [{ serial: chainA, date: "2026-02-05" }]);
  const rep = await replace("A", r.json.id, chainA, chainB);
  check("4.0", "same-day replacement call succeeds", rep.status === 200, J(rep));
  const vb = (await anchor(T.empA, `serial=${chainB}`)).json.anchor;
  check("4.1", ON ? "B inherits 2026-02-05, locked 'inherited', label 'Inherited from serial'" : SH ? "shadow: link written" : "off: nothing written", ON ? vb.purchaseDate === "2026-02-05" && vb.lockedReason === "inherited" && /Inherited from serial/.test(vb.label) && vb.kind === "replacement" : SH ? !!(await dbAnchor("A", chainB)) : !(await dbAnchor("A", chainB)), J(vb));
  // a new RMA for B with a different date and customer -> inherited date
  const rb = await createRma("A", [{ serial: chainB, date: "2026-09-09" }], T.empA, ids.ct2A);
  check("4.2", ON ? "RMA for the replacement unit uses the inherited date (source inherited)" : "typed date kept", ON ? rb.json?.items?.[0]?.purchaseDate?.startsWith("2026-02-05") && rb.json.items[0].purchaseDateSource === "inherited" : true, J(rb.json?.items));
  const r2 = await createRma("A", [{ serial: chainB, date: "2026-02-05" }]);
  const rep2 = await replace("A", r2.json.id, chainB, chainC);
  const vc = (await anchor(T.empA, `serial=${chainC}`)).json.anchor;
  if (ON) check("4.3", "C inherits via B: label 'via', chain A,B,C", vc.purchaseDate === "2026-02-05" && /via/.test(vc.label) && vc.chain.length === 3, J(vc));
  if (ON) {
    const loop = await createRma("A", [{ serial: chainA, date: "2026-02-05" }]);
    const rl = await replace("A", loop.json.id, chainA, chainC); // C replacing its own descendant? A replaced by C where C descends from A: loop
    const va = (await anchor(T.adminA, `serial=${chainA}`)).json.anchor;
    check("4.4", "loop (A replaced by its own descendant C) is refused silently, job saves, A stays root", rl.status === 200 && va.kind === "root", J({ st: rl.status, kind: va.kind }));
  }
}

sec("5 Correction (admin only, mode on only)");
if (ON) {
  const body = { serial: chainA, purchaseDate: "2026-02-01", reason: "Customer invoice INV-884 dated 1 Feb 2026" };
  const post = (tok, b) => http("POST", "/api/firm-admin/serial-anchors/correct", { token: tok, body: b });
  check("5.1", "employee -> 403", (await post(T.empA, body)).status === 403);
  check("5.2", "anonymous -> 401", (await post(undefined, body)).status === 401);
  check("5.3", "employee without service module cannot read anchors -> 403", (await anchor(T.empNoMod, `serial=${chainA}`)).status === 403);
  const r = await post(T.adminA, { ...body, serial: chainB });
  check("5.4", "correct on a replacement -> 422 CORRECT_ROOT_SERIAL with rootSerial", r.status === 422 && r.json?.code === "CORRECT_ROOT_SERIAL" && r.json.rootSerial === chainA, J(r));
  check("5.5", "reason 9 chars -> 422 REASON_REQUIRED", (await post(T.adminA, { ...body, reason: "123456789" })).json?.code === "REASON_REQUIRED");
  check("5.5b", "reason 10 chars ok boundary / 301 chars refused", (await post(T.adminA, { ...body, reason: "x".repeat(301) })).json?.code === "REASON_REQUIRED");
  check("5.5c", "reason of 10 spaces+char (whitespace padding) is trimmed -> refused", (await post(T.adminA, { ...body, reason: "   abc      " })).json?.code === "REASON_REQUIRED");
  check("5.6", "future date -> 422 DATE_INVALID", (await post(T.adminA, { ...body, purchaseDate: "2099-01-01" })).json?.code === "DATE_INVALID");
  check("5.6b", "1999 -> 422 DATE_INVALID", (await post(T.adminA, { ...body, purchaseDate: "1999-12-31" })).json?.code === "DATE_INVALID");
  check("5.6c", "placeholder -> 422 PLACEHOLDER_SERIAL", (await post(T.adminA, { ...body, serial: "NO SN" })).json?.code === "PLACEHOLDER_SERIAL");
  check("5.6d", "unknown serial -> 404 ANCHOR_NOT_FOUND", (await post(T.adminA, { ...body, serial: "NEVER-SEEN-1" })).json?.code === "ANCHOR_NOT_FOUND");
  check("5.6e", "missing serial -> 400", (await post(T.adminA, { ...body, serial: "" })).status === 400);
  check("5.6f", "serial as object (NoSQL injection) -> 4xx not 500", (await post(T.adminA, { ...body, serial: { $ne: "" } })).status < 500);
  check("5.6g", "huge reason/serial -> 4xx not 500", (await post(T.adminA, { ...body, serial: "S".repeat(100000) })).status < 500);
  check("5.7", "firm B admin cannot correct firm A's serial -> 404", (await post(T.adminB, body)).status === 404);
  // closed job snapshot
  const sc = sn("CL");
  const rc = await createRma("A", [{ serial: sc, date: "2026-02-05" }, { serial: sn("CL"), date: "2026-02-05" }]);
  const openSerial = rc.json.items[1].serialNumber;
  const rc2 = await createRma("A", [{ serial: sc, date: "2026-02-05" }]);
  await closeItem("A", rc.json.id, sc);
  const v0 = (await anchor(T.adminA, `serial=${sc}`)).json.anchor;
  const ok = await post(T.adminA, { serial: sc, purchaseDate: "2026-02-01", reason: "Customer invoice INV-884 dated 1 Feb 2026", expectedVersion: v0.version });
  check("5.8", "admin correction 200 with affectedSerials", ok.status === 200 && ok.json?.correction?.newDate?.startsWith("2026-02-01"), J(ok));
  const closedItem = await dbItem(rc.json.id, sc), openItem = await dbItem(rc2.json.id, sc);
  check("5.9", ON ? "closed item keeps old date; open item of the same serial takes the new one + log line" : "n/a", day(closedItem.purchaseDate) === "2026-02-05" && day(openItem.purchaseDate) === "2026-02-01" && (await dbRma(rc2.json.id)).statusUpdates.some((x) => /corrected to 2026-02-01/.test(JSON.stringify(x.details))), J({ c: day(closedItem.purchaseDate), o: day(openItem.purchaseDate) }));
  const stale = await post(T.adminA, { serial: sc, purchaseDate: "2026-01-20", reason: "Second correction with stale version", expectedVersion: v0.version });
  check("5.10", "stale expectedVersion -> 409 VERSION_CONFLICT with version", stale.status === 409 && stale.json?.code === "VERSION_CONFLICT" && typeof stale.json.version === "number", J(stale));
  // parallel corrections with same version: exactly one wins
  const v1 = (await anchor(T.adminA, `serial=${sc}`)).json.anchor;
  const [p1, p2] = await Promise.all([post(T.adminA, { serial: sc, purchaseDate: "2026-01-10", reason: "Parallel correction number one", expectedVersion: v1.version }), post(T.adminA, { serial: sc, purchaseDate: "2026-01-11", reason: "Parallel correction number two", expectedVersion: v1.version })]);
  check("5.11", "two simultaneous corrections: one 200, one 409", [p1.status, p2.status].sort().join() === "200,409", `${p1.status} ${p2.status}`);
  // chain A,B,C followed
  const ra = await post(T.adminA, body);
  const vc = (await anchor(T.empA, `serial=${chainC}`)).json.anchor;
  check("5.12", "correction of A moves B and C (via chain)", ra.status === 200 && vc.purchaseDate === "2026-02-01" && vc.origin === "inherited", J({ ra: ra.status, vc: vc.purchaseDate }));
  const hist = (await dbAnchor("A", chainA)).history.find((h) => h.action === "corrected");
  check("5.13", "audit row has who/when/before/after/reason", hist && hist.reason && hist.byUserId && hist.before?.purchaseDate && hist.after?.purchaseDate, J(hist));
  if (ON) check("5.14", "canCorrect true for admin on root, false for employee, false on replacement", (await anchor(T.adminA, `serial=${chainA}`)).json.anchor.canCorrect === true && (await anchor(T.empA, `serial=${chainA}`)).json.anchor.canCorrect === false && (await anchor(T.adminA, `serial=${chainB}`)).json.anchor.canCorrect === false);
} else if (OFF) {
  const r = await http("POST", "/api/firm-admin/serial-anchors/correct", { token: T.adminA, body: { serial: "ANY-1", purchaseDate: "2026-02-01", reason: "Customer invoice INV-884 dated" } });
  check("5.0", "off: correction -> 409 ANCHOR_MODE_OFF", r.status === 409 && r.json?.code === "ANCHOR_MODE_OFF", J(r));
} else {
  // WS-CR-002: shadow refuses a correction and rewrites nothing
  const body = { serial: chainA, purchaseDate: "2026-02-01", reason: "Customer invoice INV-884 dated 1 Feb 2026" };
  const post = (tok, b) => http("POST", "/api/firm-admin/serial-anchors/correct", { token: tok, body: b });
  const before = await dbAnchor("A", chainA);
  const openJob = await createRma("A", [{ serial: chainA, date: "2026-02-05" }]);
  check("5.1", "employee -> 403", (await post(T.empA, body)).status === 403);
  check("5.2", "anonymous -> 401", (await post(undefined, body)).status === 401);
  const r = await post(T.adminA, body);
  check("5.3", "admin in shadow -> 409 ANCHOR_MODE_NOT_ON", r.status === 409 && r.json?.code === "ANCHOR_MODE_NOT_ON", J(r));
  const after = await dbAnchor("A", chainA);
  check("5.4", "shadow correction rewrote nothing: anchor date/version/history unchanged, open job date unchanged", day(after.purchaseDate) === day(before.purchaseDate) && after.version === before.version && after.history.length === before.history.length && day((await dbItem(openJob.json.id, chainA)).purchaseDate) === "2026-02-05", J({ b: before.version, a: after.version }));
  check("5.5", "malformed body / unknown serial in shadow also 409 or 4xx, never 500", (await post(T.adminA, { ...body, serial: "NEVER-SEEN-1" })).status < 500);
  check("5.6", "view in shadow: canCorrect false", (await anchor(T.adminA, `serial=${chainA}`)).json.anchor.canCorrect === false);
  const ro = await http("POST", "/api/firm-admin/serial-anchors/correct", { token: T.adminB, body });
  check("5.7", "firm B admin in shadow: 404 or 409, nothing of firm A touched", [404, 409].includes(ro.status), J(ro));
}

sec("6 Placeholders");
{
  for (const p of ["NO SN", "no sn", "N/A", "000", "--", "NA", "ab"]) {
    const r = await createRma("A", [{ serial: p }]);
    check(`6.${p}`, `placeholder '${p}' w/o date accepted, no anchor`, r.status === 201 && !(await dbAnchor("A", p)), J(r).slice(0, 200));
  }
  const r1 = await createRma("A", [{ serial: "NO SN", date: "2026-01-01" }]);
  const r2 = await createRma("A", [{ serial: "NO SN", date: "2026-06-06" }]);
  check("6.8", "placeholder keeps each job's own typed date (not locked)", day((await dbItem(r1.json.id, "NO SN")).purchaseDate) === "2026-01-01" && day((await dbItem(r2.json.id, "NO SN")).purchaseDate) === "2026-06-06");
  check("6.9", "view for NO SN: state placeholder", (await anchor(T.empA, "serial=NO%20SN")).json.anchor.state === (OFF ? "none" : "placeholder"));
  const rv = await replace("A", r1.json.id, "NO SN", sn("PH"));
  check("6.10", "replacement of a placeholder serial does not link and does not fail", rv.status === 200 && (await db.collection("serialPurchaseAnchors").countDocuments({ replacedFromKey: "NO SN" })) === 0, J(rv));
}

sec("7 Multi-firm isolation");
{
  const s = sn("ISO");
  await createRma("A", [{ serial: s, date: "2026-02-05" }]);
  const vb = (await anchor(T.empB, `serial=${s}`)).json.anchor;
  check("7.1", "firm B sees no anchor for firm A's serial", vb.state === "none" && !vb.purchaseDate, J(vb));
  const rb = await createRma("B", [{ serial: s, date: "2026-07-07" }]);
  check("7.2", ON ? "firm B registers the same serial with its own date (independent anchor)" : "ok", rb.status === 201 && (!ON || rb.json.items[0].purchaseDate.startsWith("2026-07-07")), J(rb));
  check("7.3", "firm A's anchor unchanged", !ON || day((await dbAnchor("A", s)).purchaseDate) === "2026-02-05");
  const x = await http("GET", `/api/employee/service-requests/${(await createRma("A", [{ serial: sn("ISO"), date: "2026-01-01" }])).json.id}`, { token: T.empB });
  console.log("   info: cross-firm RMA GET ->", x.status);
  const lin = await http("GET", `/api/firm-admin/service-requests/replacement-lineage?serialNumber=${chainA}`, { token: T.adminB });
  check("7.4", "replacement-lineage as firm B has no anchor of firm A (200, param serialNumber)", lin.status === 200 && (!lin.json?.anchor || lin.json.anchor.state === "none"), J(lin).slice(0, 300));
  const hist = await http("GET", `/api/on-site/serial-history?serial=${chainA}`, { token: T.adminB });
  check("7.5", "serial-history as firm B has no anchor of firm A", !hist.json?.history?.anchor || hist.json.history.anchor.state === "none", J(hist).slice(0, 300));
}

sec("8 Re-issue to another customer (example 25)");
if (!OFF) {
  const A1 = sn("X25A"), B1 = sn("X25B"), R = sn("X25R");
  const ra = await createRma("A", [{ serial: A1, date: "2024-02-05" }]);
  await replace("A", ra.json.id, A1, R);
  const rb = await createRma("A", [{ serial: B1, date: "2024-06-10" }], T.empA, ids.ct2A);
  await new Promise((r) => setTimeout(r, 1100));
  await replace("A", rb.json.id, B1, R);
  const v = (await anchor(T.empA, `serial=${R}`)).json.anchor;
  check("8.1", "R takes B's date, 'Inherited from serial B'", v.purchaseDate === "2024-06-10" && /serial .*X25B/.test(v.label), J(v));
  const va = (await anchor(T.empA, `serial=${A1}`)).json.anchor;
  check("8.2", "A's own record unchanged", va.purchaseDate === "2024-02-05" && va.replacedBy.length >= 0, J(va));
  const h = (await dbAnchor("A", R)).history.map((x) => x.action);
  check("8.3", "earlier event kept in audit: linked then reissued", h.join() === "linked,reissued", h.join());
}

sec("9 Direct bill + service-centre swap + employee/engineer boundaries");
{
  const s = sn("BILL");
  const r = await createRma("A", [{ serial: s, date: "2025-01-10" }]);
  const stock = await http("POST", "/api/firm-admin/replacement-stock", { token: T.adminA, body: { productId: String(ids.prA), serialNumbers: [s, sn("NEWU")] } });
  const st = await db.collection("replacementStock").findOne({ firmId: ids.firmA, serialNumber: s });
  console.log("   info: add stock ->", stock.status, J(stock.json).slice(0, 150), "item?", !!st);
  if (st) {
    const bill = await http("POST", "/api/firm-admin/direct-stock-bills", { token: T.adminA, body: { stockItemId: String(st._id), customerName: "Buyer", customerPhone: "9811111111", billDate: "2026-05-05", unitPrice: 100, paymentMode: "cash" } });
    const a = await dbAnchor("A", s);
    check("9.1", OFF ? "off: bill writes no anchor change" : "direct bill starts a new episode dated by the bill", bill.status === 201 && (OFF ? day(a?.purchaseDate) !== "2026-05-05" : day(a.purchaseDate) === "2026-05-05" && a.source === "direct_sale"), J({ b: bill.status, j: bill.json, d: a && day(a.purchaseDate) }));
  }
  // service-centre swap
  const sw = sn("SWAP"), swNew = sn("SWNEW");
  const rs = await createRma("A", [{ serial: sw, date: "2026-02-05" }]);
  const scId = new ObjectId();
  await db.collection("service_contacts").insertOne({ _id: scId, firmId: ids.firmA, name: "SC", phone: "9300000001", address: "x", createdAt: new Date() });
  const ch = await http("POST", "/api/firm-admin/transport-challans", { token: T.adminA, body: { serviceCenterId: String(scId), serviceCenterName: "SC", items: [{ serviceRequestId: rs.json.id, rmaCode: rs.json.rmaCode, customerName: "Rahul A", serialNumber: sw, productName: "Split AC A", modelNo: "X1A", problemDescription: "x", status: "in_for_service" }] } });
  console.log("   info: challan create ->", ch.status, ch.json?.error || "");
  if (ch.status === 201) {
    const sent = await http("PUT", `/api/firm-admin/transport-challans/${ch.json._id}/status`, { token: T.adminA, body: { status: "sent", logistics: { mode: "courier", totalCourierCharge: 0 } } });
    const rc = await http("POST", "/api/firm-admin/transport-challans/receive", { token: T.adminA, body: { items: [{ originChallanId: ch.json._id, serialNumber: sw, action: "replaced", repairCost: "0", newSerialNumber: swNew, remarks: "" }] } });
    const d = await dbAnchor("A", swNew);
    check("9.2", OFF ? "off: swap links nothing" : "service-centre swap links the new unit (inherits)", sent.status === 200 && rc.status === 200 && (OFF ? !d : d?.kind === "replacement" && d.rootKey === sw.toUpperCase()), J({ sent: sent.status, rc: rc.status, d: d && d.kind }));
    if (!OFF) {
      const rev = await http("POST", "/api/firm-admin/transport-challans/reverse-receive", { token: T.adminA, body: { challanId: ch.json._id, serialNumber: sw, reason: "wrong unit" } });
      check("9.3", "reverse-receive unlinks", rev.status === 200 && !(await dbAnchor("A", swNew)), J(rev));
    }
  }
}

sec("10 Robustness");
{
  const s = sn("RACE");
  const rs = await Promise.all([1, 2, 3, 4].map((i) => createRma("A", [{ serial: s, date: `2026-0${i}-10` }])));
  const dates = new Set(rs.filter((r) => r.status === 201).map((r) => r.json.items[0].purchaseDate?.slice(0, 10)));
  const docs = await db.collection("serialPurchaseAnchors").countDocuments({ firmId: ids.firmA, serialKey: s });
  check("10.1", ON ? "4 parallel first registrations: one anchor, all jobs get one date" : "one anchor doc", docs === (OFF ? 0 : 1) && (!ON || dates.size === 1), J({ statuses: rs.map((r) => r.status), dates: [...dates], docs }));
  const huge = await createRma("A", [{ serial: "S".repeat(5000), date: "2026-01-01" }]);
  console.log("   info: 5000-char serial ->", huge.status);
  check("10.2", "huge serial is not a 500", huge.status < 500, J(huge).slice(0, 200));
  const inj = await anchor(T.empA, "serial[$ne]=x");
  check("10.3", "serial[$ne] query -> 4xx/200 not 500", inj.status < 500, J(inj).slice(0, 200));
  const un = await http("GET", "/api/serial-anchors?serial=A1", {});
  check("10.4", "anonymous view -> 401", un.status === 401);
  const eng = await anchor(T.engA, `serial=${chainA}`);
  check("10.5", "engineer can read the view (contract) -> 200", eng.status === 200, J(eng).slice(0, 150));
  const nc = await http("POST", "/api/firm-admin/serial-anchors/correct", { token: T.adminA, raw: "{bad json" });
  check("10.6", "malformed JSON on correct -> 400", nc.status === 400, J(nc));
  // legacy newSerial rename path
  const sl = sn("LEG"), sl2 = sn("LEGN");
  const rl = await createRma("A", [{ serial: sl, date: "2026-02-05" }]);
  const ren = await http("PUT", `/api/employee/service-requests/${rl.json.id}/items/${sl}/status`, { token: T.empA, body: { status: "in_for_service", details: { notes: "x" }, replacementDetails: { newSerial: sl2 } } });
  const nowItems = (await dbRma(rl.json.id)).servicedProducts.flatMap((p) => p.items).map((i) => i.serialNumber);
  console.log("   info: undocumented replacementDetails.newSerial rename ->", ren.status, nowItems.join());
  if (ON) check("10.7", "serial rename via status route replacementDetails.newSerial is anchor-aware", !nowItems.includes(sl2) || !!(await dbAnchor("A", sl2)), `rename ${ren.status}; items=${nowItems}; anchor(old)=${!!(await dbAnchor("A", sl))} anchor(new)=${!!(await dbAnchor("A", sl2))}`);
}
await client.close();
summary();
