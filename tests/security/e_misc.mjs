import { api, check, connect, seed, login, PASSWORD, freshIp, results } from "./lib.mjs";
import fs from "node:fs";
const { client, db } = await connect();
const ids = await seed(db);
const tok = (await login("custNew@qa.test")).json.token;
const O = { $ne: null };
const probes = [
  ["forgot-password/lookup", { identifier: O }], ["forgot-password/lookup", { identifier: ["a"] }],
  ["forgot-password/send-otp", { identifier: O }], ["forgot-password/send-otp", { identifier: "cust1@qa.test", selectedUserId: O }],
  ["forgot-password/reset", { selectedUserId: O, otp: O, newPassword: O }], ["forgot-password/reset", { selectedUserId: "x", otp: ["1"], newPassword: "abcdef" }],
  ["login-otp/send", { identifier: O }], ["login-otp/send", { identifier: "cust1@qa.test", selectedUserId: O }],
  ["login-otp/verify", { selectedUserId: O, otp: O }], ["send-otp", { phone: O }], ["register", { role: "customer", phone: O, otp: O }],
  ["register", { role: "customer", phone: "9111100000", otp: O, name: "x", email: "x@x.test", password: "abcdefg" }],
];
const bad = [];
for (const [p, body] of probes) {
  const r = await api("POST", "/api/auth/" + p, { body });
  if (r.status !== 400) bad.push(`${p} ${JSON.stringify(body)} -> ${r.status}`);
}
check("E1.types", "Attack", "Every unauthenticated auth endpoint rejects operator objects / arrays with 400 (12 probes)", bad.length === 0, bad.length ? bad.join(" | ") : "all 400");
// delete-account
const codes = [];
for (let i = 0; i < 14; i++) codes.push((await api("POST", "/api/profile/delete-account", { token: tok, body: { password: "wrong" + i } })).status);
check("E2.delete-wrong", "Legit", "Delete-account with wrong password -> 400 (not 401)", codes[0] === 400, `statuses=${codes.join(",")}`);
check("E2.delete-ratelimit", "Legit", "Delete-account password guessing is rate limited (429 after 10)", codes.includes(429), `14 wrong guesses, any 429? ${codes.includes(429)}`);
// profile update: wrong-password attempts are limited
const pw = [];
for (let i = 0; i < 13; i++) pw.push((await api("PUT", "/api/profile/update", { token: tok, body: { password: "NewPass#1", currentPassword: "bad" + i } })).status);
check("E3.profile-pw-limit", "Attack", "Profile current-password guessing is rate limited (429 after 10)", pw.includes(429), `statuses=${pw.join(",")}`);
// security headers / cookie flag in dev
const lg = await login("custNew@qa.test");
// 5xx scan on unauth routes with garbage
const garbage = [];
for (const p of ["/api/public/service-requests/%00", "/api/public/service-requests/" + "A".repeat(500), "/api/service-center/find-by-serial", "/api/service-center/find-by-serial?serialNumber[]=a"]) {
  const r = await api("GET", p, { token: lg.json.token });
  garbage.push(`${p.slice(0, 50)} -> ${r.status}`);
}
check("E4.garbage", "Attack", "Garbage path/query inputs do not produce 5xx", garbage.every((g) => !/-> 5/.test(g)), garbage.join(" | "));
fs.writeFileSync(new URL("./results-e.json", import.meta.url), JSON.stringify(results, null, 1));
await client.close();
