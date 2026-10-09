// Re-test of the batch-1 fixes (BUG-001..004, review B3, B6, B7, B11, B12, B14, B17) with extra variants.
import { api, check, connect, seed, login, PASSWORD, freshIp, lastOtpTo, waClear, results } from "./lib.mjs";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { ObjectId } from "mongodb";
const { client, db } = await connect();
const ids = await seed(db);
const clearRL = () => db.collection("rateLimits").deleteMany({});
const S = (x) => String(x);
const tok = {};
for (const k of ["master", "adminA", "empA", "engA", "cust1", "cust2", "custNew"]) tok[k] = (await login(`${k}@qa.test`)).json.token;

// ===== BUG-001 variants: edit-info must never turn an open item into a closed one =====
const origClosed = new Set(["SN-A2"]);
const mk = (items) => ({ contactId: S(ids.contactA), billReferenceNo: "B", overallServiceCharge: 1,
  servicedProducts: [{ productId: S(ids.productA), productName: "ProdA", modelNo: "MA", companyId: S(ids.companyA), companyName: "CoA", quantity: items.length, items }] });
const it = (serial, extra = {}) => ({ serialNumber: serial, problemDescription: "edit " + serial, purchaseDate: null, inWarranty: true, serviceCharge: 1, ...extra });
async function resetRma() {
  const now = new Date();
  const m = (s, st) => ({ serialNumber: s, problemDescription: "dead", purchaseDate: null, inWarranty: true, serviceCharge: 123, status: st, ...(st === "closed" ? { closedAt: now } : {}) });
  await db.collection("serviceRequests").updateOne({ _id: ids.rmaA }, { $set: { "servicedProducts.0.items": [m("SN-A1", "in_for_service"), m("SN-A2", "closed"), m("SN-A3", "gone_for_service")], pendingOtp: null } });
}
async function edit(label, items, expectOk = true) {
  await resetRma();
  const r = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}`, { token: tok.empA, body: mk(items) });
  const after = (await db.collection("serviceRequests").findOne({ _id: ids.rmaA })).servicedProducts.flatMap((p) => p.items);
  const closed = after.filter((i) => i.status === "closed" || i.closedAt);
  // invariant: only the original closed item (serial SN-A2) may be closed, at most once
  const bad = closed.filter((i) => !origClosed.has(i.serialNumber)).length > 0 || closed.length > 1;
  const desc = after.map((i) => `${i.serialNumber}:${i.status}`).join(",");
  check(`R1.${label}`, "Re-test", `BUG-001 variant "${label}": no open item becomes closed (and no new closed items)`, !bad && (!expectOk || r.status === 200 || r.status === 400), `PUT edit -> ${r.status} ${r.json?.error ?? ""}; items after: ${desc}`);
  return { r, after };
}
{
  let x = await edit("reorder", [it("SN-A2"), it("SN-A1"), it("SN-A3")]);
  check("R1.reorder-status-stays", "Re-test", "Reorder keeps each status with its serial (A1 open, A2 closed, A3 gone_for_service) and the legit edit succeeds", x.r.status === 200 && x.after.find((i) => i.serialNumber === "SN-A1").status === "in_for_service" && x.after.find((i) => i.serialNumber === "SN-A2").status === "closed" && x.after.find((i) => i.serialNumber === "SN-A3").status === "gone_for_service", x.after.map((i) => `${i.serialNumber}:${i.status}`).join(","));
  await edit("reverse", [it("SN-A3"), it("SN-A2"), it("SN-A1")]);
  await edit("rename-open-to-closed-serial", [it("SN-A2"), it("SN-A2"), it("SN-A3")]);   // two items now claim the closed serial
  await edit("rename-case-variant", [it("sn-a2"), it("SN-A1X"), it("SN-A3")]);            // lower-case serial of the closed item, A1 renamed
  await edit("rename-closed-item", [it("SN-A1"), it("SN-A9"), it("SN-A3")]);              // closed item renamed
  await edit("duplicate-serials", [it("SN-A1"), it("SN-A1"), it("SN-A1")]);
  await edit("duplicate-closed-serial", [it("SN-A2"), it("SN-A2"), it("SN-A2")]);
  await edit("add-and-remove", [it("SN-A1"), it("NEW-1"), it("NEW-2")]);                  // drops A2 and A3, adds two
  await edit("remove-closed-add-new", [it("SN-A1"), it("SN-A3"), it("SN-A2-NEW")]);
  await edit("whitespace-serial", [it(" SN-A2 "), it("SN-A1"), it("SN-A3")]);
  await edit("injected-status", [it("SN-A1", { status: "closed", closedAt: new Date().toISOString() }), it("SN-A2"), it("SN-A3", { status: "closed" })]);
  const x2 = await edit("typo-fix-open-item", [it("SN-A1"), it("SN-A2"), it("SN-A3-FIXED")]);
  const a3 = x2.after.find((i) => i.serialNumber === "SN-A3-FIXED");
  check("R1.note-rename-resets", "Observation", "Correcting a typo in an in-progress item's serial resets its status to in_for_service (history not carried by position any more)", true, `SN-A3 was gone_for_service; after rename SN-A3-FIXED status=${a3?.status}`);
  const x3 = await edit("rename-closed", [it("SN-A1"), it("SN-A2-RENAMED"), it("SN-A3")]);
  check("R1.note-closed-rename", "Observation", "Renaming a CLOSED item makes it a fresh open item (no OTP needed to reopen)", true, `after: ${x3.after.map((i) => i.serialNumber + ":" + i.status)}`);
}
await resetRma();

// ===== BUG-002/B6: delete-account =====
await clearRL();
{
  const codes = [];
  for (let i = 0; i < 14; i++) codes.push((await api("POST", "/api/profile/delete-account", { token: tok.custNew, body: { password: "wrong" + i } })).status);
  check("R2.delete-400-then-429", "Re-test", "Delete-account: wrong password -> 400 first, then 429 within 14 guesses", codes[0] === 400 && !codes.includes(401) && codes.includes(429), `statuses=${codes.join(",")}`);
  await clearRL();
  const ok = await api("POST", "/api/profile/delete-account", { token: tok.custNew, body: { password: PASSWORD } });
  check("R2.delete-legit", "Re-test", "Delete-account with the right password still works", ok.status === 200, `-> ${ok.status} ${ok.text.slice(0, 120)}`);
}

// ===== BUG-003/B7: check-in bad photos =====
{
  const c = await api("POST", "/api/on-site/requests", { token: tok.adminA, body: { customerDetails: { name: "S", phone: "9000000100", address: "a" }, productDetails: { name: "TV", problemDescription: "x" } } });
  await api("POST", `/api/on-site/requests/${c.json.id}/assign`, { token: tok.adminA, body: { engineerId: S(ids.engA) } });
  const post = (photos) => api("POST", `/api/on-site/requests/${c.json.id}/check-in`, { token: tok.engA, body: { photos } });
  const u = (n) => `https://storage.smarttcare.com/smart-care/onsite/${n}.jpg`;
  const cases = [["empty", []], ["not-array", "x"], ["foreign-url", [{ kind: "serial", url: "http://evil.example/x.jpg" }]], ["missing-kinds", [{ kind: "serial", url: u("a") }]], ["bad-kind", [{ kind: "zzz", url: u("a") }]], ["too-many", Array.from({ length: 25 }, () => ({ kind: "other", url: u("a") }))]];
  const bad = [];
  for (const [n, p] of cases) { const r = await post(p); if (r.status !== 400 || !r.json?.error || /Something went wrong/.test(r.json.error)) bad.push(`${n}->${r.status} ${r.json?.error}`); }
  const reason = (await post([{ kind: "serial", url: u("a") }])).json?.error;
  check("R3.checkin-400", "Re-test", "Check-in with 6 kinds of bad photos -> 400 with a specific reason (not generic 500)", bad.length === 0, bad.length ? bad.join(" | ") : `all 400; sample reason: "${reason}"`);
  const good = await post([{ kind: "serial", url: u("a") }, { kind: "product", url: u("b") }, { kind: "issue", url: u("c") }]);
  check("R3.checkin-ok", "Re-test", "Check-in with valid photos still 200", good.status === 200, `-> ${good.status}`);
}

// ===== B11: phone format variants share limits =====
await clearRL(); await waClear();
{
  const variants = ["9777700001", "+919777700001", "09777700001", "97777 00001", "+91 97777-00001", "97-77700001"];
  const codes = [];
  for (const v of variants) { codes.push((await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: v } })).status); await db.collection("registrationOtps").deleteMany({}); }
  check("R4.send-otp-variants", "Re-test", "Registration send-otp: 6 spellings of one number share one budget (3/hour) -> from 4th is 429 (cooldown rows deleted, fresh IPs, to isolate)", codes.slice(0, 3).every((s) => s === 200) && codes.slice(3).every((s) => s === 429), `statuses=${codes.join(",")}`);
  // cooldown shared
  await clearRL();
  const a = await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: "9777700002" } });
  const b = await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: "+91 97777-00002" } });
  check("R4.cooldown-variants", "Re-test", "Cooldown applies across spellings (second spelling right after first -> 429)", a.status === 200 && b.status === 429, `${a.status}, ${b.status}`);
  // OTP sent to one spelling verifies when registering with another spelling
  await clearRL(); await waClear();
  await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: "9777700003" } });
  const code = await lastOtpTo("9777700003");
  const reg = await api("POST", "/api/auth/register", { ip: freshIp(), body: { role: "customer", name: "V", email: "var@qa.test", phone: "+91 97777 00003", password: "Passw0rd!", otp: code } });
  const u = await db.collection("users").findOne({ email: "var@qa.test" });
  check("R4.register-variant", "Re-test", "Customer registration works when the phone is typed in another spelling than the OTP was sent to; stored phone is normalised", reg.status === 201 && !!u, `-> ${reg.status} ${reg.json?.error ?? ""}; stored phone=${u?.phone}`);
  const dup = await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: "+91 90000-00100" } });
  check("R4.registered-variant", "Re-test", "send-otp for an already registered number in another spelling -> 409", dup.status === 409, `-> ${dup.status} ${dup.json?.error}`);
  // phone-change variants
  await clearRL(); await waClear();
  const pc = [];
  for (const v of ["9888800001", "+919888800001", "09888800001", "98888 00001"]) { pc.push((await api("POST", "/api/profile/phone-otp", { token: tok.cust2, body: { phone: v } })).status); await db.collection("phoneChangeOtps").deleteMany({}); }
  check("R4.phone-change-variants", "Re-test", "phone-otp: spellings of one number share the per-phone limit (3/hour) -> 4th is 429", pc.slice(0, 3).every((s) => s === 200) && pc[3] === 429, `statuses=${pc.join(",")}`);
  await clearRL(); await waClear(); await db.collection("phoneChangeOtps").deleteMany({});
  await api("POST", "/api/profile/phone-otp", { token: tok.cust2, body: { phone: "9888800009" } });
  const pcode = await lastOtpTo("9888800009");
  const up = await api("PUT", "/api/profile/update", { token: tok.cust2, body: { phone: "+91 98888 00009", phoneOtp: pcode } });
  const cu = await db.collection("users").findOne({ _id: ids.cust2 });
  check("R4.phone-change-ok", "Re-test", "Phone change still works when the confirm call uses another spelling", up.status === 200 && String(cu.phone).replace(/\D/g, "").endsWith("9888800009"), `-> ${up.status} ${up.json?.error ?? ""}; stored=${cu.phone}`);
  const same = await api("POST", "/api/profile/phone-otp", { token: tok.cust2, body: { phone: "09888800009" } });
  check("R4.same-number", "Re-test", "Asking for an OTP to your own current number in another spelling -> 400", same.status === 400, `-> ${same.status}`);
}

// ===== B14: approve twice =====
await clearRL();
{
  const pend = [];
  for (const n of [1, 2]) {
    await api("POST", "/api/auth/register", { body: { role: "firmAdmin", adminName: "P" + n, adminEmail: `ap${n}@x.test`, adminPhone: `97100000${n}0`, password: "Passw0rd!", firmName: "AP " + n, firmEmail: `apf${n}@x.test`, firmPhone: "1111111111" } });
    pend.push(S((await db.collection("users").findOne({ email: `ap${n}@x.test` }))._id));
  }
  await db.collection("transactions").deleteMany({});
  const body = { action: "approve", subscriptionValidity: 6, initialPayment: { amount: 1234, mode: "cash" } };
  const seq1 = await api("POST", `/api/master-admin/pending-registrations/${pend[0]}`, { token: tok.master, body });
  const seq2 = await api("POST", `/api/master-admin/pending-registrations/${pend[0]}`, { token: tok.master, body });
  const par = await Promise.all(Array.from({ length: 6 }, () => api("POST", `/api/master-admin/pending-registrations/${pend[1]}`, { token: tok.master, body })));
  const n = await db.collection("transactions").countDocuments({});
  const okCount = par.filter((r) => r.status === 200).length;
  check("R5.approve-twice", "Re-test", "Approve twice sequentially (200 then 404) and 6x in parallel (exactly one 200) -> exactly 2 ledger rows total (one per sign-up)", seq1.status === 200 && seq2.status === 404 && okCount === 1 && n === 2, `sequential ${seq1.status},${seq2.status}; parallel statuses=${par.map((r) => r.status).join(",")}; ledger rows=${n}`);
  const f = await db.collection("firms").findOne({ email: "apf2@x.test" });
  const l = await login("ap2@x.test", "Passw0rd!");
  check("R5.approved-ok", "Re-test", "Parallel-approved account is active with firm active + expiry and can sign in", f.subscriptionStatus === "active" && !!f.subscriptionExpiryDate && l.status === 200, `firm=${f.subscriptionStatus}; login ${l.status}`);
}

// ===== B3: master fallback global cap =====
await clearRL();
{
  await db.collection("users").updateOne({ _id: ids.master }, { $set: { password: bcrypt.hashSync("MasterOnly#9", 10) } });
  const users = ["adminA", "empA", "engA", "adminB", "empB", "sc1", "sc2", "cust1", "cust2", "dupA"].map((k) => k + "@qa.test");
  // 30 wrong-password logins, each triggers one fallback attempt (3 per identifier, fresh IPs)
  let wrong = [];
  for (let i = 0; i < 30; i++) wrong.push((await api("POST", "/api/auth/login", { ip: freshIp(), body: { identifier: users[i % 10], password: "nope" + i } })).status);
  const pastCap = await api("POST", "/api/auth/login", { ip: freshIp(), body: { identifier: "empB@qa.test", password: "MasterOnly#9" } });
  const normal = await api("POST", "/api/auth/login", { ip: freshIp(), body: { identifier: "empB@qa.test", password: PASSWORD } });
  const normalPhone = await api("POST", "/api/auth/login", { ip: freshIp(), body: { identifier: "9000000013", password: PASSWORD } });
  check("R6.master-fallback-cap", "Re-test", "After 30 fallback attempts in the window, the master password no longer works as a fallback (401)", wrong.every((s) => s === 401) && pastCap.status === 401, `30 wrong -> all 401? ${wrong.every((s) => s === 401)}; master pw on empB afterwards -> ${pastCap.status}`);
  check("R6.normal-logins-ok", "Re-test", "Normal logins with the account's own password are unaffected while the fallback is capped", normal.status === 200 && normalPhone.status === 200 && !normal.json.user.masterOverride, `email -> ${normal.status}; phone -> ${normalPhone.status}`);
  const direct = await api("POST", "/api/auth/login", { ip: freshIp(), body: { identifier: "master@qa.test", password: "MasterOnly#9" } });
  check("R6.master-own-login", "Re-test", "Master admin can still sign in to their OWN account while the fallback is capped", direct.status === 200 && direct.json.user.role === "masterAdmin", `-> ${direct.status}`);
  await clearRL();
  const back = await api("POST", "/api/auth/login", { ip: freshIp(), body: { identifier: "empB@qa.test", password: "MasterOnly#9" } });
  check("R6.fallback-window-resets", "Re-test", "Fallback works again once the window resets (so support impersonation is not permanently dead)", back.status === 200 && back.json.user.masterOverride === true, `-> ${back.status}`);
  await db.collection("users").updateOne({ _id: ids.master }, { $set: { password: bcrypt.hashSync(PASSWORD, 10) } });
}

// ===== B12: registration OTP not burnt by form errors =====
await clearRL(); await waClear();
{
  const phone = "9555500777";
  await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone } });
  const code = await lastOtpTo(phone);
  const base = { role: "customer", name: "N", phone, otp: code };
  const e1 = await api("POST", "/api/auth/register", { ip: freshIp(), body: { ...base, email: "cust1@qa.test", password: "Passw0rd!" } });   // duplicate email
  const e2 = await api("POST", "/api/auth/register", { ip: freshIp(), body: { ...base, email: "short@qa.test", password: "abc" } });        // short password
  const ok = await api("POST", "/api/auth/register", { ip: freshIp(), body: { ...base, email: "okreg@qa.test", password: "Passw0rd!" } });
  check("R7.otp-kept-on-form-error", "Re-test", "B12: duplicate email (409) and short password (400) do not consume the OTP; the same code then registers", e1.status === 409 && e2.status === 400 && ok.status === 201, `dup email -> ${e1.status}; short pw -> ${e2.status}; same code afterwards -> ${ok.status}`);
  // wrong guesses with a bad form must still count / not be a free oracle
  await clearRL(); await waClear();
  const p2 = "9555500778"; await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: p2 } });
  const real = await lastOtpTo(p2); const sts = [];
  for (let i = 0; i < 7; i++) sts.push((await api("POST", "/api/auth/register", { ip: freshIp(), body: { role: "customer", name: "N", phone: p2, email: "cust1@qa.test", password: "Passw0rd!", otp: String(100000 + i) === real ? "999999" : String(100000 + i) } })).status);
  const fresh = await api("POST", "/api/auth/register", { ip: freshIp(), body: { role: "customer", name: "N", phone: p2, email: "freshmail@qa.test", password: "Passw0rd!", otp: "000000" === real ? "111111" : "000000" } });
  check("R7.wrong-otp-still-400", "Re-test", "Wrong OTP with a valid new form is still a counted 400 (OTP guessing not free)", fresh.status === 400 || fresh.status === 429, `-> ${fresh.status} ${fresh.json?.error}`);
  check("R7.note-enumeration", "Observation", "Register now answers 409 for an existing email/phone BEFORE the OTP is checked: email/phone existence can be probed without an OTP (15/hour/IP limit)", sts.every((s) => s === 409), `7 wrong-OTP requests with an existing email -> ${sts.join(",")}`);
  const ln = await login("var@qa.test", "Passw0rd!");
  const lp = await login("9777700003", "Passw0rd!");
  check("R7.note-phone-login", "Observation", "Customer registered with phone typed as '+91 97777 00003' is stored as typed; login by plain 10-digit '9777700003' ->", true, `login by email ${ln.status}; login by 9777700003 -> ${lp.status}`);
}

// ===== B17: no raw 500 messages from the three employee routes =====
{
  const base = `/api/employee/service-requests/${S(ids.rmaA)}`;
  const probes = [
    ["PUT", base, { contactId: "zzz", servicedProducts: [] }], ["PUT", base, { contactId: S(ids.contactA), servicedProducts: [{ productId: "x", items: [] }] }], ["PUT", base, "[]"],
    ["PUT", `${base}/batch-status-update`, { updates: [{ serialNumber: "NOPE", newStatus: "weird", details: {} }] }], ["PUT", `${base}/batch-status-update`, { updates: [{ serialNumber: "SN-A1", newStatus: "in_house_repair", details: { a: { $x: 1 } } }], otp: 5 }],
    ["PUT", `${base}/items/SN-A1/status`, { status: "bogus_status", details: {} }], ["PUT", `${base}/items/SN-A1/status`, { status: "in_house_repair", details: {}, challanId: "nothex" }], ["PUT", `${base}/items/SN-A1/status`, { status: "in_house_repair", details: {}, replacementDetails: { newSerial: 5 } }],
    ["PUT", `/api/employee/service-requests/notanid/items/SN-A1/status`, { status: "in_house_repair", details: {} }], ["PUT", `/api/employee/service-requests/notanid`, { contactId: S(ids.contactA), servicedProducts: [] }],
  ];
  const out = [];
  for (const [m, p, b] of probes) {
    const r = typeof b === "string" ? await api(m, p, { token: tok.empA, raw: b, headers: { "content-type": "application/json" } }) : await api(m, p, { token: tok.empA, body: b });
    const leaky = /E11000|MongoServerError|BSON|at .*\(.*:\d+|ObjectId|Cast to|\$set|mongodb/i.test(r.text);
    if (r.status >= 500 || leaky) out.push(`${m} ${p.replace(base, "{id}").slice(0, 60)} -> ${r.status} ${r.text.slice(0, 100)}`);
  }
  check("R8.no-raw-errors", "Re-test", "B17: 10 malformed probes on the three employee routes give 4xx with no driver/internal text (no 5xx, no leak)", out.length === 0, out.length ? out.join(" | ") : "all 4xx, clean messages");
}
fs.writeFileSync(new URL("./results-f.json", import.meta.url), JSON.stringify(results, null, 1));
await client.close();
