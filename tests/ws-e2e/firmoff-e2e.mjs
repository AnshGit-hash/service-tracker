// Firm exclusion: server started with SERIAL_ANCHOR_MODE=on; firm A set to off via scripts/set-firm-anchor-mode-off.ts; firm B inherits (on).
import { execFileSync } from "node:child_process";
import { ObjectId, seed, connect, http, loginAll, PHONES, check, day, J, rmaBody, summary } from "./lib.mjs";
const ids = await seed(); const { client, db } = await connect(); const T = await loginAll(PHONES);
const run = (args) => { try { return execFileSync("npx", ["tsx", "scripts/set-firm-anchor-mode-off.ts", ...args], { env: process.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return `EXIT ${e.status}: ${e.stderr}${e.stdout}`; } };
const dry = run([`--firms=${ids.firmA}`, "--confirm=ws_qa_test"]);
check("F0a", "script dry run writes nothing", /dry run/.test(dry) && !(await db.collection("firms").findOne({ _id: ids.firmA })).serialAnchorMode, dry);
check("F0b", "wrong --confirm refused", /EXIT 2/.test(run([`--firms=${ids.firmA}`, "--confirm=other_db"])), "");
check("F0c", "bad id refused", /EXIT 2/.test(run(["--firms=abc", "--confirm=ws_qa_test"])), "");
const ghost = run([`--firms=${new ObjectId()}`, "--confirm=ws_qa_test", "--apply"]); check("F0d", "unknown firm reported and skipped", /not found, skipped/.test(ghost), ghost);
const ap = run([`--firms=${ids.firmA}`, "--confirm=ws_qa_test", "--apply"]);
check("F1", "apply sets firm A to off; firm B untouched", (await db.collection("firms").findOne({ _id: ids.firmA })).serialAnchorMode === "off" && !(await db.collection("firms").findOne({ _id: ids.firmB })).serialAnchorMode, ap);
const rb = (F, tok, s, d, c) => http("POST", "/api/employee/service-requests", { token: tok, body: rmaBody(ids, F, [{ serial: s, date: d }], c) });
const a1 = await rb("A", T.empA, "FOA-1", ""); check("F2", "firm A (off, env on): RMA with no date accepted", a1.status === 201, J(a1));
const a2 = await rb("A", T.empA, "FOA-2", "2026-02-05"); const a3 = await rb("A", T.empA, "FOA-2", "2026-07-07", ids.ct2A);
const ia = await db.collection("serviceRequests").findOne({ _id: new ObjectId(a3.json.id) });
check("F3", "firm A: second job keeps its typed date, no anchor row, no anchorKey", day(ia.servicedProducts[0].items[0].purchaseDate) === "2026-07-07" && !ia.servicedProducts[0].items[0].anchorKey && (await db.collection("serialPurchaseAnchors").countDocuments({ firmId: ids.firmA })) === 0, J(ia.servicedProducts[0].items[0]));
const ot = await http("POST", "/api/on-site/requests", { token: T.empA, body: { customerDetails: { name: "R", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "S", model: "X", serialNumber: "FOA-3", problemDescription: "x" }, billingDetails: {}, notifyCustomer: false } });
check("F4", "firm A on-site ticket without a date accepted", ot.status === 200, J(ot));
const v = await http("GET", "/api/serial-anchors?serial=FOA-2", { token: T.empA }); check("F5", "firm A anchor view says mode off, reveals nothing", v.json?.anchor?.mode === "off" && !v.json.anchor.purchaseDate, J(v).slice(0, 200));
const co = await http("POST", "/api/firm-admin/serial-anchors/correct", { token: T.adminA, body: { serial: "FOA-2", purchaseDate: "2026-01-01", reason: "trying to correct" } }); check("F6", "firm A correction refused 409 ANCHOR_MODE_OFF", co.status === 409 && co.json?.code === "ANCHOR_MODE_OFF", J(co));
const cc = await http("PATCH", `/api/on-site/requests/${ot.json.id}/closed-correction`, { token: T.adminA, body: { purchaseDate: "2026-01-01", reason: "closed ticket fix check" } });
await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(ot.json.id) }, { $set: { status: "closed" } });
const cc2 = await http("PATCH", `/api/on-site/requests/${ot.json.id}/closed-correction`, { token: T.adminA, body: { purchaseDate: "2026-01-01", reason: "closed ticket fix check" } });
check("F7", "firm A closed-correction behaves as off (open 409 NOT_CLOSED; closed ok, not DATE_LOCKED)", cc.json?.code === "NOT_CLOSED" && cc2.status === 200, J(cc2));
// firm B inherits on
const b1 = await rb("B", T.empB, "FOB-1", ""); check("F8", "firm B (inherits env on): no date -> 400 PURCHASE_DATE_REQUIRED", b1.status === 400 && b1.json?.code === "PURCHASE_DATE_REQUIRED", J(b1));
const b2 = await rb("B", T.empB, "FOB-1", "2026-02-05"); check("F9", "firm B anchors", b2.status === 201 && (await db.collection("serialPurchaseAnchors").countDocuments({ firmId: ids.firmB })) === 1, J(b2));
// the same serial in A is independent of B
check("F10", "same serial in firm A has no anchor despite B's", !(await db.collection("serialPurchaseAnchors").findOne({ firmId: ids.firmA })), "");
// other places: replacement lineage, serial-history, items status rename
const lin = await http("GET", "/api/firm-admin/service-requests/replacement-lineage?serialNumber=FOA-2", { token: T.adminA }); check("F11", "firm A replacement-lineage has no anchor", lin.status === 200 && !lin.json?.anchor && lin.json !== null, J(lin).slice(0, 200));
const sh = await http("GET", "/api/on-site/serial-history?serial=FOA-2", { token: T.empA }); check("F12", "firm A serial-history has no anchor", sh.status === 200 && !sh.json?.history?.anchor, J(sh).slice(0, 200));
const ren = await http("PUT", `/api/employee/service-requests/${a2.json.id}/items/FOA-2/status`, { token: T.empA, body: { status: "in_for_service", details: { notes: "x" }, replacementDetails: { newSerial: "FOA-2N" } } });
check("F13", "firm A status-route rename creates no anchor/links", (await db.collection("serialPurchaseAnchors").countDocuments({ firmId: ids.firmA })) === 0, `${ren.status}`);
const ed = await http("PUT", `/api/employee/service-requests/${a2.json.id}`, { token: T.empA, body: rmaBody(ids, "A", [{ serial: "FOA-9", date: "" }]) });
check("F14", "firm A RMA edit with a new serial and no date accepted", ed.status === 200 && (await db.collection("serialPurchaseAnchors").countDocuments({ firmId: ids.firmA })) === 0, J(ed).slice(0, 200));
// backfill exclusion
const bf = (args) => { try { return execFileSync("npx", ["tsx", "scripts/backfill-serial-anchors.ts", "--confirm=ws_qa_test", `--out=.tmp/anchor-backfill-qa/${args[0].slice(9)}`, ...args], { env: process.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return `EXIT ${e.status} ${e.stderr}${e.stdout}`; } };
let o = bf(["--run-id=fx1"]); const j1 = JSON.parse((await import("node:fs")).readFileSync(".tmp/anchor-backfill-qa/fx1/report.json", "utf8")).summary ?? JSON.parse((await import("node:fs")).readFileSync(".tmp/anchor-backfill-qa/fx1/report.json", "utf8"));
console.log("   info backfill counts:", J(j1.counts ?? j1.summary?.counts));
check("F15", "backfill dry run: firm A (own setting off) left out, B included", (j1.counts ?? j1.summary?.counts).firmsOff === 1 && (j1.counts ?? j1.summary?.counts).firms === 1, J(j1.counts));
await db.collection("firms").updateOne({ _id: ids.firmA }, { $unset: { serialAnchorMode: "" } });
o = bf(["--run-id=fx2", `--exclude-firms=${ids.firmA}`]); const j2 = JSON.parse((await import("node:fs")).readFileSync(".tmp/anchor-backfill-qa/fx2/report.json", "utf8")); const c2 = j2.counts ?? j2.summary?.counts;
check("F16", "--exclude-firms leaves firm A out; counted as firmsExcluded 1", c2.firmsExcluded === 1 && c2.firms === 1, J(c2));
const o3 = bf(["--run-id=fx3", "--exclude-firms=zzz"]); check("F17", "--exclude-firms with a bad id refused", /EXIT/.test(o3) && /exclude-firms/.test(o3), o3.slice(0, 200));
const raw = JSON.stringify(j2); check("F18", "report never lists the excluded firm (included firms appear in exceptions by contract)", !raw.includes(String(ids.firmA)), "");
await client.close(); summary();
