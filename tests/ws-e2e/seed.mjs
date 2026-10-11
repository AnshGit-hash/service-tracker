// Seeds ws_qa_test (replica set on :27018) with synthetic firms/users/catalogue. Refuses anything else.
import { MongoClient, ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
export const PASSWORD = "WsQa#12345"; // throwaway, local only
const uri = process.env.MONGODB_URI, name = process.env.MONGODB_DB;
if (!/^mongodb:\/\/127\.0\.0\.1:27018/.test(uri || "") || !/_test$/.test(name || "") || name === "st_dryrun_20261010") throw new Error("refusing: not the local test DB");
export async function seed() {
  const client = await MongoClient.connect(uri); const db = client.db(name);
  for (const c of await db.listCollections().toArray()) await db.collection(c.name).deleteMany({});
  const hash = await bcrypt.hash(PASSWORD, 10), now = new Date(), ids = {};
  const future = new Date(Date.now() + 365 * 864e5);
  const firm = async (k, n) => { const _id = new ObjectId(); await db.collection("firms").insertOne({ _id, name: n, address: "x", phone: "0000000000", email: `${k}@f.test`, type: "distributor", createdAt: now, subscriptionTier: "advanced", subscriptionStatus: "active", subscriptionExpiryDate: future, monthlyRequestCount: 0, enableWhatsApp: false }); ids[k] = _id; return _id; };
  const user = async (k, role, phone, firmId, extra = {}) => { const _id = new ObjectId(); await db.collection("users").insertOne({ _id, name: `WS ${k}`, email: `${k}@ws.test`, phone, password: hash, role, status: "active", firmId, createdAt: now, ...extra }); ids[k] = _id; return _id; };
  const A = await firm("firmA", "WS Firm A"), B = await firm("firmB", "WS Firm B");
  await user("adminA", "firmAdmin", "9100000011", A); await user("empA", "employee", "9100000012", A);
  await user("engA", "engineer", "9100000013", A, { address: "x", area: "x", pincode: "110001" });
  await user("adminB", "firmAdmin", "9100000021", B); await user("empB", "employee", "9100000022", B);
  await user("empNoMod", "employee", "9100000014", A, { permissions: ["stock"] });
  for (const [k, F] of [["A", A], ["B", B]]) {
    const co = new ObjectId(), pr = new ObjectId(), ct = new ObjectId(), ct2 = new ObjectId();
    await db.collection("companies").insertOne({ _id: co, firmId: F, name: `Acme${k}`, createdAt: now });
    await db.collection("products").insertOne({ _id: pr, firmId: F, companyId: co, name: `Split AC ${k}`, modelNo: `X1${k}`, warranty: 12, createdAt: now });
    await db.collection("contacts").insertOne({ _id: ct, firmId: F, name: `Rahul ${k}`, phone: `98000000${k === "A" ? "01" : "02"}`, address: "12 Main St", email: "", type: "customer", createdAt: now });
    await db.collection("contacts").insertOne({ _id: ct2, firmId: F, name: `Priya ${k}`, phone: `98000000${k === "A" ? "11" : "12"}`, address: "34 Side St", email: "", type: "customer", createdAt: now });
    Object.assign(ids, { ["co" + k]: co, ["pr" + k]: pr, ["ct" + k]: ct, ["ct2" + k]: ct2 });
  }
  await client.close(); return ids;
}
if (import.meta.url === `file://${process.argv[1]}`) { const ids = await seed(); console.log(Object.keys(ids).length, "ids seeded"); }
