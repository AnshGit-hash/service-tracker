// T-151 / T-150 seed for the LIC R1 QA run (mobile and web click-through). Local throwaway database ONLY.
//
//   node tests/mobile/lic-r1-seed.mjs --db smartcare_qa_r1_click_test [--uri mongodb://127.0.0.1:27019/?replicaSet=rs0] [--out creds.json]
//
// Refuses anything but a local server and a database name ending in _test. Passwords are generated at random on every run and written to
// the --out file (default: ./lic-r1-creds.json in the current directory), never printed. Start the dev server on the same database, e.g.
//   MONGODB_URI=<uri> MONGODB_DB=<db> MONGODB_TALLY_URI=<uri> MONGODB_TALLY_DB=<db> JWT_SECRET_KEY=<dummy> npx next dev -p 3400
//
// Firms seeded (all Legacy by default, i.e. no `entitlements` field, exactly like production before the migration):
//   Acme Basic       basic tier, active, WhatsApp off     users: firmAdmin, employee (legacy), employee (restricted), engineer, branchManager
//   Acme Advanced    advanced tier, active, WhatsApp on   users: firmAdmin, employee
//   Grace Co         expiry 2 days ago        (grace)     firmAdmin
//   ReadOnly Co      expiry 10 days ago       (readOnly)  firmAdmin
//   Blocked Co       expiry 40 days ago       (blocked)   firmAdmin
//   Limited Co       materialized plan with 5 modules off, employees limit 2, products limit 1 (at 100%), monthly RMAs 10 (at 80%)
// plus a masterAdmin, a customer, a service-center organisation, and sample company/product/contact/RMA data for Acme Basic.
import fs from "node:fs";
import crypto from "node:crypto";
import { MongoClient, ObjectId } from "mongodb";
import bcrypt from "bcryptjs";

const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : fallback;
};
const uri = arg("uri", "mongodb://127.0.0.1:27019/?replicaSet=rs0");
const dbName = arg("db");
const out = arg("out", "./lic-r1-creds.json");
if (!dbName || !dbName.endsWith("_test")) throw new Error("Refusing: --db is required and must end in _test.");
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/?]/.test(uri)) throw new Error("Refusing: the MongoDB server must be local.");
if (/:27018\b/.test(uri)) throw new Error("Refusing: port 27018 belongs to another project.");

const DAY = 86_400_000;
const password = `Qa-${crypto.randomBytes(6).toString("hex")}-Aa1!`;
const hash = await bcrypt.hash(password, 8);
const client = await MongoClient.connect(uri);
const db = client.db(dbName);
await db.dropDatabase();

let phone = 9_100_000_000;
const creds = { password, users: {} };
async function user(key, role, firm, extra = {}) {
    const _id = new ObjectId();
    const email = `${key}@lic-qa.test`;
    await db.collection("users").insertOne({ _id, name: key, email, phone: String(phone++), password: hash, role, status: "active", firmId: firm ?? null, createdAt: new Date(), ...extra });
    creds.users[key] = { email, role, id: String(_id) };
    return _id;
}
async function firm(key, name, extra = {}) {
    const _id = new ObjectId();
    await db.collection("firms").insertOne({ _id, name, type: "distributor", subscriptionStatus: "active", subscriptionTier: "basic", enableWhatsApp: false, address: "1 QA Road", createdAt: new Date(), ...extra });
    creds[key] = String(_id);
    return _id;
}

await user("master", "masterAdmin", null);
const basic = await firm("basicFirm", "Acme Basic", { subscriptionExpiryDate: new Date(Date.now() + 90 * DAY) });
await user("basic-admin", "firmAdmin", basic);
await user("basic-employee", "employee", basic);
await user("basic-employee-restricted", "employee", basic, { permissions: ["contacts", "products"] });
await user("basic-engineer", "engineer", basic, { address: "QA Lane" });
const branchId = new ObjectId();
await db.collection("onSiteBranches").insertOne({ _id: branchId, firmId: basic, name: "North Centre", status: "active", servicePincodes: ["110001"], createdAt: new Date(), updatedAt: new Date() });
await user("basic-branch-manager", "branchManager", basic, { branchId });
const adv = await firm("advancedFirm", "Acme Advanced", { subscriptionTier: "advanced", enableWhatsApp: true });
await user("advanced-admin", "firmAdmin", adv);
await user("advanced-employee", "employee", adv);
for (const [key, name, days] of [["graceFirm", "Grace Co", -2], ["readOnlyFirm", "ReadOnly Co", -10], ["blockedFirm", "Blocked Co", -40]]) {
    const id = await firm(key, name, { subscriptionExpiryDate: new Date(Date.now() + days * DAY) });
    await user(`${key.replace("Firm", "")}-admin`, "firmAdmin", id);
}

// Limited Co: a materialized plan with several modules off and limits near their caps.
const modules = Object.fromEntries(["service-requests", "customer-portal", "public-tracking", "on-site", "engineers", "branches", "products", "companies", "stock", "installation", "service-centers", "transport-challans", "reports", "tally-billing", "contacts", "deleted-logs", "whatsapp-notifications", "serial-anchors", "mobile-app", "employees"].map((k) => [k, true]));
for (const k of ["tally-billing", "transport-challans", "installation", "reports", "deleted-logs"]) modules[k] = false;
const limited = await firm("limitedFirm", "Limited Co", {
    subscriptionTier: "advanced", enableWhatsApp: true,
    plan: { templateKey: "legacy-advanced" },
    entitlements: { modules, limits: { employees: 2, engineers: null, monthlyServiceRequests: 10, products: 1, storageGb: null, branches: null }, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["tally-billing", "transport-challans", "installation", "reports", "deleted-logs"], limits: ["employees", "monthlyServiceRequests", "products"], lifecycle: false }, version: 3, updatedAt: new Date() },
});
await user("limited-admin", "firmAdmin", limited);
await user("limited-employee", "employee", limited);
await user("limited-employee2", "employee", limited, { permissions: ["contacts"] });

// Sample data for Acme Basic
const company = new ObjectId(), product = new ObjectId(), contact = new ObjectId();
await db.collection("companies").insertOne({ _id: company, firmId: basic, name: "Acme Appliances", createdAt: new Date() });
await db.collection("products").insertOne({ _id: product, firmId: basic, name: "Split AC 1.5T", modelNo: "AC-15", category: "AC", warranty: 12, serviceCharge: 0, companyId: company, createdAt: new Date() });
await db.collection("contacts").insertOne({ _id: contact, firmId: basic, name: "Rahul Customer", phone: "9822222222", type: "customer", email: "", address: "12 Test Street", createdAt: new Date() });
await db.collection("serviceRequests").insertOne({
    firmId: basic, rmaCode: "2026-QAR001", status: "received", contactId: contact, createdAt: new Date(), updatedAt: new Date(),
    servicedProducts: [{ productId: product, productName: "Split AC 1.5T", modelNo: "AC-15", companyId: company, quantity: 1, items: [{ serialNumber: "SN-QA-0001", problemDescription: "Not cooling", status: "received", inWarranty: true, purchaseDate: "2026-06-01" }] }],
});
// Limited Co: 1 product (limit 1 = 100%), 8 RMAs counted this month (limit 10 = 80%)
await db.collection("products").insertOne({ firmId: limited, name: "Fan", modelNo: "F1", category: "Fan", warranty: 6, companyId: company, createdAt: new Date() });
const period = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
await db.collection("usageCounters").insertOne({ _id: `${limited}:monthlyServiceRequests:${period}`, firmId: limited, resource: "monthlyServiceRequests", period, count: 8, updatedAt: new Date() });
await db.collection("usageAlerts").insertMany([
    { _id: `${limited}:monthlyServiceRequests:${period}:80`, firmId: limited, resource: "monthlyServiceRequests", threshold: 80, period, limit: 10, used: 8, at: new Date(), read: false },
    { _id: `${limited}:products:all:100`, firmId: limited, resource: "products", threshold: 100, period: "all", limit: 1, used: 1, at: new Date(), read: false },
]);
// A customer and a service-center organisation
await user("customer", "customer", null);
const sc = await firm("scFirm", "QA Service Center", { type: "service-center", subscriptionTier: undefined });
await user("sc-user", "service-center", sc);

fs.writeFileSync(out, JSON.stringify(creds, null, 2), { mode: 0o600 });
console.log(`Seeded ${dbName} on ${uri.replace(/\/\/.*@/, "//")}. Credentials written to ${out} (not printed).`);
await client.close();
