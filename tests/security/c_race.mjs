import { api, check, connect, seed, login, PASSWORD, freshIp, lastOtpTo, waClear, results } from "./lib.mjs";
import fs from "node:fs";
import { ObjectId } from "mongodb";
const { client, db } = await connect();
const ids = await seed(db);
const clearRL = () => db.collection("rateLimits").deleteMany({});
const tok = {};
for (const k of ["empA", "engA", "adminA"]) tok[k] = (await login(`${k}@qa.test`)).json.token;
const S = (x) => String(x);
const tally = (arr) => arr.reduce((m, s) => ((m[s] = (m[s] || 0) + 1), m), {});

// 1 registration OTP: parallel wrong guesses
{
  await clearRL(); await waClear();
  const phone = "9555500001";
  await api("POST", "/api/auth/send-otp", { body: { phone } });
  const real = await lastOtpTo(phone);
  const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => api("POST", "/api/auth/register", { body: { role: "customer", name: "x", email: `p${i}@qa.test`, phone, password: "Passw0rd!", otp: String(100000 + i) === real ? "999999" : String(100000 + i) } })));
  const t = tally(rs.map((r) => r.status));
  const evaluated = rs.filter((r) => r.status === 400 && /Invalid OTP/.test(r.json?.error)).length;
  check("C1.reg-otp-race", "Race", "Registration OTP: 60 parallel wrong guesses -> at most 5 evaluated", evaluated <= 5, `status tally=${JSON.stringify(t)}; evaluated(400 Invalid OTP)=${evaluated}`);
  // double-spend of a correct code
  await clearRL(); await waClear();
  const phone2 = "9555500002";
  await api("POST", "/api/auth/send-otp", { body: { phone: phone2 } });
  const code = await lastOtpTo(phone2);
  const two = await Promise.all([0, 1, 2, 3].map((i) => api("POST", "/api/auth/register", { body: { role: "customer", name: "x", email: `dbl${i}@qa.test`, phone: phone2, password: "Passw0rd!", otp: code } })));
  const n = await db.collection("users").countDocuments({ phone: phone2 });
  check("C1.reg-otp-once", "Race", "A correct registration OTP submitted 4x in parallel creates one account", n === 1, `statuses=${JSON.stringify(tally(two.map((r) => r.status)))}; users with phone=${n}`);
}
// 2 forgot password reset race
{
  await clearRL(); await waClear();
  const lk = await api("POST", "/api/auth/forgot-password/lookup", { body: { identifier: "cust2@qa.test" } });
  const sd = await api("POST", "/api/auth/forgot-password/send-otp", { body: { identifier: "cust2@qa.test", selectedUserId: lk.json.user.id } });
  const real = await lastOtpTo("9000000101");
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => api("POST", "/api/auth/forgot-password/reset", { body: { selectedUserId: sd.json.userId, otp: String(200000 + i) === real ? "999999" : String(200000 + i), newPassword: "NewPass#456" } })));
  const evaluated = rs.filter((r) => r.status === 400 && /Invalid OTP/.test(r.json?.error)).length;
  check("C2.reset-race", "Race", "Forgot-password reset: 40 parallel wrong guesses -> at most 5 evaluated", evaluated <= 5, `tally=${JSON.stringify(tally(rs.map((r) => r.status)))}; evaluated=${evaluated}`);
}
// 3 login throttle under parallel load
{
  await clearRL();
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => api("POST", "/api/auth/login", { body: { identifier: "empB@qa.test", password: "bad" + i } })));
  const notLimited = rs.filter((r) => r.status !== 429).length;
  check("C3.login-race", "Race", "Login: 40 parallel guesses at one account -> at most 10 evaluated (per-identifier cap)", notLimited <= 10, `tally=${JSON.stringify(tally(rs.map((r) => r.status)))}`);
}
// 4 RMA OTP race (staff guessing the customer's code)
{
  await clearRL(); await waClear();
  const s = await api("POST", `/api/employee/service-requests/${S(ids.rmaA)}/send-otp`, { token: tok.empA, body: { serialNumbers: ["SN-A1"] } });
  const real = await lastOtpTo("9000000100");
  const url = `/api/employee/service-requests/${S(ids.rmaA)}/items/SN-A1/status`;
  const rs = await Promise.all(Array.from({ length: 80 }, (_, i) => api("PUT", url, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" }, otp: String(300000 + i) === real ? "999999" : String(300000 + i) } })));
  const evaluated = rs.filter((r) => r.status === 400 && /Invalid OTP/.test(r.json?.error)).length;
  check("C4.rma-otp-race", "Race", "RMA closure OTP: 80 parallel wrong guesses -> at most 5 evaluated", evaluated <= 5, `send=${s.status}; tally=${JSON.stringify(tally(rs.map((r) => r.status)))}; guesses actually compared=${evaluated}`);
}
// 5 on-site OTP race
{
  await clearRL(); await waClear();
  const c = await api("POST", "/api/on-site/requests", { token: tok.adminA, body: { customerDetails: { name: "OS", phone: "9000000100", address: "a" }, productDetails: { name: "AC", problemDescription: "x" } } });
  await api("POST", `/api/on-site/requests/${c.json.id}/assign`, { token: tok.adminA, body: { engineerId: S(ids.engA) } });
  await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(c.json.id) }, { $set: { status: "work_in_progress" } });
  await api("POST", `/api/on-site/requests/${c.json.id}/otp`, { token: tok.engA });
  const real = await lastOtpTo("9000000100");
  const body = (otp) => ({ otp, resolutionSummary: "d", damagedItems: [{ name: "Fan" }], serviceCharge: 0, payment: { mode: "cash", amountCollected: 0 } });
  const rs = await Promise.all(Array.from({ length: 80 }, (_, i) => api("POST", `/api/on-site/requests/${c.json.id}/close`, { token: tok.engA, body: body(String(400000 + i) === real ? "999999" : String(400000 + i)) })));
  const t = tally(rs.map((r) => r.status));
  const msgs = tally(rs.map((r) => r.json?.error));
  const evaluated = rs.filter((r) => /Invalid OTP/i.test(r.json?.error || "")).length;
  const sequential = [];
  check("C5.os-otp-race", "Race", "On-site closure OTP: 80 parallel wrong guesses -> at most 5 evaluated", evaluated <= 5, `tally=${JSON.stringify(t)}; messages=${JSON.stringify(msgs)}; guesses actually compared=${evaluated}`);
}
fs.writeFileSync(new URL("./results-c.json", import.meta.url), JSON.stringify(results, null, 1));
await client.close();
