// Local stand-ins so the app never talks to real WhatsApp or MinIO.
// Graph mock on :4010 records every outgoing WhatsApp message (GET /__log, DELETE /__log).
// MinIO mock on :4011 accepts any bucket/object PUT.
import http from "node:http";
const log = [];
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/__log") {
      if (req.method === "DELETE") log.length = 0;
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify(log));
    }
    let parsed = null; try { parsed = JSON.parse(body); } catch {}
    log.push({ url: req.url, body: parsed });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ messages: [{ id: "wamid.mock" + log.length }] }));
  });
}).listen(4010, "127.0.0.1");
const uploads = [];
http.createServer((req, res) => {
  req.on("data", () => {});
  req.on("end", () => {
    if (req.url === "/__uploads") { res.setHeader("content-type","application/json"); return res.end(JSON.stringify(uploads)); }
    if (req.method === "GET" && req.url.includes("location")) {
      res.setHeader("content-type", "application/xml");
      return res.end('<?xml version="1.0"?><LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/">us-east-1</LocationConstraint>');
    }
    if (req.method === "PUT") { uploads.push(req.url); res.setHeader("ETag", '"abc"'); res.statusCode = 200; return res.end(); }
    res.statusCode = 200; res.end();
  });
}).listen(4011, "127.0.0.1");
console.log("mocks up");
