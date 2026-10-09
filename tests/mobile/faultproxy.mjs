// Fault-injecting proxy for the mobile QA run. App -> :3200 -> real local server :3100.
// Control API on :3201 (the app/test itself can call it):
//   /mode?m=ok|refuse|html502|json500|land_then_hang|hang     /log  /clearlog   /otp?phone=...   /jobs  /clearratelimits
// ONLY for the throwaway local stack. Never point at anything else.
import http from "node:http";
import fs from "node:fs";
import { connect } from "../security/lib.mjs";
const UP = { host: "127.0.0.1", port: 3100 };
let mode = "ok";
let hangAfter = null; // when set, forwards that many more requests then hangs the rest (kill-mid-sync test)
let log = [];
http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    const entry = { t: Date.now(), mode, method: req.method, path: req.url, idem: req.headers["idempotency-key"] || null, body: body.toString().slice(0, 200) };
    log.push(entry);
    if (hangAfter !== null) { if (hangAfter <= 0) return; hangAfter--; }
    if (mode === "refuse") return req.socket.destroy();
    if (mode === "html502") { res.writeHead(502, { "content-type": "text/html" }); return res.end("<html><body>502 Bad Gateway</body></html>"); }
    if (mode === "json500") { res.writeHead(500, { "content-type": "application/json" }); return res.end('{"error":"boom"}'); }
    if (mode === "hang") return; // never answers, request never reaches the server
    const up = http.request({ ...UP, method: req.method, path: req.url, headers: { ...req.headers, "x-real-ip": req.headers["x-real-ip"] || "10.88.0.1" } }, (ur) => {
      if (mode === "land_then_hang") { ur.resume(); entry.landed = ur.statusCode; return; }
      res.writeHead(ur.statusCode, ur.headers); ur.pipe(res);
    });
    up.on("error", () => req.socket.destroy());
    up.end(body);
  });
}).listen(3200, "0.0.0.0");
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
  if (u.pathname === "/mode") { mode = u.searchParams.get("m"); hangAfter = u.searchParams.has("after") ? Number(u.searchParams.get("after")) : null; return send({ mode }); }
  if (u.pathname === "/log") return send(log);
  if (u.pathname === "/clearlog") { log = []; return send({ ok: 1 }); }
  if (u.pathname === "/jobs") return send(JSON.parse(fs.readFileSync(new URL("./jobs.json", import.meta.url))));
  if (u.pathname === "/otp") {
    const w = await (await fetch("http://127.0.0.1:4010/__log")).json();
    const last10 = (u.searchParams.get("phone") || "").slice(-10);
    for (let i = w.length - 1; i >= 0; i--) {
      const b = w[i].body; if (!b || !String(b.to || "").endsWith(last10)) continue;
      const p = b.template?.components?.find((c) => c.type === "body")?.parameters?.[0]?.text;
      if (p && /^\d{6}$/.test(p)) return send({ otp: p });
    }
    return send({ otp: null });
  }
  if (u.pathname === "/deactivate" || u.pathname === "/activate") {
    const { client, db } = await connect();
    const r = await db.collection("users").updateOne({ email: u.searchParams.get("email") }, { $set: { status: u.pathname === "/deactivate" ? "inactive" : "active" } });
    await client.close(); return send({ matched: r.matchedCount });
  }
  if (u.pathname === "/clearratelimits") {
    const { client, db } = await connect(); const out = {};
    for (const c of await db.listCollections().toArray()) if (/rate|limit/i.test(c.name)) { out[c.name] = (await db.collection(c.name).deleteMany({})).deletedCount; }
    await client.close(); return send(out);
  }
  res.statusCode = 404; res.end();
}).listen(3201, "0.0.0.0");
console.log("faultproxy up: app->3200 control->3201");
