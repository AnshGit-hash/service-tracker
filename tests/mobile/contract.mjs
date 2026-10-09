// Server-contract probe for the mobile client's assumptions (throwaway local stack only).
import { api, login, connect } from "../security/lib.mjs";
import { ObjectId } from "mongodb";
const admin = (await login("adminA@qa.test")).json.token, eng = (await login("engA@qa.test")).json.token;
const { db } = await connect();
const eid = (await db.collection("users").findOne({ email: "engA@qa.test" }))._id;
const c = await api("POST", "/api/on-site/requests", { token: admin, body: { customerDetails: { name: "OS", phone: "9000000100", address: "a" }, productDetails: { name: "AC", problemDescription: "x" } } });
const id = c.json.id;
await api("POST", `/api/on-site/requests/${id}/assign`, { token: admin, body: { engineerId: String(eid) } });
await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { status: "work_in_progress" } });
const s = async (st) => { const r = await api("POST", `/api/on-site/requests/${id}/status`, { token: eng, body: { status: st }, headers: { "idempotency-key": "k1" } }); console.log("->", st, r.status, r.text.slice(0, 140)); };
await s("on_hold"); await s("on_hold"); await s("work_in_progress"); await s("work_in_progress"); await s("nonsense");
await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { status: "closed" } });
await s("on_hold");
process.exit(0);
