// Grandfathering end to end (D18) on synthetic legacy data in ws_qa_test.
// Usage: node tests/ws-e2e/grandfather-e2e.mjs   (server on WS_BASE, replset on 27018)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { ObjectId, seed, connect, http, loginAll, PHONES, check, day, J, rmaBody, summary } from "./lib.mjs";
const ids = await seed();
const { client, db } = await connect();
const T = await loginAll(PHONES);
for (const F of ["A", "B"]) await db.collection("firms").updateOne({ _id: ids["firm" + F] }, { $unset: { serialAnchorMode: "" } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const createRma = (items, contact) => http("POST", "/api/employee/service-requests", { token: T.empA, body: rmaBody(ids, "A", items, contact) });
const dbAnchor = (s) => db.collection("serialPurchaseAnchors").findOne({ firmId: ids.firmA, serialKey: s });
const anchor = (tok, q) => http("GET", `/api/serial-anchors?${q}`, { token: tok });
const post = (tok, path, body) => http("POST", path, { token: tok, body });
async function replace(rmaId, o, nw) {
  await db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 6e5), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: [o] } } });
  return http("PUT", `/api/employee/service-requests/${rmaId}/batch-status-update`, { token: T.empA, body: { otp: "123456", updates: [{ serialNumber: o, newStatus: "same_day_replacement", details: { replacements: [{ oldSerial: o, newSerial: nw }], notes: "doa" } }] } });
}

console.log("== seed legacy jobs in mode off");
// GF1: first registration 2025-01-01, later job 2025-06-01 (5 months more cover) -> grandfathered
const g1a = await createRma([{ serial: "GF1001", date: "2025-01-01" }]); await sleep(1100);
const g1b = await createRma([{ serial: "GF1001", date: "2025-06-01" }], ids.ct2A); await sleep(1100);
// GF1 is replaced on the second job by GF2002 (replacement follows its root; never grandfathered on its own)
const rep = await replace(g1b.json.id, "GF1001", "GF2002"); await sleep(1100);
const g2 = await createRma([{ serial: "GF2002", date: "2025-06-01" }]); await sleep(1100);
// GF3: first date is the longer cover -> not grandfathered
await createRma([{ serial: "GF3003", date: "2025-06-01" }]); await sleep(1100); await createRma([{ serial: "GF3003", date: "2025-01-01" }], ids.ct2A); await sleep(1100);
// GF4: loses only 2 months -> not grandfathered (shrinks under 3 months)
await createRma([{ serial: "GF4004", date: "2025-01-01" }]); await sleep(1100); await createRma([{ serial: "GF4004", date: "2025-03-01" }], ids.ct2A); await sleep(1100);
// GF5: loses exactly 3 months -> grandfathered boundary
await createRma([{ serial: "GF5005", date: "2025-01-01" }]); await sleep(1100); await createRma([{ serial: "GF5005", date: "2025-04-01" }], ids.ct2A); await sleep(1100);
// GF6: firm B, same loss, to prove tenancy
const g6a = await http("POST", "/api/employee/service-requests", { token: T.empB, body: rmaBody(ids, "B", [{ serial: "GF1001", date: "2025-02-01" }]) }); await sleep(1100);
await http("POST", "/api/employee/service-requests", { token: T.empB, body: rmaBody(ids, "B", [{ serial: "GF1001", date: "2025-09-01" }], ids.ct2B) });
check("S0", "legacy jobs created in off mode with no anchors", rep.status === 200 && g2.status === 201 && (await db.collection("serialPurchaseAnchors").countDocuments()) === 0, J({ rep: rep.status, g2: g2.status }));

console.log("== backfill");
const env = { ...process.env };
const runDir = ".tmp/anchor-backfill-qa";
const run = (args) => { try { return execFileSync("npx", ["tsx", "scripts/backfill-serial-anchors.ts", "--confirm=ws_qa_test", `--out=${runDir}`, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return `EXIT ${e.status}\n${e.stdout}\n${e.stderr}`; } };
const dry = run(["--run-id=qa-gf-dry"]);
console.log(dry.split("\n").slice(-12).join("\n"));
check("S1", "dry run writes no anchors", (await db.collection("serialPurchaseAnchors").countDocuments()) === 0);
const report = JSON.parse(fs.readFileSync(`${runDir}/report.json`, "utf8"));
console.log("   summary:", J(report.summary).slice(0, 600));
const applied = run(["--run-id=qa-gf-apply", "--apply"]);
console.log(applied.split("\n").slice(-8).join("\n"));
const a1 = await dbAnchor("GF1001");
check("S2", "GF1001 grandfathered: kept 2025-06-01, source backfill, block has monthsLost 5", a1 && day(a1.purchaseDate) === "2025-06-01" && a1.source === "backfill" && a1.grandfathered?.monthsLost === 5 && day(a1.grandfathered.firstRegistrationDate) === "2025-01-01", J(a1?.grandfathered));
check("S3", "GF3003 (first date is longer) and GF4004 (loses 2 months) are not grandfathered; GF5005 (exactly 3) is", !(await dbAnchor("GF3003"))?.grandfathered && !(await dbAnchor("GF4004"))?.grandfathered && !!(await dbAnchor("GF5005"))?.grandfathered, J({ g3: await dbAnchor("GF3003").then((x) => x?.grandfathered), g4: await dbAnchor("GF4004").then((x) => x?.grandfathered), g5: await dbAnchor("GF5005").then((x) => x?.grandfathered) }));
const a2 = await dbAnchor("GF2002");
check("S4", "GF2002 is a replacement of GF1001 and carries no grandfathered block of its own", a2?.kind === "replacement" && a2.rootKey === "GF1001" && !a2.grandfathered, J({ k: a2?.kind, r: a2?.rootKey, g: a2?.grandfathered }));
const jobsBefore = await db.collection("serviceRequests").find({}).project({ "servicedProducts.items.purchaseDate": 1 }).toArray();
check("S5", "the backfill did not rewrite job dates (job 1 of GF1001 still 2025-01-01)", day((await db.collection("serviceRequests").findOne({ _id: new ObjectId(g1a.json.id) })).servicedProducts[0].items[0].purchaseDate) === "2025-01-01");
const again = run(["--run-id=qa-gf-apply2", "--apply"]);
const a1b = await dbAnchor("GF1001");
check("S6", "second apply is idempotent (version/grandfathered unchanged)", a1b.version === a1.version && a1b.grandfathered?.runId === a1.grandfathered?.runId, J({ v1: a1.version, v2: a1b.version }));
check("S6b", "firm B GF1001 anchored independently (kept 2025-09-01)", day((await db.collection("serialPurchaseAnchors").findOne({ firmId: ids.firmB, serialKey: "GF1001" })).purchaseDate) === "2025-09-01");

console.log("== mode on: view, banner data, review, correction");
for (const F of ["A", "B"]) await db.collection("firms").updateOne({ _id: ids["firm" + F] }, { $set: { serialAnchorMode: "on" } });
const v = (await anchor(T.empA, "serial=GF1001")).json.anchor;
check("V1", "view: grandfathered block, lockedReason grandfathered, purchaseDate = kept date, canEditOnThisJob false", v.lockedReason === "grandfathered" && v.locked === true && v.purchaseDate === "2025-06-01" && v.grandfathered?.monthsLost === 5 && v.grandfathered.reviewed === false && v.canEditOnThisJob === false && /Cover kept from before the switch/.test(v.label), J(v));
const v2 = (await anchor(T.empA, "serial=gf1001&jobKind=rma&jobId=" + g1a.json.id)).json.anchor;
check("V2", "the first job (open, was only-job-fixable) is not editable because grandfathered", v2.canEditOnThisJob === false, J(v2));
const vr = (await anchor(T.empA, "serial=GF2002")).json.anchor;
check("V3", "replacement GF2002: purchaseDate = kept date, lockedReason inherited, shares the grandfathered block (never its own)", vr.purchaseDate === "2025-06-01" && vr.lockedReason === "inherited" && !!vr.grandfathered, J(vr));
const vn = (await anchor(T.empA, "serial=GF3003")).json.anchor;
check("V4", "non-grandfathered serial shows no block", !vn.grandfathered && vn.lockedReason === "anchored", J(vn));
const vb = (await anchor(T.empB, "serial=GF1001")).json.anchor;
check("V5", "firm B's same serial shows its own date (2025-09-01 kept), firm A's note not leaked", vb.purchaseDate === "2025-09-01" && (vb.grandfathered?.firstRegistrationDate === "2025-02-01"), J(vb));
// new job on the grandfathered serial uses the kept date
const nj = await createRma([{ serial: "GF1001", date: "2025-02-02" }], ids.ct2A);
check("V6", "new RMA on GF1001 stores the kept date 2025-06-01 (source anchor)", nj.json?.items?.[0]?.purchaseDate?.startsWith("2025-06-01"), J(nj.json?.items));
const njr = await createRma([{ serial: "GF2002", date: "2025-02-02" }], ids.ct2A);
check("V7", "new RMA on the replacement uses the kept date (inherited)", njr.json?.items?.[0]?.purchaseDate?.startsWith("2025-06-01") && njr.json.items[0].purchaseDateSource === "inherited", J(njr.json?.items));

const ex = await http("GET", "/api/firm-admin/serial-anchors/exceptions", { token: T.adminA });
check("X1", "exceptions: GF1001 and GF5005 listed, unreviewed first, no GF3003/GF4004/GF2002, firm A only", ex.status === 200 && ex.json.grandfathered.map((x) => x.serial).sort().join() === "GF1001,GF5005" && !ex.json.grandfathered.some((x) => x.reviewed), J(ex.json));
console.log("   exceptions row:", J(ex.json.grandfathered[0]));
const rvPath = "/api/firm-admin/serial-anchors/grandfathered/review";
check("R0", "employee cannot review (403); review of the replacement is refused (NOT_GRANDFATHERED or root hint)", (await post(T.empA, rvPath, { serial: "GF1001" })).status === 403);
const rrep = await post(T.adminA, rvPath, { serial: "GF2002" });
console.log("   review on replacement ->", rrep.status, J(rrep.json));
check("R1", "review on the replacement is not a success (422 NOT_GRANDFATHERED)", rrep.status === 422, J(rrep));
const stale = await post(T.adminA, rvPath, { serial: "GF1001", expectedVersion: v.version - 1 });
check("R2", "stale expectedVersion -> 409 VERSION_CONFLICT", stale.status === 409 && stale.json?.code === "VERSION_CONFLICT", J(stale));
const rev = await post(T.adminA, rvPath, { serial: "GF1001", expectedVersion: v.version, note: "Customer invoice shows June" });
check("R3", "admin review 200: reviewed true, date unchanged, version +1", rev.status === 200 && rev.json.anchor.grandfathered?.reviewed === true && rev.json.anchor.purchaseDate === "2025-06-01" && rev.json.version === v.version + 1, J(rev.json).slice(0, 400));
const a1c = await dbAnchor("GF1001");
check("R4", "history has grandfather_reviewed; reviewedBy/At/Note stored", a1c.history.some((h) => h.action === "grandfather_reviewed") && a1c.grandfathered.reviewedAt && a1c.grandfathered.reviewedBy && a1c.grandfathered.reviewNote === "Customer invoice shows June", J(a1c.grandfathered));
check("R5", "after review the lock stays grandfathered (still locked, still shown) and the exceptions list sorts it last", (await anchor(T.empA, "serial=GF1001")).json.anchor.lockedReason === "grandfathered" && (await http("GET", "/api/firm-admin/serial-anchors/exceptions", { token: T.adminA })).json.grandfathered.at(-1).serial === "GF1001");
check("R6", "firm B admin cannot review firm A's anchor ('GF5005' only exists in A)", (await post(T.adminB, rvPath, { serial: "GF5005" })).status === 404);
const dbl = await Promise.all([post(T.adminA, rvPath, { serial: "GF5005" }), post(T.adminA, rvPath, { serial: "GF5005", expectedVersion: 1 })]);
console.log("   parallel review statuses:", dbl.map((x) => x.status).join());

// correction on a replacement is refused with the root hint; correction on the root clears the flag
const cr = await post(T.adminA, "/api/firm-admin/serial-anchors/correct", { serial: "GF2002", purchaseDate: "2025-01-01", reason: "Use first registration date" });
check("K1", "correct on the replacement -> 422 CORRECT_ROOT_SERIAL (rootSerial GF1001)", cr.status === 422 && cr.json?.code === "CORRECT_ROOT_SERIAL" && cr.json.rootSerial === "GF1001", J(cr));
const openJob = await createRma([{ serial: "GF1001", date: "2025-06-01" }], ids.ct2A);
const cor = await post(T.adminA, "/api/firm-admin/serial-anchors/correct", { serial: "GF1001", purchaseDate: "2025-01-01", reason: "Use the first-registration date" });
check("K2", "correct on the root 200 (the 'Use the first-registration date' choice)", cor.status === 200 && cor.json.anchor.purchaseDate === "2025-01-01", J(cor.json).slice(0, 400));
const a1d = await dbAnchor("GF1001");
check("K3", "correction clears the grandfathered flag; old state kept in history; source staff_correction", !a1d.grandfathered && a1d.source === "staff_correction" && a1d.history.some((h) => h.action === "corrected"), J({ g: a1d.grandfathered, s: a1d.source, h: a1d.history.map((x) => x.action) }));
const vd = (await anchor(T.empA, "serial=GF1001")).json.anchor;
const vdr = (await anchor(T.empA, "serial=GF2002")).json.anchor;
check("K4", "view: no grandfathered block, lockedReason anchored; replacement follows (2025-01-01, no block)", !vd.grandfathered && vd.lockedReason === "anchored" && vdr.purchaseDate === "2025-01-01" && !vdr.grandfathered, J({ vd: vd.lockedReason, vdr }));
check("K5", "exceptions no longer lists GF1001", !(await http("GET", "/api/firm-admin/serial-anchors/exceptions", { token: T.adminA })).json.grandfathered.some((x) => x.serial === "GF1001"));
check("K6", "review after the correction -> 422 NOT_GRANDFATHERED", (await post(T.adminA, rvPath, { serial: "GF1001" })).json?.code === "NOT_GRANDFATHERED");
const oj = await db.collection("serviceRequests").findOne({ _id: new ObjectId(openJob.json.id) });
check("K7", "the open job on GF1001 took the corrected date + got a log line", day(oj.servicedProducts[0].items[0].purchaseDate) === "2025-01-01" && JSON.stringify(oj.statusUpdates).includes("corrected to 2025-01-01"), J(oj.statusUpdates).slice(0, 300));
// mode shadow: review allowed
await db.collection("firms").updateOne({ _id: ids.firmA }, { $set: { serialAnchorMode: "shadow" } });
const shRv = await post(T.adminA, rvPath, { serial: "GF5005" });
check("K8", "review is allowed in shadow", shRv.status === 200, J(shRv).slice(0, 200));
await db.collection("firms").updateOne({ _id: ids.firmA }, { $set: { serialAnchorMode: "off" } });
check("K9", "review in off -> 409 ANCHOR_MODE_OFF", (await post(T.adminA, rvPath, { serial: "GF5005" })).json?.code === "ANCHOR_MODE_OFF");
await client.close(); summary();
