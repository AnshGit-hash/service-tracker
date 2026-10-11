// Seeds ws_qa_test for the manual browser walk (mode on for firm A): grandfathered root + replacement, normal anchored serial with 2 jobs,
// an RMA whose closed item's stored date differs from the anchor, an on-site ticket. Usage: node tests/ws-e2e/browser-seed.mjs
import { execFileSync } from "node:child_process";
import { ObjectId, seed, connect, http, loginAll, PHONES, check, day, J, rmaBody } from "./lib.mjs";
const ids = await seed(); const { client, db } = await connect(); const T = await loginAll(PHONES);
await db.collection("firms").updateMany({}, { $set: { serialAnchorMode: "off" } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rma = (items, contact, F = "A") => http("POST", "/api/employee/service-requests", { token: T["emp" + F], body: rmaBody(ids, F, items, contact) });
const otp = (id, s) => db.collection("serviceRequests").updateOne({ _id: new ObjectId(id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 6e5), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: [s] } } });
const st = async (id, s, newStatus, details) => { await otp(id, s); return http("PUT", `/api/employee/service-requests/${id}/batch-status-update`, { token: T.empA, body: { otp: "123456", updates: [{ serialNumber: s, newStatus, details }] } }); };
const out = {};
out.gfFirst = (await rma([{ serial: "GFB-1001", date: "2025-01-01" }])).json.id; await sleep(1100);
out.gfSecond = (await rma([{ serial: "GFB-1001", date: "2025-06-01" }], ids.ct2A)).json.id; await sleep(1100);
await st(out.gfSecond, "GFB-1001", "same_day_replacement", { replacements: [{ oldSerial: "GFB-1001", newSerial: "GFB-2002" }], notes: "doa" }); await sleep(1100);
out.gfRepl = (await rma([{ serial: "GFB-2002", date: "2025-06-01" }])).json.id; await sleep(1100);
out.gf2a = (await rma([{ serial: "GFB-3003", date: "2025-02-01" }])).json.id; await sleep(1100);
await rma([{ serial: "GFB-3003", date: "2025-09-01" }], ids.ct2A);
console.log(execFileSync("npx", ["tsx", "scripts/backfill-serial-anchors.ts", "--confirm=ws_qa_test", "--out=.tmp/anchor-backfill-qa", "--run-id=qa-browser", "--apply"], { env: process.env, encoding: "utf8" }).split("\n").slice(-4).join("\n"));
await db.collection("firms").updateMany({}, { $set: { serialAnchorMode: "on" } });
// normal anchored serial, two jobs; closed item with a differing stored date; open item
out.n1 = (await rma([{ serial: "NRM-5001", date: "2026-02-05" }])).json.id;
out.n2 = (await rma([{ serial: "NRM-5001", date: "2026-03-20" }], ids.ct2A)).json.id;
const c = await rma([{ serial: "CLOSED-7001", date: "2026-02-05" }, { serial: "OPEN-7002", date: "2026-02-05" }]); out.closedRma = c.json.id;
await st(out.closedRma, "CLOSED-7001", "closed", { notes: "done" });
await db.collection("serviceRequests").updateOne({ _id: new ObjectId(out.closedRma) }, { $set: { "servicedProducts.0.items.0.purchaseDate": new Date("2026-01-15T00:00:00Z"), "servicedProducts.0.items.0.inWarranty": false, "servicedProducts.0.items.0.serviceCharge": 450 } });
const os = await http("POST", "/api/on-site/requests", { token: T.empA, body: { customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: "NRM-5001", problemDescription: "Not cooling" }, billingDetails: {}, notifyCustomer: false } });
out.onsite = os.json?.id; console.log("onsite", os.status, J(os.json).slice(0, 200));
console.log(J(out)); await client.close();
