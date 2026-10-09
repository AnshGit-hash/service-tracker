// Shared helpers for the batch-1 security verification. Talks to a local `next dev` on :3100,
// a throwaway mongod on :27099 and the mock WhatsApp (:4010) / MinIO (:4011) servers.
import { MongoClient, ObjectId } from "mongodb";
import bcrypt from "bcryptjs";

export const BASE = process.env.QA_BASE || "http://127.0.0.1:3100";
export const PASSWORD = "QaPass#123"; // throwaway local-only password, seeded below
export const MONGO = "mongodb://127.0.0.1:27099";
export const DB = "qa_smartcare";

export const results = [];
let ipCounter = 1;
export const freshIp = () => `10.77.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

export async function connect() {
  const client = await MongoClient.connect(MONGO);
  return { client, db: client.db(DB) };
}

export async function api(method, path, { body, token, cookie, ip, headers = {}, raw } = {}) {
  const h = { "x-real-ip": ip || freshIp(), ...headers };
  if (body !== undefined && raw === undefined) h["content-type"] = "application/json";
  if (token) h.authorization = `Bearer ${token}`;
  if (cookie) h.cookie = cookie;
  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

/** Records one check. `pass` is a boolean; `evidence` is the short request/response summary. */
export function check(id, group, desc, pass, evidence) {
  results.push({ id, group, desc, pass: !!pass, evidence });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id}  ${desc}  :: ${evidence}`);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waLog() {
  return (await fetch("http://127.0.0.1:4010/__log")).json();
}
export async function waClear() {
  await fetch("http://127.0.0.1:4010/__log", { method: "DELETE" });
}
/** The most recent OTP the mock WhatsApp "delivered" to the given phone (digits compared on the last 10). */
export async function lastOtpTo(phone) {
  const log = await waLog();
  const last10 = String(phone).replace(/\D/g, "").slice(-10);
  for (let i = log.length - 1; i >= 0; i--) {
    const b = log[i].body;
    if (!b || !String(b.to || "").endsWith(last10)) continue;
    const p = b.template?.components?.find((c) => c.type === "body")?.parameters?.[0]?.text;
    if (p && /^\d{6}$/.test(p)) return p;
  }
  return null;
}

export async function login(identifier, password = PASSWORD, extra = {}) {
  const r = await api("POST", "/api/auth/login", { body: { identifier, password, ...extra } });
  return r;
}

export function cookieOf(res) {
  const set = res.headers.getSetCookie?.() ?? [];
  return set;
}

/** Deep-search any JSON for a string/number equal to `needle`. */
export function containsValue(obj, needle) {
  if (obj === null || obj === undefined) return false;
  if (typeof obj === "string" || typeof obj === "number") return String(obj) === String(needle);
  if (Array.isArray(obj)) return obj.some((v) => containsValue(v, needle));
  if (typeof obj === "object") return Object.values(obj).some((v) => containsValue(v, needle));
  return false;
}
export function hasKey(obj, key) {
  if (obj === null || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some((v) => hasKey(v, key));
  return Object.entries(obj).some(([k, v]) => k === key || hasKey(v, key));
}

export async function seed(db) {
  for (const c of await db.listCollections().toArray()) await db.collection(c.name).deleteMany({});
  const hash = await bcrypt.hash(PASSWORD, 10);
  const now = new Date();
  const future = new Date(Date.now() + 365 * 86400000);
  const ids = {};
  const mkFirm = async (key, name, type) => {
    const _id = new ObjectId();
    await db.collection("firms").insertOne({
      _id, name, address: `${name} street`, phone: "0000000000", email: `${key}@firm.test`, website: "", type,
      createdAt: now, subscriptionTier: "advanced", subscriptionStatus: "active", subscriptionExpiryDate: future,
      monthlyRequestCount: 0, enableWhatsApp: true,
    });
    ids[key] = _id;
    return _id;
  };
  const mkUser = async (key, role, phone, firmId, extra = {}) => {
    const _id = new ObjectId();
    await db.collection("users").insertOne({
      _id, name: `QA ${key}`, email: `${key}@qa.test`, phone, password: hash, role, status: "active", firmId, createdAt: now, ...extra,
    });
    ids[key] = _id;
    return _id;
  };
  const firmA = await mkFirm("firmA", "QA Firm A", "distributor");
  const firmB = await mkFirm("firmB", "QA Firm B", "distributor");
  const firmSC = await mkFirm("firmSC", "QA Service Centre Co", "service-center");
  await mkUser("master", "masterAdmin", "9000000001", null);
  await mkUser("adminA", "firmAdmin", "9000000011", firmA);
  await mkUser("empA", "employee", "9000000012", firmA);
  await mkUser("engA", "engineer", "9000000013", firmA, { address: "x", area: "x", pincode: "110001" });
  await mkUser("adminB", "firmAdmin", "9000000021", firmB);
  await mkUser("empB", "employee", "9000000022", firmB);
  await mkUser("sc1", "service-center", "9000000050", firmSC);
  await mkUser("sc2", "service-center", "9000000051", firmSC);
  await mkUser("cust1", "customer", "9000000100", null);
  await mkUser("cust2", "customer", "9000000101", null);
  await mkUser("custNew", "customer", "9000000102", null);
  // two accounts sharing a phone to exercise the select_user flow
  await mkUser("dupA", "employee", "9000000200", firmA);
  await mkUser("dupB", "employee", "9000000200", firmB);
  await db.collection("firms").updateOne({ _id: firmA }, { $set: { adminId: ids.adminA } });
  await db.collection("firms").updateOne({ _id: firmB }, { $set: { adminId: ids.adminB } });

  // catalogue + contacts + RMAs per firm
  for (const [k, firmId, empKey] of [["A", firmA, "empA"], ["B", firmB, "empB"]]) {
    const companyId = new ObjectId(), productId = new ObjectId(), contactId = new ObjectId();
    await db.collection("companies").insertOne({ _id: companyId, firmId, name: `Co${k}`, createdAt: now });
    await db.collection("products").insertOne({ _id: productId, firmId, companyId, name: `Prod${k}`, modelNo: `M${k}`, createdAt: now });
    const custPhone = k === "A" ? "9000000100" : "9000000101";
    await db.collection("contacts").insertOne({ _id: contactId, firmId, name: `Customer ${k}`, phone: custPhone, address: "addr", email: "", type: "customer", createdAt: now });
    ids["company" + k] = companyId; ids["product" + k] = productId; ids["contact" + k] = contactId;
    const mkItem = (serial, status) => ({ serialNumber: serial, problemDescription: "dead", purchaseDate: null, inWarranty: true, serviceCharge: 123, status, ...(status === "closed" ? { closedAt: now } : {}) });
    const rmaId = new ObjectId();
    await db.collection("serviceRequests").insertOne({
      _id: rmaId, firmId, contactId, rmaCode: k === "A" ? "2026-QAAAA2" : "2026-QBBBB2", status: "in_for_service",
      billReferenceNo: null, billImageUrl: null, overallServiceCharge: 500, rmaSlipUrl: null, finalChallanUrl: null,
      createdByUserId: ids[empKey], createdAt: now, updatedAt: now,
      servicedProducts: [{ productId, productName: `Prod${k}`, modelNo: `M${k}`, companyId, companyName: `Co${k}`, quantity: 3,
        items: [mkItem(`SN-${k}1`, "in_for_service"), mkItem(`SN-${k}2`, "closed"), mkItem(`SN-${k}3`, "in_for_service")] }],
      statusUpdates: [{ _id: new ObjectId(), status: "in_for_service", updatedAt: now, updatedByUserId: ids[empKey], details: { notes: "created" } }],
      serviceCenterStatusUpdates: [], pendingOtp: null,
      payments: [{ _id: new ObjectId(), amount: 77, paymentMode: "cash", collectedAt: now, collectedByUserId: ids[empKey] }],
    });
    ids["rma" + k] = rmaId;
  }
  // service contact in firm A and B carrying sc1's phone; challan A -> sc1 for SN-A1; challan B -> sc1-phone-contact? (no: B ships to a different centre)
  const scContactA = new ObjectId();
  await db.collection("service_contacts").insertOne({ _id: scContactA, firmId: firmA, name: "SC1 Contact", phone: "9000000050", address: "x", createdAt: now });
  const scContactB = new ObjectId();
  await db.collection("service_contacts").insertOne({ _id: scContactB, firmId: firmB, name: "Other centre", phone: "9111111111", address: "x", createdAt: now });
  const challanA = new ObjectId(), challanB = new ObjectId();
  await db.collection("transportChallans").insertOne({
    _id: challanA, firmId: firmA, serviceCenterId: scContactA, challanNumber: "TC-A-1", status: "dispatched", createdAt: now,
    items: [{ serviceRequestId: ids.rmaA, rmaCode: "2026-QAAAA2", serialNumber: "SN-A1", productName: "ProdA", received: false }],
  });
  await db.collection("transportChallans").insertOne({
    _id: challanB, firmId: firmB, serviceCenterId: scContactB, challanNumber: "TC-B-1", status: "dispatched", createdAt: now,
    items: [{ serviceRequestId: ids.rmaB, rmaCode: "2026-QBBBB2", serialNumber: "SN-B1", productName: "ProdB", received: false }],
  });
  ids.challanA = challanA; ids.challanB = challanB;
  return ids;
}
