import { api, check, connect, seed, login, PASSWORD, freshIp, lastOtpTo, waClear, sleep, results, containsValue, hasKey } from "./lib.mjs";
import fs from "node:fs";

const { client, db } = await connect();
const ids = await seed(db);
await waClear();
const clearRL = () => db.collection("rateLimits").deleteMany({});

// ---------- A1: anonymous firmAdmin / service-center registration ----------
const firmBody = (role, n) => ({
  role, adminName: "Mallory", adminEmail: `mal${n}@evil.test`, adminPhone: `98000000${n}0`, password: "Passw0rd!",
  firmName: `Evil ${n}`, firmEmail: `evilfirm${n}@evil.test`, firmPhone: "1111111111",
  subscriptionValidity: "1200", initialPayment: { amount: 999999 },
});
for (const [i, role] of [[1, "firmAdmin"], [2, "service-center"]]) {
  const r = await api("POST", "/api/auth/register", { body: firmBody(role, i) });
  const user = await db.collection("users").findOne({ email: `mal${i}@evil.test` });
  const firm = user ? await db.collection("firms").findOne({ _id: user.firmId }) : null;
  const tx = await db.collection("transactions").countDocuments({});
  const l = await login(`mal${i}@evil.test`, "Passw0rd!");
  check(`A1.${role}`, "Attack", `Anonymous ${role} registration is not active, no ledger write, no long subscription`,
    r.status < 300 && user?.status === "pending" && firm?.subscriptionStatus === "pending" && !firm?.subscriptionExpiryDate && tx === 0 && l.status === 403,
    `POST /api/auth/register role=${role} -> ${r.status}; user.status=${user?.status}; firm.subscriptionStatus=${firm?.subscriptionStatus}; expiry=${firm?.subscriptionExpiryDate ?? "none"}; transactions=${tx}; login -> ${l.status} ${l.json?.error}`);
}
// customer-role with bogus extra fields / bad role
{
  const r = await api("POST", "/api/auth/register", { body: { ...firmBody("masterAdmin", 3) } });
  check("A1.badrole", "Attack", "Registering as masterAdmin is rejected", r.status === 400, `role=masterAdmin -> ${r.status} ${r.json?.error}`);
  const r2 = await api("POST", "/api/auth/register", { body: { role: { $ne: 1 }, password: "x" } });
  check("A1.roleobj", "Attack", "Non-string role -> 400", r2.status === 400, `role={$ne:1} -> ${r2.status}`);
}

// ---------- login injections ----------
await clearRL();
{
  const r = await api("POST", "/api/auth/login", { body: { identifier: { $ne: null }, password: PASSWORD } });
  check("A2.ne", "Attack", "login identifier {$ne:null} rejected", r.status === 400 && !r.json?.choices, `-> ${r.status} ${r.text.slice(0, 120)}`);
  const r2 = await api("POST", "/api/auth/login", { body: { identifier: ["9000000200"], password: PASSWORD } });
  check("A2.array", "Attack", "login identifier array rejected", r2.status === 400, `-> ${r2.status} ${r2.text.slice(0, 120)}`);
  const r3 = await api("POST", "/api/auth/login", { body: { identifier: "9000000200", password: { $ne: null } } });
  check("A2.pwobj", "Attack", "login password {$ne:null} rejected", r3.status === 400, `-> ${r3.status}`);
  const r4 = await api("POST", "/api/auth/login", { body: { identifier: "9000000200", password: PASSWORD, selectedUserId: { $ne: null } } });
  check("A2.selobj", "Attack", "login selectedUserId object rejected", r4.status === 400, `-> ${r4.status}`);
  const r5 = await api("POST", "/api/auth/login", { raw: "not json", headers: { "content-type": "application/json" } });
  check("A2.badjson", "Attack", "malformed JSON -> 400 not 500", r5.status === 400, `-> ${r5.status}`);
  const r6 = await api("POST", "/api/auth/login", { raw: "[]", headers: { "content-type": "application/json" } });
  check("A2.arraybody", "Attack", "array body -> 400", r6.status === 400, `-> ${r6.status}`);
}

// ---------- legit staff password login, select_user ----------
await clearRL();
{
  const r = await login("adminA@qa.test");
  const cookies = r.headers.getSetCookie();
  const tokenCookie = cookies.find((c) => c.startsWith("token="));
  check("L1.email", "Legit", "Staff login by email works, returns token, sets HttpOnly SameSite=Lax cookie",
    r.status === 200 && r.json?.token && /HttpOnly/i.test(tokenCookie || "") && /SameSite=lax/i.test(tokenCookie || ""),
    `POST /api/auth/login email -> ${r.status}; Set-Cookie: ${tokenCookie?.replace(/token=[^;]+/, "token=<jwt>")}`);
  const r2 = await login("9000000012");
  check("L1.phone", "Legit", "Staff login by phone works", r2.status === 200 && r2.json?.user?.role === "employee", `-> ${r2.status} role=${r2.json?.user?.role}`);
  const r3 = await login("9000000200");
  check("L1.select", "Legit", "Shared phone returns select_user", r3.status === 200 && r3.json?.action === "select_user" && r3.json.choices.length === 2, `-> ${r3.status} ${JSON.stringify(r3.json?.choices?.map((c) => c.firmName))}`);
  const sel = r3.json?.choices?.[0]?.id;
  const r4 = await login("9000000200", PASSWORD, { selectedUserId: sel });
  check("L1.select2", "Legit", "Login with selectedUserId completes", r4.status === 200 && r4.json?.token, `-> ${r4.status}`);
  const r5 = await login("adminA@qa.test", "wrong-password");
  check("L1.wrong", "Legit", "Wrong password -> 401", r5.status === 401, `-> ${r5.status}`);
  const r6 = await login("9000000012", PASSWORD, { selectedUserId: String(ids.adminB) });
  check("A2.selmismatch", "Attack", "selectedUserId of a different account than the identifier is refused", r6.status === 401, `-> ${r6.status}`);
  // Logout
  const lo = await api("POST", "/api/auth/logout");
  const c = lo.headers.getSetCookie().find((x) => x.startsWith("token="));
  check("L1.logout", "Legit", "Logout expires token cookie", lo.status === 200 && /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c || ""), `POST /api/auth/logout -> ${lo.status}; ${c}`);
}

// ---------- master-password fallback (residual) ----------
await clearRL();
{
  const r = await login("adminA@qa.test", PASSWORD.replace("123", "MASTER-not-used"));
  // Master and others share the same seeded password, so test fallback with a master-only password
  await db.collection("users").updateOne({ _id: ids.master }, { $set: { password: (await import("bcryptjs")).default.hashSync("MasterOnly#9", 10) } });
  const m = await login("adminA@qa.test", "MasterOnly#9");
  check("R1.masterfallback", "Residual", "Master password still logs in as ANY account (masterOverride) - review recommended removing; batch-1 only rate-limits it",
    m.status === 200 && m.json?.user?.masterOverride === true, `POST /api/auth/login adminA@qa.test + master password -> ${m.status} masterOverride=${m.json?.user?.masterOverride} impersonatedBy=${m.json?.user?.impersonatedBy?.id ? "set" : "none"}`);
  await db.collection("users").updateOne({ _id: ids.master }, { $set: { password: (await import("bcryptjs")).default.hashSync(PASSWORD, 10) } });
}

// ---------- login brute force ----------
await clearRL();
{
  const ip = freshIp();
  const codes = [];
  for (let i = 0; i < 14; i++) {
    const r = await api("POST", "/api/auth/login", { ip, body: { identifier: "empB@qa.test", password: "bad" + i } });
    codes.push(r.status);
  }
  const first429 = codes.indexOf(429);
  const last = await api("POST", "/api/auth/login", { ip, body: { identifier: "empB@qa.test", password: "bad" } });
  check("A3.login", "Attack", "Repeated wrong logins on one identifier hit 429 with Retry-After", first429 > 0 && first429 <= 11 && last.headers.get("retry-after"), `statuses=${codes.join(",")}; 429 at attempt ${first429 + 1}; Retry-After=${last.headers.get("retry-after")}`);
  // correct password while locked still blocked
  const ok = await api("POST", "/api/auth/login", { ip: freshIp(), body: { identifier: "empB@qa.test", password: PASSWORD } });
  check("A3.lockout-victim", "Residual", "Per-identifier lock also blocks the real owner for the window (account-lockout DoS tradeoff)", ok.status === 429, `correct password from new IP while locked -> ${ok.status}`);
  // per-IP limit across many identifiers
  await clearRL();
  const ip2 = freshIp(); const c2 = [];
  for (let i = 0; i < 65; i++) c2.push((await api("POST", "/api/auth/login", { ip: ip2, body: { identifier: `nobody${i}@x.test`, password: "x" } })).status);
  check("A3.login-ip", "Attack", "Per-IP login limit (60/15min) triggers 429 across many identifiers", c2.slice(0, 60).every((s) => s === 401) && c2.slice(60).every((s) => s === 429), `first60=${[...new Set(c2.slice(0, 60))]} after=${[...new Set(c2.slice(60))]}`);
  // spoofed X-Forwarded-For first entry must not evade (last entry used)
  await clearRL();
  const sp = [];
  for (let i = 0; i < 65; i++) sp.push((await api("POST", "/api/auth/login", { ip: undefined, headers: { "x-real-ip": "", "x-forwarded-for": `1.2.3.${i}, 203.0.113.9` }, body: { identifier: `nobodyb${i}@x.test`, password: "x" } })).status);
  check("A3.xff", "Attack", "Rotating the first X-Forwarded-For entry does not evade the per-IP limit", sp.includes(429), `statuses tail=${sp.slice(58).join(",")}`);
}

// ---------- registration OTP + customer registration ----------
await clearRL(); await waClear();
{
  const phone = "9333300001";
  const ip = freshIp();
  const s = await api("POST", "/api/auth/send-otp", { ip, body: { phone } });
  const otp = await lastOtpTo(phone);
  check("L2.sendotp", "Legit", "Registration OTP sent (mock WhatsApp received a 6-digit code)", s.status === 200 && !!otp && !hasKey(s.json, "otp"), `POST /api/auth/send-otp -> ${s.status}; code delivered to mock=${otp ? "yes" : "no"}; body=${s.text}`);
  const bad = await api("POST", "/api/auth/register", { ip, body: { role: "customer", name: "New Cust", email: "newcust@qa.test", phone, password: "Passw0rd!", otp: otp === "123456" ? "654321" : "123456" } });
  check("A4.wrongotp", "Attack", "Wrong registration OTP -> 400 (not 401) and no account", bad.status === 400 && !(await db.collection("users").findOne({ phone })), `-> ${bad.status} ${bad.json?.error}`);
  const good = await api("POST", "/api/auth/register", { ip, body: { role: "customer", name: "New Cust", email: "newcust@qa.test", phone, password: "Passw0rd!", otp } });
  check("L2.register", "Legit", "Customer registration with correct OTP -> 201, active customer", good.status === 201 && (await db.collection("users").findOne({ phone }))?.status === "active", `-> ${good.status} ${good.text}`);
  const reuse = await api("POST", "/api/auth/register", { ip, body: { role: "customer", name: "N2", email: "newcust2@qa.test", phone, password: "Passw0rd!", otp } });
  check("A4.reuse", "Attack", "Registration OTP cannot be reused", reuse.status >= 400 && reuse.status < 500, `-> ${reuse.status} ${reuse.json?.error}`);
  const l = await login("newcust@qa.test", "Passw0rd!");
  check("L2.login", "Legit", "New customer can sign in", l.status === 200 && l.json?.user?.role === "customer", `-> ${l.status}`);

  // OTP brute force: 5 guesses then locked
  const phone2 = "9333300002";
  await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: phone2 } });
  const real = await lastOtpTo(phone2);
  const sts = [];
  for (let i = 0; i < 7; i++) sts.push((await api("POST", "/api/auth/register", { ip: freshIp(), body: { role: "customer", name: "x", email: `bf${i}@qa.test`, phone: phone2, password: "Passw0rd!", otp: String(111110 + i) === real ? "000000" : String(111110 + i) } })).status);
  const afterReal = await api("POST", "/api/auth/register", { ip: freshIp(), body: { role: "customer", name: "x", email: `bfreal@qa.test`, phone: phone2, password: "Passw0rd!", otp: real } });
  check("A4.bruteforce", "Attack", "Registration OTP: 5 wrong guesses burn the code (even the right code then fails)", sts[4] === 429 && afterReal.status >= 400, `wrong guesses=${sts.join(",")}; correct code afterwards -> ${afterReal.status} ${afterReal.json?.error}`);

  // send-otp rate limit per phone (3/hr) and 60s cooldown
  await clearRL();
  const p3 = "9333300003"; const ipx = freshIp();
  const a = await api("POST", "/api/auth/send-otp", { ip: ipx, body: { phone: p3 } });
  const b = await api("POST", "/api/auth/send-otp", { ip: ipx, body: { phone: p3 } });
  check("A5.cooldown", "Attack", "Registration OTP resend within 60s -> 429", a.status === 200 && b.status === 429, `first ${a.status}, immediate resend ${b.status} ${b.json?.error}`);
  await clearRL();
  const sts2 = [];
  for (let i = 0; i < 14; i++) sts2.push((await api("POST", "/api/auth/send-otp", { ip: freshIp(), body: { phone: "93333" + String(10000 + i) } })).status);
  const sameIp = []; const ip4 = freshIp();
  for (let i = 0; i < 14; i++) sameIp.push((await api("POST", "/api/auth/send-otp", { ip: ip4, body: { phone: "93334" + String(10000 + i) } })).status);
  check("A5.ip", "Attack", "send-otp from one IP: 429 after 10/hour (distinct phones)", sameIp.slice(0, 10).every((s) => s === 200) && sameIp.slice(10).every((s) => s === 429), `statuses=${sameIp.join(",")}`);
  const inv = await api("POST", "/api/auth/send-otp", { body: { phone: { $gt: "" } } });
  const inv2 = await api("POST", "/api/auth/send-otp", { body: { phone: "abc" } });
  check("A5.validation", "Attack", "send-otp rejects object / non-phone input", inv.status === 400 && inv2.status === 400, `object -> ${inv.status}; "abc" -> ${inv2.status}`);
}

// ---------- login-OTP ----------
await clearRL(); await waClear();
{
  const ip = freshIp();
  const s = await api("POST", "/api/auth/login-otp/send", { ip, body: { identifier: "empA@qa.test" } });
  const otp = await lastOtpTo("9000000012");
  check("L3.send", "Legit", "login-otp/send returns opaque token + masked phone only", s.status === 200 && s.json?.action === "otp_sent" && s.json.maskedPhone && !s.json.phone && !/^[a-f0-9]{24}$/i.test(s.json.userId) && !!otp, `-> ${s.status} ${s.text}`);
  const wrong = await api("POST", "/api/auth/login-otp/verify", { ip, body: { selectedUserId: s.json.userId, otp: otp === "000000" ? "111111" : "000000" } });
  check("A6.wrongotp", "Attack", "Wrong login OTP -> 400 (not 401)", wrong.status === 400, `-> ${wrong.status} ${wrong.json?.error}`);
  const good = await api("POST", "/api/auth/login-otp/verify", { ip, body: { selectedUserId: s.json.userId, otp } });
  check("L3.verify", "Legit", "login-otp/verify with correct OTP logs in + sets cookie", good.status === 200 && good.json?.token && good.headers.getSetCookie().some((c) => c.startsWith("token=")), `-> ${good.status}`);
  // raw DB id as selectedUserId must be refused
  const raw = await api("POST", "/api/auth/login-otp/verify", { ip, body: { selectedUserId: String(ids.adminA), otp: "123456" } });
  check("A6.rawid", "Attack", "login-otp/verify refuses a raw database id", raw.status === 400, `-> ${raw.status}`);
  const obj = await api("POST", "/api/auth/login-otp/verify", { ip, body: { selectedUserId: { $ne: null }, otp: { $ne: null } } });
  check("A6.obj", "Attack", "login-otp/verify refuses operator objects", obj.status === 400, `-> ${obj.status}`);
  // brute force
  await sleep(100);
  await db.collection("loginOtps").deleteMany({}); await clearRL(); await waClear();
  const s2 = await api("POST", "/api/auth/login-otp/send", { body: { identifier: "empB@qa.test" } });
  const real = await lastOtpTo("9000000022");
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await api("POST", "/api/auth/login-otp/verify", { body: { selectedUserId: s2.json.userId, otp: "11111" + i === real ? "222222" : "11111" + i } })).status);
  const after = await api("POST", "/api/auth/login-otp/verify", { body: { selectedUserId: s2.json.userId, otp: real } });
  check("A6.bruteforce", "Attack", "login-OTP verify: 5 wrong guesses burn the code", codes[4] === 429 && after.status >= 400, `guesses=${codes.join(",")}; right code afterwards -> ${after.status}`);
  // send limits
  await clearRL();
  const ip2 = freshIp(); const st = [];
  for (let i = 0; i < 8; i++) { st.push((await api("POST", "/api/auth/login-otp/send", { ip: ip2, body: { identifier: "empB@qa.test" } })).status); await db.collection("loginOtps").deleteMany({}); }
  check("A6.sendlimit", "Attack", "login-otp/send: per-identifier limit (6/hr) -> 429 (cooldown bypassed by deleting OTP row to isolate limit)", st.slice(0, 5).every((s) => s === 200) && st.includes(429), `statuses=${st.join(",")}`);
  // inactive / pending user
  await clearRL();
  const pend = await api("POST", "/api/auth/login-otp/send", { body: { identifier: "mal1@evil.test" } });
  check("A6.pending", "Attack", "Pending (unapproved) account cannot request login OTP", pend.status === 403, `-> ${pend.status} ${pend.json?.error}`);
}

// ---------- forgot password ----------
await clearRL(); await waClear();
{
  const ip = freshIp();
  const lk = await api("POST", "/api/auth/forgot-password/lookup", { ip, body: { identifier: "cust1@qa.test" } });
  const u = lk.json?.user;
  check("L4.lookup", "Legit", "Forgot-password lookup returns masked data only (no phone/role/raw id)", lk.status === 200 && u && !u.phone && !u.role && !/^[a-f0-9]{24}$/i.test(u.id) && /\*/.test(u.name) && /\*/.test(u.email), `-> ${lk.status} ${lk.text}`);
  const send = await api("POST", "/api/auth/forgot-password/send-otp", { ip, body: { identifier: "cust1@qa.test", selectedUserId: u.id } });
  const otp = await lastOtpTo("9000000100");
  check("L4.send", "Legit", "forgot-password/send-otp delivers OTP", send.status === 200 && !!otp, `-> ${send.status} ${send.text}`);
  // bound-to-other-account
  const lkB = await api("POST", "/api/auth/forgot-password/lookup", { ip, body: { identifier: "cust2@qa.test" } });
  const bound = await api("POST", "/api/auth/forgot-password/send-otp", { ip, body: { identifier: "cust1@qa.test", selectedUserId: lkB.json.user.id } });
  check("A7.bound", "Attack", "send-otp with identifier=victim A but selectedUserId=account B is refused", bound.status === 400, `-> ${bound.status} ${bound.json?.error}`);
  const rawid = await api("POST", "/api/auth/forgot-password/send-otp", { ip, body: { identifier: "cust1@qa.test", selectedUserId: String(ids.master) } });
  check("A7.rawid", "Attack", "send-otp with a raw database id (master admin) is refused", rawid.status === 400, `-> ${rawid.status} ${rawid.json?.error}`);
  const purp = await api("POST", "/api/auth/login-otp/send", { ip, body: { identifier: "cust1@qa.test", selectedUserId: u.id } });
  check("A7.purpose", "Attack", "A password-reset selection token cannot be replayed on login-otp/send", purp.status === 400, `-> ${purp.status}`);
  const lookupMiss = await api("POST", "/api/auth/forgot-password/lookup", { ip, body: { identifier: "nobody@qa.test" } });
  check("R2.enum", "Residual", "Account enumeration: unknown identifier returns 404 'No account found' vs 200 for known (review M3 recommended generic answer)", lookupMiss.status === 404, `unknown -> ${lookupMiss.status}; known -> ${lk.status}`);
  const bad = await api("POST", "/api/auth/forgot-password/reset", { ip, body: { selectedUserId: send.json.userId, otp: otp === "000000" ? "111111" : "000000", newPassword: "NewPass#456" } });
  check("A7.wrongotp", "Attack", "Wrong reset OTP -> 400, password unchanged", bad.status === 400 && (await login("cust1@qa.test")).status === 200, `-> ${bad.status} ${bad.json?.error}`);
  const short = await api("POST", "/api/auth/forgot-password/reset", { ip, body: { selectedUserId: send.json.userId, otp, newPassword: "abc" } });
  check("L4.short", "Legit", "Too-short new password -> 400 and OTP not burnt", short.status === 400, `-> ${short.status}`);
  const ok = await api("POST", "/api/auth/forgot-password/reset", { ip, body: { selectedUserId: send.json.userId, otp, newPassword: "NewPass#456" } });
  const l = await login("cust1@qa.test", "NewPass#456");
  check("L4.reset", "Legit", "Forgot-password end-to-end: reset succeeds and new password logs in", ok.status === 200 && l.status === 200, `reset -> ${ok.status}; login new pw -> ${l.status}`);
  const reuse = await api("POST", "/api/auth/forgot-password/reset", { ip, body: { selectedUserId: send.json.userId, otp, newPassword: "Another#789" } });
  check("A7.reuse", "Attack", "Reset OTP is single-use", reuse.status >= 400 && reuse.status < 500, `-> ${reuse.status}`);
  // brute-force
  await clearRL(); await waClear();
  const lk2 = await api("POST", "/api/auth/forgot-password/lookup", { body: { identifier: "cust2@qa.test" } });
  const sd = await api("POST", "/api/auth/forgot-password/send-otp", { body: { identifier: "cust2@qa.test", selectedUserId: lk2.json.user.id } });
  const real = await lastOtpTo("9000000101");
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await api("POST", "/api/auth/forgot-password/reset", { body: { selectedUserId: sd.json.userId, otp: "33333" + i === real ? "444444" : "33333" + i, newPassword: "NewPass#456" } })).status);
  const aft = await api("POST", "/api/auth/forgot-password/reset", { body: { selectedUserId: sd.json.userId, otp: real, newPassword: "NewPass#456" } });
  check("A7.bruteforce", "Attack", "Forgot-password reset: 5 wrong guesses burn the code", codes[4] === 429 && aft.status >= 400, `guesses=${codes.join(",")}; right code afterwards -> ${aft.status}`);
  // lookup rate limit
  await clearRL();
  const ipL = freshIp(); const ls = [];
  for (let i = 0; i < 35; i++) ls.push((await api("POST", "/api/auth/forgot-password/lookup", { ip: ipL, body: { identifier: `x${i}@qa.test` } })).status);
  check("A7.lookuplimit", "Attack", "forgot-password/lookup is rate limited (enumeration)", ls.includes(429), `statuses=${ls.join(",")}`);
}
await clearRL();
fs.writeFileSync(new URL("./results-a.json", import.meta.url), JSON.stringify(results, null, 1));
await client.close();
