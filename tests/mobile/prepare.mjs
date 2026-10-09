// Re-seeds the throwaway DB and writes tests/mobile/jobs.json (ids the on-device test needs).
import fs from "node:fs";
import { ObjectId } from "mongodb";
import { connect, seed, api, login } from "../security/lib.mjs";
const { client, db } = await connect();
if (db.databaseName !== "qa_smartcare") throw new Error("refusing: not the QA db");
const ids = await seed(db);
const admin = (await login("adminA@qa.test")).json.token;
const jobs = [];
for (let i = 0; i < 6; i++) {
  const c = await api("POST", "/api/on-site/requests", { token: admin, body: { customerDetails: { name: `OS ${i}`, phone: "9000000100", address: "a" }, productDetails: { name: "AC", problemDescription: "x" } } });
  await api("POST", `/api/on-site/requests/${c.json.id}/assign`, { token: admin, body: { engineerId: String(ids.engA) } });
  await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(c.json.id) }, { $set: { status: "work_in_progress" } });
  jobs.push(c.json.id);
}
const out = { jobs, rmaId: String(ids.rmaA), serial: "SN-A1", custPhone: "9000000100", password: "QaPass#123", employee: "empA@qa.test", engineer: "engA@qa.test", admin: "adminA@qa.test" };
fs.writeFileSync(new URL("./jobs.json", import.meta.url), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
await client.close();
