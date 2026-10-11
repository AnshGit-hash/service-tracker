// Seeds ws_qa_test for the T-140 browser walk (mode off for both firms): an RMA with a closed + an open item, a completed on-site ticket, an open on-site ticket.
import { ObjectId, seed, connect, http, loginAll, PHONES, rmaBody, J } from "./lib.mjs";
const ids = await seed(); const { client, db } = await connect(); const T = await loginAll(PHONES);
await db.collection("firms").updateMany({}, { $set: { serialAnchorMode: process.argv[2] || "off" } });
const r = await http("POST", "/api/employee/service-requests", { token: T.empA, body: rmaBody(ids, "A", [{ serial: "BR-CLOSED-1", date: "2026-02-05" }, { serial: "BR-OPEN-2", date: "2026-02-05" }]) });
await db.collection("serviceRequests").updateOne({ _id: new ObjectId(r.json.id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 6e5), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: ["BR-CLOSED-1"] } } });
const c = await http("PUT", `/api/employee/service-requests/${r.json.id}/batch-status-update`, { token: T.empA, body: { otp: "123456", updates: [{ serialNumber: "BR-CLOSED-1", newStatus: "closed", details: { notes: "done" } }] } });
await db.collection("serviceRequests").updateOne({ _id: new ObjectId(r.json.id) }, { $set: { "servicedProducts.0.items.0.inWarranty": false, "servicedProducts.0.items.0.serviceCharge": 450 } });
const mk = (s) => http("POST", "/api/on-site/requests", { token: T.empA, body: { customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: s, problemDescription: "Not cooling" }, billingDetails: { billingDate: "2026-02-05" }, notifyCustomer: false } });
const t1 = await mk("BR-ONS-1"), t2 = await mk("BR-ONS-OPEN");
await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(t1.json.id) }, { $set: { status: "closed" } });
console.log(J({ rma: r.json.id, close: c.status, closedTicket: t1.json.id, openTicket: t2.json.id, ticketId: (await db.collection("onSiteRequests").findOne({ _id: new ObjectId(t1.json.id) })).ticketId }));
await client.close();
