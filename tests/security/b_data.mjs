import { api, check, connect, seed, login, PASSWORD, freshIp, lastOtpTo, waClear, waLog, sleep, results, containsValue, hasKey } from "./lib.mjs";
import fs from "node:fs";
import { ObjectId } from "mongodb";

const { client, db } = await connect();
const ids = await seed(db);
await waClear();
const clearRL = () => db.collection("rateLimits").deleteMany({});
const tok = {};
for (const k of ["master", "adminA", "empA", "engA", "adminB", "empB", "sc1", "sc2", "cust1", "cust2"]) {
  const email = `${k}@qa.test`;
  const r = await login(email);
  tok[k] = r.json?.token;
  if (!tok[k]) console.log("LOGIN FAILED", k, r.status, r.text);
}
const S = (id) => String(id);

// =========== B1 service-center scoping ===========
{
  const f = async (who, serial) => api("GET", `/api/service-center/find-by-serial?serialNumber=${encodeURIComponent(serial)}`, { token: tok[who] });
  let r = await f("sc1", "SN-B1");
  check("B1.find-other-firm", "Attack", "Service centre cannot find another firm's RMA by serial (item on a challan to a different centre)", r.status === 404, `sc1 GET find-by-serial?serialNumber=SN-B1 -> ${r.status}`);
  r = await f("sc1", "SN-A3");
  check("B1.find-unsent", "Attack", "Service centre cannot find an item of a firm that hasn't been sent to it", r.status === 404, `sc1 GET find-by-serial SN-A3 (same RMA, not on challan) -> ${r.status}`);
  r = await f("sc2", "SN-A1");
  check("B1.find-other-centre", "Attack", "A different service centre cannot find an item sent to sc1", r.status === 404, `sc2 GET find-by-serial SN-A1 -> ${r.status}`);
  r = await f("sc1", "SN-A1");
  const leak = ["pendingOtp", "payments", "contactId", "firmId", "createdByUserId", "statusUpdates", "billReferenceNo", "overallServiceCharge", "rmaSlipUrl", "serviceCharge"].filter((k) => hasKey(r.json, k));
  check("L5.find-own", "Legit", "Service centre finds its own challan item and gets a limited view (no pendingOtp/payments/contact/charges)", r.status === 200 && r.json?.item?.serialNumber === "SN-A1" && leak.length === 0, `sc1 GET find-by-serial SN-A1 -> ${r.status}; leaked keys=[${leak}]`);
  const SNB = await api("PUT", `/api/service-center/requests/${S(ids.rmaB)}/items/SN-B1/accept`, { token: tok.sc1 });
  check("B1.accept-other-firm", "Attack", "Service centre cannot accept another firm's item", SNB.status === 404 && !(await db.collection("serviceRequests").findOne({ _id: ids.rmaB, "servicedProducts.items.acceptedByServiceCenterId": ids.sc1 })), `sc1 PUT accept rmaB/SN-B1 -> ${SNB.status}`);
  const SNA3 = await api("PUT", `/api/service-center/requests/${S(ids.rmaA)}/items/SN-A3/accept`, { token: tok.sc1 });
  check("B1.accept-unsent", "Attack", "Service centre cannot accept an item not on a challan to it", SNA3.status === 404, `sc1 PUT accept rmaA/SN-A3 -> ${SNA3.status}`);
  const sc2acc = await api("PUT", `/api/service-center/requests/${S(ids.rmaA)}/items/SN-A1/accept`, { token: tok.sc2 });
  check("B1.accept-wrong-centre", "Attack", "sc2 cannot accept item sent to sc1", sc2acc.status === 404, `sc2 PUT accept rmaA/SN-A1 -> ${sc2acc.status}`);
  const st = await api("PUT", `/api/service-center/requests/${S(ids.rmaB)}/items/SN-B1/status`, { token: tok.sc1, body: { status: "closed", details: { note: "pwned" } } });
  const bAfter = await db.collection("serviceRequests").findOne({ _id: ids.rmaB });
  check("B1.status-other-firm", "Attack", "Service centre cannot push status updates into another firm's RMA", st.status === 404 && bAfter.serviceCenterStatusUpdates.length === 0, `sc1 PUT status rmaB/SN-B1 -> ${st.status}; serviceCenterStatusUpdates.length=${bAfter.serviceCenterStatusUpdates.length}`);
  const acc = await api("PUT", `/api/service-center/requests/${S(ids.rmaA)}/items/SN-A1/accept`, { token: tok.sc1 });
  check("L5.accept-own", "Legit", "Service centre accepts its own challan item", acc.status === 200, `sc1 PUT accept rmaA/SN-A1 -> ${acc.status} ${acc.text}`);
  const acc2 = await api("PUT", `/api/service-center/requests/${S(ids.rmaA)}/items/SN-A1/accept`, { token: tok.sc2 });
  check("B1.accept-taken", "Attack", "Item already accepted cannot be taken by another centre", acc2.status === 404 || acc2.status === 409, `sc2 accept again -> ${acc2.status}`);
  const st2 = await api("PUT", `/api/service-center/requests/${S(ids.rmaA)}/items/SN-A1/status`, { token: tok.sc1, body: { status: "in_house_repair", details: { note: "fixing", nested: { $set: 1 }, "$bad": "x" } } });
  const aAfter = await db.collection("serviceRequests").findOne({ _id: ids.rmaA });
  const last = aAfter.serviceCenterStatusUpdates.at(-1);
  check("L5.status-own", "Legit", "Service centre posts a status update on its own item; nested/operator keys dropped", st2.status === 200 && last?.details?.note === "fixing" && !("nested" in last.details) && !("$bad" in last.details), `sc1 PUT status rmaA/SN-A1 -> ${st2.status}; stored details=${JSON.stringify(last?.details)}`);
  const lst = await api("GET", "/api/service-center/requests", { token: tok.sc1 });
  const lst2 = await api("GET", "/api/service-center/requests", { token: tok.sc2 });
  check("L5.list", "Legit", "service-center/requests lists only own accepted items (limited view)", lst.status === 200 && lst.json.length === 1 && !hasKey(lst.json, "pendingOtp") && !hasKey(lst.json, "payments") && lst2.json.length === 0, `sc1 -> ${lst.status} n=${lst.json?.length}; sc2 n=${lst2.json?.length}`);
  const ch1 = await api("GET", "/api/service-center/challans", { token: tok.sc1 });
  const ch2 = await api("GET", "/api/service-center/challans", { token: tok.sc2 });
  check("L5.challans", "Legit", "service-center/challans shows own challan only", ch1.status === 200 && ch1.json.length === 1 && ch2.json.length === 0, `sc1 n=${ch1.json?.length}; sc2 n=${ch2.json?.length}`);
  const nonsc = await api("GET", "/api/service-center/find-by-serial?serialNumber=SN-A1", { token: tok.empA });
  check("B1.role", "Attack", "Non service-center roles are refused", nonsc.status === 403, `empA -> ${nonsc.status}`);
  const noauth = await api("GET", "/api/service-center/find-by-serial?serialNumber=SN-A1");
  check("B1.noauth", "Attack", "Anonymous is refused", noauth.status === 401, `-> ${noauth.status}`);
}

// =========== RMA closure OTP: leak + brute force + legit ===========
await clearRL(); await waClear();
let rmaOtp = null;
{
  const s = await api("POST", `/api/employee/service-requests/${S(ids.rmaA)}/send-otp`, { token: tok.empA, body: { serialNumbers: ["SN-A1"] } });
  rmaOtp = await lastOtpTo("9000000100");
  check("L6.send-otp", "Legit", "Employee sends RMA closure OTP to the customer (received by mock customer)", s.status === 200 && !!rmaOtp && !hasKey(s.json, "pendingOtp"), `POST send-otp -> ${s.status} ${s.text}`);
  const again = await api("POST", `/api/employee/service-requests/${S(ids.rmaA)}/send-otp`, { token: tok.empA, body: { serialNumbers: ["SN-A1"] } });
  check("A8.resend-cooldown", "Attack", "RMA OTP resend inside 30s cooldown -> 429", again.status === 429, `-> ${again.status}`);
}
// on-site ticket w/ OTP
let osId = null;
{
  const c = await api("POST", "/api/on-site/requests", { token: tok.adminA, body: { customerDetails: { name: "OS Cust", phone: "9000000100", address: "addr 1" }, productDetails: { name: "AC", problemDescription: "noisy" } } });
  osId = c.json?.id;
  const as = await api("POST", `/api/on-site/requests/${osId}/assign`, { token: tok.adminA, body: { engineerId: S(ids.engA) } });
  check("L7.create-assign", "Legit", "Create on-site ticket + assign engineer", c.status === 200 && as.status === 200, `create -> ${c.status}; assign -> ${as.status} ${as.text.slice(0, 100)}`);
  await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(osId) }, { $set: { status: "work_in_progress" } });
  await waClear();
  const o = await api("POST", `/api/on-site/requests/${osId}/otp`, { token: tok.engA });
  check("L7.os-otp", "Legit", "Engineer triggers on-site closure OTP", o.status === 200, `-> ${o.status} ${o.text}`);
}
const osOtp = await lastOtpTo("9000000100");
{
  // crawl every GET with every role
  const paths = [
    "/api/on-site/requests", "/api/on-site/requests/options", "/api/on-site/requests/duplicates?phone=9000000100", "/api/on-site/serial-history?serial=SN-A1",
    "/api/on-site/transfers", "/api/on-site/transfers/firm-stock", "/api/on-site/branches", "/api/on-site/branches/options", "/api/on-site/branch-stock/parts",
    `/api/on-site/requests/${osId}/doa/stock-options`, "/api/employee/service-requests", `/api/employee/service-requests/${S(ids.rmaA)}`, `/api/employee/service-requests/${S(ids.rmaB)}`,
    "/api/customer/service-requests", "/api/customer/pre-service-requests", "/api/firm-admin/contacts", "/api/firm-admin/service-contacts", "/api/firm-admin/transport-challans",
    "/api/firm-admin/transactions", "/api/firm-admin/deleted-logs", "/api/firm-admin/reports/daily", "/api/firm-admin/reports/collections", "/api/firm-admin/employees", "/api/firm-admin/engineers",
    "/api/firm-admin/products", "/api/firm-admin/companies", "/api/firm-admin/notifications", "/api/notifications", "/api/installation/requests", `/api/firm-admin/service-requests/replacement-lineage?serial=SN-A1`,
    `/api/firm-admin/service-requests/installation-lineage?serial=SN-A1`, "/api/service-center/requests", "/api/service-center/challans", `/api/firms/${S(ids.firmA)}`, "/api/stock", "/api/public/firms",
    "/api/master-admin/users", "/api/master-admin/customers", "/api/master-admin/firms", "/api/master-admin/admins", "/api/master-admin/service-centers", "/api/master-admin/transactions", "/api/master-admin/inquiries",
  ];
  const hits = [], seen = [];
  for (const who of ["adminA", "empA", "engA", "adminB", "empB", "sc1", "cust1", "cust2", "master"]) {
    for (const p of paths) {
      const r = await api("GET", p, { token: tok[who] });
      if (r.status >= 500) seen.push(`${who} ${p} -> ${r.status}`);
      for (const code of [rmaOtp, osOtp]) if (code && r.text.includes(code)) hits.push(`${who} GET ${p} contains code ${code === rmaOtp ? "(RMA otp)" : "(on-site otp)"}`);
      if (/"pendingOtp":\{[^}]*"code"/.test(r.text)) hits.push(`${who} GET ${p} contains pendingOtp.code key`);
    }
  }
  check("B2.pendingOtp-sweep", "Attack", `No staff/customer/SC GET response contains an OTP code (swept ${paths.length} GET endpoints x 9 roles)`, hits.length === 0 && !!rmaOtp && !!osOtp, `leaks=${JSON.stringify(hits)}; 5xx=${JSON.stringify(seen)}`);
  const list = await api("GET", "/api/on-site/requests", { token: tok.engA });
  const mine = list.json?.find?.((x) => x.id === osId || x._id === osId);
  check("B2.os-list", "Attack", "Engineer's on-site job list: pendingOtp keeps only expiry/metadata, code absent", list.status === 200 && mine?.pendingOtp && !("code" in mine.pendingOtp) && !!mine.pendingOtp.expiry, `GET /api/on-site/requests (engA) -> ${list.status}; pendingOtp keys=${Object.keys(mine?.pendingOtp ?? {})}`);
}
// on-site close: wrong otp -> 400, brute force -> burn, legit close
{
  const closeBody = (otp) => ({ otp, resolutionSummary: "done", damagedItems: [{ name: "Fan" }], serviceCharge: 0, payment: { mode: "cash", amountCollected: 0 } });
  const r = await api("POST", `/api/on-site/requests/${osId}/close`, { token: tok.engA, body: closeBody(osOtp === "000000" ? "111111" : "000000") });
  check("A9.os-wrongotp", "Attack", "On-site close with wrong OTP -> 4xx (not 401/500)", r.status === 400 || r.status === 429, `-> ${r.status} ${r.text.slice(0, 150)}`);
  const noOtp = await api("POST", `/api/on-site/requests/${osId}/close`, { token: tok.engA, body: closeBody(undefined) });
  check("A9.os-nootp", "Attack", "Engineer cannot close on-site without OTP", noOtp.status === 400, `-> ${noOtp.status}`);
  const other = await api("POST", `/api/on-site/requests/${osId}/close`, { token: tok.empB, body: closeBody(osOtp) });
  check("A9.os-crossfirm", "Attack", "Other firm's employee cannot close the ticket", other.status === 404, `empB -> ${other.status}`);
  const ok = await api("POST", `/api/on-site/requests/${osId}/close`, { token: tok.engA, body: closeBody(osOtp) });
  const dbReq = await db.collection("onSiteRequests").findOne({ _id: new ObjectId(osId) });
  check("L8.os-close", "Legit", "On-site close with the correct customer OTP works", ok.status === 200 && dbReq.status === "closed", `-> ${ok.status} ${ok.text.slice(0, 200)}; db status=${dbReq?.status}`);
}
// on-site status steps and routine rejections
{
  const mk = async (phone) => (await api("POST", "/api/on-site/requests", { token: tok.adminA, body: { customerDetails: { name: "S", phone, address: "a" }, productDetails: { name: "TV", problemDescription: "x" } } })).json.id;
  const id2 = await mk("9000000100");
  await api("POST", `/api/on-site/requests/${id2}/assign`, { token: tok.adminA, body: { engineerId: S(ids.engA) } });
  const post = (id, who, status) => api("POST", `/api/on-site/requests/${id}/status`, { token: tok[who], body: { status, holdReason: "customer away", notes: "n" } });
  let r = await post(id2, "engA", "work_in_progress");
  check("L9.step-invalid", "Legit", "Engineer: assigned -> work_in_progress (must check in) is a 400 not 500", r.status === 400, `-> ${r.status} ${r.json?.error}`);
  r = await post(id2, "engA", "nonsense");
  check("L9.step-bad", "Legit", "Unknown status -> 4xx", r.status >= 400 && r.status < 500, `-> ${r.status} ${r.json?.error}`);
  r = await post(id2, "engA", "closed");
  check("L9.step-close", "Legit", "Closing via status route -> 400", r.status === 400, `-> ${r.status} ${r.json?.error}`);
  r = await api("POST", `/api/on-site/requests/${osId}/status`, { token: tok.engA, body: { status: "on_hold" } });
  check("L9.step-closed-job", "Legit", "Status change on an already-closed job -> 400", r.status === 400, `-> ${r.status} ${r.json?.error}`);
  r = await post("6ac7f9267764a1c85a0adfff", "engA", "on_hold");
  check("L9.step-404", "Legit", "Status on non-existent job -> 404", r.status === 404, `-> ${r.status} ${r.json?.error}`);
  r = await post("not-an-id", "engA", "on_hold");
  check("L9.step-badid", "Legit", "Malformed id -> 400", r.status === 400, `-> ${r.status} ${r.json?.error}`);
  const id3 = await mk("9000000101");
  r = await post(id3, "engA", "on_hold");
  check("L9.step-notassigned", "Legit", "Engineer touching job not assigned to them -> 403", r.status === 403, `-> ${r.status} ${r.json?.error}`);
  r = await post(id2, "empB", "on_hold");
  check("A10.os-crossfirm", "Attack", "Other firm cannot change status -> 404", r.status === 404, `empB -> ${r.status}`);
  // routine rejections inside check-in (bad photos) must be 4xx
  const ci1 = await api("POST", `/api/on-site/requests/${id2}/check-in`, { token: tok.engA, body: { photos: [] } });
  const ci2 = await api("POST", `/api/on-site/requests/${id2}/check-in`, { token: tok.engA, body: { photos: [{ kind: "serial", url: "http://evil.example/x.jpg" }] } });
  check("L9.checkin-reject", "Legit", "check-in with no/invalid photos is a routine rejection and must be 4xx (mobile offline queue retries 5xx forever)", ci1.status >= 400 && ci1.status < 500 && ci2.status >= 400 && ci2.status < 500, `photos=[] -> ${ci1.status} ${ci1.json?.error}; foreign url -> ${ci2.status} ${ci2.json?.error}`);
  // legit: check-in then hold
  r = await api("POST", `/api/on-site/requests/${id2}/check-in`, { token: tok.engA, body: { photos: [{ kind: "serial", url: "https://storage.smarttcare.com/smart-care/onsite/x.jpg" }, { kind: "product", url: "https://storage.smarttcare.com/smart-care/onsite/y.jpg" }, { kind: "issue", url: "https://storage.smarttcare.com/smart-care/onsite/z.jpg" }] } });
  const r2 = r.status === 200 ? await post(id2, "engA", "on_hold") : null;
  check("L9.step-legit", "Legit", "check-in (200) then on_hold (200) works", r.status === 200 && r2?.status === 200, `check-in -> ${r.status} ${r.json?.error ?? ""}; on_hold -> ${r2?.status} ${r2?.json?.error ?? ""}`);
  const rs = await api("POST", `/api/on-site/requests/${id2}/resend-notification`, { token: tok.adminA, body: {} });
  check("L9.resend", "Legit", "resend-notification returns a 2xx/4xx (not 5xx)", rs.status < 500, `-> ${rs.status} ${rs.text.slice(0, 120)}`);
}

// =========== M1: employee info update cannot close items ===========
await clearRL(); await waClear();
{
  const rmaA = await db.collection("serviceRequests").findOne({ _id: ids.rmaA });
  const prod = rmaA.servicedProducts[0];
  const mkBody = (items) => ({
    contactId: S(ids.contactA), billReferenceNo: "B1", overallServiceCharge: 10,
    servicedProducts: [{ productId: S(ids.productA), productName: "ProdA", modelNo: "MA", companyId: S(ids.companyA), companyName: "CoA", quantity: items.length, items }],
  });
  const orig = prod.items.map((i) => ({ serialNumber: i.serialNumber, problemDescription: i.problemDescription, purchaseDate: null, inWarranty: true, serviceCharge: 123 }));
  // (a) inject status closed
  const injected = orig.map((i) => ({ ...i, status: "closed", closedAt: new Date().toISOString(), acceptedByServiceCenterId: S(ids.sc1) }));
  let r = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}`, { token: tok.empA, body: mkBody(injected) });
  let after = await db.collection("serviceRequests").findOne({ _id: ids.rmaA });
  const st = after.servicedProducts[0].items.map((i) => `${i.serialNumber}:${i.status}`).join(",");
  check("A11.inject", "Attack", "Employee info-update with status:'closed' on items does NOT close them", r.status === 200 && after.servicedProducts[0].items.find((i) => i.serialNumber === "SN-A3").status === "in_for_service", `PUT /api/employee/service-requests/{id} items status=closed -> ${r.status}; stored items: ${st}`);
  // (b) legit edit keeps data
  r = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}`, { token: tok.empA, body: mkBody(orig.map((i) => ({ ...i, problemDescription: "edited text" }))) });
  after = await db.collection("serviceRequests").findOne({ _id: ids.rmaA });
  check("L10.edit", "Legit", "Employee legit info edit works (problem text updated, statuses preserved)", r.status === 200 && after.servicedProducts[0].items[0].problemDescription === "edited text" && after.servicedProducts[0].items[1].status === "closed", `-> ${r.status} ${r.text}; items=${after.servicedProducts[0].items.map((i) => i.serialNumber + ":" + i.status)}`);
  // (c) swap trick: reorder items so an open item inherits the closed item's status by position
  const before = after.servicedProducts[0].items.map((i) => `${i.serialNumber}:${i.status}`);
  const swapped = [orig[1], orig[0], orig[2]]; // SN-A2 (closed), SN-A1 (open), SN-A3
  r = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}`, { token: tok.empA, body: mkBody(swapped) });
  after = await db.collection("serviceRequests").findOne({ _id: ids.rmaA });
  const now = after.servicedProducts[0].items.map((i) => `${i.serialNumber}:${i.status}`);
  const a1 = after.servicedProducts[0].items.find((i) => i.serialNumber === "SN-A1");
  check("A11.reorder", "Attack", "Reordering items in the info-edit body must not move 'closed' onto an open item (SN-A1 must stay open)", a1.status !== "closed" && !a1.closedAt, `before=${before.join(",")}; PUT items in order [A2,A1,A3] -> ${r.status}; after=${now.join(",")}; SN-A1.closedAt=${a1.closedAt ?? "none"}`);
  // (d) other firm's product
  r = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}`, { token: tok.empA, body: { ...mkBody(orig), servicedProducts: [{ ...mkBody(orig).servicedProducts[0], productId: S(ids.productB) }] } });
  check("A11.foreign-product", "Attack", "Info-update with another firm's productId -> 400", r.status === 400, `-> ${r.status} ${r.json?.error}`);
  r = await api("PUT", `/api/employee/service-requests/${S(ids.rmaB)}`, { token: tok.empA, body: mkBody(orig) });
  check("A11.crossfirm", "Attack", "Info-update on other firm's RMA -> 404", r.status === 404, `-> ${r.status}`);
}
await db.collection("serviceRequests").updateOne({ _id: ids.rmaA }, { $set: { "servicedProducts.0.items": (await db.collection("serviceRequests").findOne({ _id: ids.rmaA })).servicedProducts[0].items.map((i) => ({ ...i, status: i.serialNumber === "SN-A2" ? "closed" : "in_for_service", closedAt: i.serialNumber === "SN-A2" ? new Date() : undefined })) } });

// =========== RMA status flow: wrong OTP etc ===========
await clearRL(); await waClear();
{
  const url = `/api/employee/service-requests/${S(ids.rmaA)}/items/SN-A1/status`;
  const noOtp = await api("PUT", url, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" } } });
  check("A12.no-otp", "Attack", "Closing an RMA item without OTP -> 400", noOtp.status === 400, `-> ${noOtp.status} ${noOtp.json?.error}`);
  const noSend = await api("PUT", url, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" }, otp: "123456" } });
  check("A12.no-pending", "Attack", "Closing with an OTP when none was sent -> 400", noSend.status === 400, `-> ${noSend.status} ${noSend.json?.error}`);
  await api("POST", `/api/employee/service-requests/${S(ids.rmaA)}/send-otp`, { token: tok.empA, body: { serialNumbers: ["SN-A1"] } });
  const real = await lastOtpTo("9000000100");
  const wrong = await api("PUT", url, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" }, otp: real === "000000" ? "111111" : "000000" } });
  check("A12.wrong", "Attack", "Wrong RMA OTP -> 400 (not 401, not 500)", wrong.status === 400, `-> ${wrong.status} ${wrong.json?.error}`);
  const codes = [wrong.status];
  for (let i = 1; i < 6; i++) codes.push((await api("PUT", url, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" }, otp: String(555550 + i) === real ? "999999" : String(555550 + i) } })).status);
  const afterBurn = await api("PUT", url, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" }, otp: real } });
  check("A12.bruteforce", "Attack", "RMA OTP: code burned after 5 wrong guesses (429), correct code then rejected", codes.includes(429) && afterBurn.status === 400, `guesses=${codes.join(",")}; right code afterwards -> ${afterBurn.status} ${afterBurn.json?.error}`);
  // fresh OTP, wrong item set, then legit
  await db.collection("serviceRequests").updateOne({ _id: ids.rmaA, pendingOtp: { $ne: null } }, { $set: { "pendingOtp.generatedAt": new Date(Date.now() - 120000) } });
  await waClear();
  const s = await api("POST", `/api/employee/service-requests/${S(ids.rmaA)}/send-otp`, { token: tok.empA, body: { serialNumbers: ["SN-A1"] } });
  const good = await lastOtpTo("9000000100");
  const mismatch = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/items/SN-A3/status`, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" }, otp: good } });
  check("A12.otp-other-item", "Attack", "OTP issued for SN-A1 cannot close SN-A3", mismatch.status === 400, `-> ${mismatch.status} ${mismatch.json?.error}`);
  const ok = await api("PUT", url, { token: tok.empA, body: { status: "closed", details: { resolution: "fixed" }, otp: good } });
  const dbA = await db.collection("serviceRequests").findOne({ _id: ids.rmaA });
  check("L11.rma-close", "Legit", "RMA item status change to closed with the correct customer OTP works", s.status === 200 && ok.status === 200 && dbA.servicedProducts[0].items.find((i) => i.serialNumber === "SN-A1").status === "closed", `send-otp -> ${s.status}; PUT status closed -> ${ok.status} ${ok.text}`);
  const nonTerm = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/items/SN-A3/status`, { token: tok.empA, body: { status: "in_house_repair", details: { note: "x" } } });
  check("L11.nonterminal", "Legit", "Non-terminal status needs no OTP", nonTerm.status === 200, `-> ${nonTerm.status} ${nonTerm.text}`);
  const cross = await api("PUT", `/api/employee/service-requests/${S(ids.rmaB)}/items/SN-B1/status`, { token: tok.empA, body: { status: "in_house_repair", details: { note: "x" } } });
  check("A12.crossfirm", "Attack", "Other firm's RMA status change -> 404", cross.status === 404, `-> ${cross.status}`);
  const nf = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/items/NOPE/status`, { token: tok.empA, body: { status: "in_house_repair", details: { note: "x" } } });
  check("L11.nf", "Legit", "Unknown serial -> 404 (routine rejection, not 500)", nf.status === 404, `-> ${nf.status} ${nf.json?.error}`);
  // batch
  await db.collection("serviceRequests").updateOne({ _id: ids.rmaA, pendingOtp: { $ne: null } }, { $set: { "pendingOtp.generatedAt": new Date(Date.now() - 120000) } });
  await waClear();
  await api("POST", `/api/employee/service-requests/${S(ids.rmaA)}/send-otp`, { token: tok.empA, body: { serialNumbers: ["SN-A3"] } });
  const bo = await lastOtpTo("9000000100");
  const bw = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/batch-status-update`, { token: tok.empA, body: { updates: [{ serialNumber: "SN-A3", newStatus: "closed", details: { resolution: "fixed" } }], otp: bo === "000000" ? "111111" : "000000" } });
  const bk = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/batch-status-update`, { token: tok.empA, body: { updates: [{ serialNumber: "SN-A3", newStatus: "closed", details: { resolution: "fixed" } }], otp: bo } });
  check("L11.batch", "Legit", "Batch status update: wrong OTP 400, correct OTP 200", bw.status === 400 && bk.status === 200, `wrong -> ${bw.status}; right -> ${bk.status} ${bk.text}`);
}

// =========== M2: cross-firm challan write ===========
{
  await db.collection("serviceRequests").updateOne({ _id: ids.rmaA }, { $push: { "servicedProducts.0.items": { serialNumber: "SN-B1", problemDescription: "p", purchaseDate: null, inWarranty: true, serviceCharge: 0, status: "in_for_service" } } });
  const r = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/items/SN-B1/status`, { token: tok.empA, body: { status: "in_house_repair", details: { note: "x" }, challanId: S(ids.challanB), repairCost: 5 } });
  const cB = await db.collection("transportChallans").findOne({ _id: ids.challanB });
  check("A13.challan-cross", "Attack", "Firm A employee cannot mark firm B's challan item received", r.status === 200 && cB.items[0].received === false, `PUT status with challanId=<firm B challan> -> ${r.status}; challanB.items[0].received=${cB.items[0].received}`);
  await db.collection("serviceRequests").updateOne({ _id: ids.rmaA }, { $pull: { "servicedProducts.0.items": { serialNumber: "SN-B1" } } });
  const own = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/items/SN-A1/status`, { token: tok.empA, body: { status: "back_from_service", details: { note: "x" }, challanId: S(ids.challanA) } });
  const cA = await db.collection("transportChallans").findOne({ _id: ids.challanA });
  check("L12.challan-own", "Legit", "Own-firm challan item is still marked received", own.status === 200 && cA.items[0].received === true, `-> ${own.status} ${own.text}; received=${cA.items[0].received}`);
  const bad = await api("PUT", `/api/employee/service-requests/${S(ids.rmaA)}/items/SN-A3/status`, { token: tok.empA, body: { status: "in_house_repair", details: { note: "x" }, repairCost: -5 } });
  check("A13.negcost", "Attack", "Negative repairCost -> 400", bad.status === 400, `-> ${bad.status}`);
}

// =========== H1: public RMA tracking ===========
await clearRL();
{
  const r = await api("GET", "/api/public/service-requests/2026-QAAAA2");
  const text = r.text;
  const leaks = ["Customer A", "9000000100", "123", "dead", "payments", "contactId", "requesterInfo", "serviceCharge", "overallServiceCharge", "rmaSlipUrl", "problemDescription", "SN-A1", "address"].filter((s) => text.includes(s));
  check("H1.track", "Attack", "Public RMA tracking exposes no name/phone/charges/problem/payments/full serials", r.status === 200 && leaks.length === 0, `GET /api/public/service-requests/2026-QAAAA2 -> ${r.status}; leaked=[${leaks}]; body=${text.slice(0, 380)}`);
  const lower = await api("GET", "/api/public/service-requests/2026-qaaaa2");
  check("L13.track-lower", "Legit", "Tracking by valid code (case-insensitive) works", lower.status === 200 && lower.json?.rmaCode === "2026-QAAAA2" && lower.json?.firmInfo?.name, `lowercase -> ${lower.status}`);
  const nf = await api("GET", "/api/public/service-requests/2026-ZZZZZZ");
  check("L13.track-404", "Legit", "Unknown code -> 404", nf.status === 404, `-> ${nf.status}`);
  const inj = await api("GET", "/api/public/service-requests/" + encodeURIComponent("{\"$ne\":1}"));
  check("A14.track-inj", "Attack", "Odd code input does not 500", inj.status === 404 || inj.status === 400, `-> ${inj.status}`);
  const phone = await api("GET", "/api/public/service-requests?phone=9000000100");
  check("H1.phone-anon", "Attack", "Anonymous phone lookup -> 401", phone.status === 401 && !phone.text.includes("Customer A"), `GET /api/public/service-requests?phone=9000000100 -> ${phone.status} ${phone.text}`);
  const asOther = await api("GET", "/api/public/service-requests?phone=9000000100", { token: tok.cust2 });
  check("H1.phone-other", "Attack", "Signed-in customer cannot look up someone else's phone -> 403", asOther.status === 403, `cust2 -> ${asOther.status}`);
  const asStaff = await api("GET", "/api/public/service-requests?phone=9000000100", { token: tok.empA });
  check("H1.phone-staff", "Attack", "Staff token cannot use phone lookup -> 403", asStaff.status === 403, `empA -> ${asStaff.status}`);
  const own = await api("GET", "/api/public/service-requests?phone=9000000100", { token: tok.cust1 });
  const own0 = await api("GET", "/api/customer/service-requests", { token: tok.cust1 });
  check("L13.phone-own", "Legit", "Customer sees their own tickets via phone lookup and /customer/service-requests", own.status === 200 && own0.status === 200 && Array.isArray(own0.json) && own0.json.length >= 1, `own phone -> ${own.status}; /customer/service-requests -> ${own0.status} n=${own0.json?.length}`);
  const sts = []; const ip = freshIp();
  for (let i = 0; i < 65; i++) sts.push((await api("GET", "/api/public/service-requests/2026-AAAAA" + (i % 9 + 2), { ip })).status);
  check("A14.track-rate", "Attack", "Public tracking enumeration -> 429 after 60/15min per IP", sts.slice(60).every((s) => s === 429) && sts.slice(0, 60).every((s) => s === 404 || s === 200), `first60=${[...new Set(sts.slice(0, 60))]} after=${[...new Set(sts.slice(60))]}`);
}

// =========== H2: profile update ===========
await clearRL(); await waClear();
{
  const putP = (who, body) => api("PUT", "/api/profile/update", { token: tok[who], body });
  let r = await putP("cust1", { phone: "9000000101" });
  check("H2.phone-noop", "Attack", "Customer cannot change phone to a victim's number without OTP", r.status === 400 && r.json?.code === "PHONE_OTP_REQUIRED" && (await db.collection("users").findOne({ _id: ids.cust1 })).phone === "9000000100", `PUT phone=<victim> -> ${r.status} ${r.text}`);
  r = await putP("cust1", { phone: "9000000101", phoneOtp: "123456" });
  check("H2.phone-guess", "Attack", "Phone change with guessed OTP -> 400", r.status === 400 && (await db.collection("users").findOne({ _id: ids.cust1 })).phone === "9000000100", `-> ${r.status} ${r.json?.error}`);
  r = await putP("cust1", { phone: { $ne: "" }, phoneOtp: { $ne: "" } });
  check("H2.phone-obj", "Attack", "Operator objects in profile update -> 400", r.status === 400, `-> ${r.status}`);
  // OTP is sent to NEW number, must be used for that number only
  const send = await api("POST", "/api/profile/phone-otp", { token: tok.cust1, body: { phone: "9444400001" } });
  const code = await lastOtpTo("9444400001");
  check("L14.phone-otp", "Legit", "phone-otp sends code to the NEW number", send.status === 200 && !!code, `POST /api/profile/phone-otp -> ${send.status} ${send.text}`);
  r = await putP("cust1", { phone: "9000000101", phoneOtp: code });
  check("H2.phone-otp-rebind", "Attack", "OTP for new number A cannot authorise switching to victim number B", r.status === 400 && (await db.collection("users").findOne({ _id: ids.cust1 })).phone === "9000000100", `-> ${r.status} ${r.json?.error}`);
  // the failed attempt consumed one try only; code still valid for the right number?
  r = await putP("cust1", { phone: "9444400001", phoneOtp: code });
  check("L14.phone-change", "Legit", "Phone change with correct OTP works", r.status === 200 && (await db.collection("users").findOne({ _id: ids.cust1 })).phone === "9444400001", `-> ${r.status} ${r.text}`);
  r = await putP("cust1", { phone: "9444400001", phoneOtp: code });
  check("L14.phone-same", "Legit", "Re-sending the same (now current) phone is a no-op 200", r.status === 200, `-> ${r.status}`);
  // OTP from another user cannot be used
  await api("POST", "/api/profile/phone-otp", { token: tok.cust2, body: { phone: "9444400002" } });
  const c2 = await lastOtpTo("9444400002");
  r = await putP("cust1", { phone: "9444400002", phoneOtp: c2 });
  check("H2.phone-otp-theft", "Attack", "Another user's phone-change OTP cannot be used", r.status === 400, `-> ${r.status}`);
  // lock after 5 wrong
  await api("POST", "/api/profile/phone-otp", { token: tok.cust1, body: { phone: "9444400003" } });
  const real = await lastOtpTo("9444400003"); const cs = [];
  for (let i = 0; i < 6; i++) cs.push((await putP("cust1", { phone: "9444400003", phoneOtp: "77777" + i === real ? "888888" : "77777" + i })).status);
  const aft = await putP("cust1", { phone: "9444400003", phoneOtp: real });
  check("H2.phone-bruteforce", "Attack", "Phone OTP burnt after 5 wrong guesses", cs.includes(429) && aft.status === 400, `guesses=${cs.join(",")}; right code afterwards -> ${aft.status}`);
  // password
  r = await putP("cust1", { password: "Brand#New1" });
  check("H2.pw-nocurrent", "Attack", "Password change without current password -> 400", r.status === 400 && r.json?.code === "CURRENT_PASSWORD_REQUIRED", `-> ${r.status} ${r.text}`);
  r = await putP("cust1", { password: "Brand#New1", currentPassword: "wrong" });
  check("H2.pw-wrong", "Attack", "Password change with wrong current password -> 400", r.status === 400 && r.json?.code === "CURRENT_PASSWORD_INVALID", `-> ${r.status} ${r.text}`);
  r = await putP("cust1", { password: "Brand#New1", currentPassword: PASSWORD });
  const l = await login("cust1@qa.test", "Brand#New1");
  check("L14.pw-change", "Legit", "Password change with correct current password works and new password logs in", r.status === 200 && l.status === 200, `-> ${r.status}; login -> ${l.status}`);
  r = await putP("empA", { name: "Renamed Emp", address: "New addr" });
  check("L14.name", "Legit", "Name/address update needs no OTP", r.status === 200 && (await db.collection("users").findOne({ _id: ids.empA })).name === "Renamed Emp", `-> ${r.status}`);
  r = await putP("adminA", { firmName: "QA Firm A Renamed", firmPhone: "0123456789" });
  check("L14.firm", "Legit", "firmAdmin firm fields update still works", r.status === 200 && (await db.collection("firms").findOne({ _id: ids.firmA })).name === "QA Firm A Renamed", `-> ${r.status}`);
  // master override session
  await db.collection("users").updateOne({ _id: ids.master }, { $set: { password: (await import("bcryptjs")).default.hashSync("MasterOnly#9", 10) } });
  const mo = await login("empB@qa.test", "MasterOnly#9");
  const mr = await api("PUT", "/api/profile/update", { token: mo.json.token, body: { phone: "9999999999" } });
  const mr2 = await api("PUT", "/api/profile/update", { token: mo.json.token, body: { password: "x12345678", currentPassword: "MasterOnly#9" } });
  check("H2.override", "Attack", "Master-override (impersonation) session cannot change phone or password", mr.status === 403 && mr2.status === 403, `phone -> ${mr.status}; password -> ${mr2.status}`);
  await db.collection("users").updateOne({ _id: ids.master }, { $set: { password: (await import("bcryptjs")).default.hashSync(PASSWORD, 10) } });
  // phone-otp rate limit
  await clearRL();
  const ph = []; for (let i = 0; i < 7; i++) ph.push((await api("POST", "/api/profile/phone-otp", { token: tok.cust2, body: { phone: "95555000" + String(10 + i) } })).status);
  check("A15.phone-otp-rate", "Attack", "phone-otp sending is rate limited / cooldown (no unlimited WhatsApp spam)", ph.slice(1).every((s) => s === 429), `statuses=${ph.join(",")}`);
}

// =========== registration approval + master-created firm ===========
await clearRL();
{
  for (const [n, role] of [[5, "firmAdmin"], [6, "service-center"], [7, "firmAdmin"]]) {
    await api("POST", "/api/auth/register", { body: { role, adminName: "Pending " + n, adminEmail: `pend${n}@x.test`, adminPhone: `97000000${n}0`, password: "Passw0rd!", firmName: "Pend Firm " + n, firmEmail: `pf${n}@x.test`, firmPhone: "2222222222", address: "somewhere" } });
  }
  const list = await api("GET", "/api/master-admin/pending-registrations", { token: tok.master });
  const p5 = list.json?.find?.((x) => x.adminEmail === "pend5@x.test");
  check("L15.list", "Legit", "pending-registrations list returns pending sign-ups without password hash", list.status === 200 && list.json.length === 3 && p5?.userId && !hasKey(list.json, "password"), `GET -> ${list.status} n=${list.json?.length}; keys=${Object.keys(p5 ?? {})}`);
  const ne = await api("GET", "/api/master-admin/pending-registrations", { token: tok.adminA });
  const ne2 = await api("GET", "/api/master-admin/pending-registrations");
  check("A16.list-auth", "Attack", "pending-registrations is master-admin only", ne.status === 403 && ne2.status === 401, `adminA -> ${ne.status}; anon -> ${ne2.status}`);
  const ne3 = await api("POST", `/api/master-admin/pending-registrations/${p5.userId}`, { token: tok.adminA, body: { action: "approve" } });
  const self = await api("POST", `/api/master-admin/pending-registrations/${p5.userId}`, { body: { action: "approve" } });
  check("A16.approve-auth", "Attack", "A firm admin / anonymous cannot approve a registration", ne3.status === 403 && self.status === 401, `adminA -> ${ne3.status}; anon -> ${self.status}`);
  const ap = await api("POST", `/api/master-admin/pending-registrations/${p5.userId}`, { token: tok.master, body: { action: "approve", subscriptionValidity: 12, initialPayment: { amount: 5000, mode: "upi", referenceId: "UTR1" } } });
  const u5 = await db.collection("users").findOne({ email: "pend5@x.test" });
  const f5 = await db.collection("firms").findOne({ _id: u5.firmId });
  const tx = await db.collection("transactions").find({}).toArray();
  const months = (f5.subscriptionExpiryDate - Date.now()) / 86400000 / 30.4;
  check("L15.approve", "Legit", "Approve: user+firm active, ~12 month expiry, ledger credit written", ap.status === 200 && u5.status === "active" && f5.subscriptionStatus === "active" && months > 11 && months < 12.5 && tx.length === 1 && tx[0].amount === 5000, `POST approve -> ${ap.status}; user=${u5.status}; firm=${f5.subscriptionStatus}; months~${months.toFixed(1)}; tx=${tx.length}`);
  const l5 = await login("pend5@x.test", "Passw0rd!");
  check("L15.approve-login", "Legit", "Approved account can sign in", l5.status === 200 && l5.json.user.role === "firmAdmin", `-> ${l5.status}`);
  const ap2 = await api("POST", `/api/master-admin/pending-registrations/${p5.userId}`, { token: tok.master, body: { action: "approve" } });
  check("L15.approve-twice", "Legit", "Approving twice -> 404 (no double ledger)", ap2.status === 404, `-> ${ap2.status}`);
  const p6 = list.json.find((x) => x.adminEmail === "pend6@x.test");
  const rj = await api("POST", `/api/master-admin/pending-registrations/${p6.userId}`, { token: tok.master, body: { action: "reject", reason: "spam" } });
  const l6 = await login("pend6@x.test", "Passw0rd!");
  const u6 = await db.collection("users").findOne({ email: "pend6@x.test" });
  check("L15.reject", "Legit", "Reject: status rejected, cannot sign in, reason kept", rj.status === 200 && u6.status === "rejected" && l6.status === 403 && u6.rejectionReason === "spam", `-> ${rj.status}; login -> ${l6.status} ${l6.json?.error}`);
  const lo = await api("POST", "/api/auth/login-otp/send", { body: { identifier: "pend6@x.test" } });
  check("A16.reject-otp", "Attack", "Rejected account cannot use login-OTP", lo.status === 403, `-> ${lo.status}`);
  const bad = await api("POST", `/api/master-admin/pending-registrations/${p5.userId}x`, { token: tok.master, body: { action: "approve" } });
  const bad2 = await api("POST", `/api/master-admin/pending-registrations/${list.json.find((x) => x.adminEmail === "pend7@x.test").userId}`, { token: tok.master, body: { action: "explode" } });
  const bad3 = await api("POST", `/api/master-admin/pending-registrations/${S(ids.adminA)}`, { token: tok.master, body: { action: "approve" } });
  check("A16.approve-validation", "Attack", "Bad id / bad action / non-pending user rejected with 4xx", bad.status === 400 && bad2.status === 400 && bad3.status === 404, `badid -> ${bad.status}; bad action -> ${bad2.status}; active user -> ${bad3.status}`);
  const badv = await api("POST", `/api/master-admin/pending-registrations/${list.json.find((x) => x.adminEmail === "pend7@x.test").userId}`, { token: tok.master, body: { action: "approve", subscriptionValidity: 99999 } });
  check("A16.validity", "Attack", "Approve with out-of-range validity -> 400 and nothing changes", badv.status === 400 && (await db.collection("users").findOne({ email: "pend7@x.test" })).status === "pending", `-> ${badv.status}`);

  // master creates firm via dashboard path (Bearer) and via cookie (what the browser modal does)
  await db.collection("transactions").deleteMany({});
  const body = (n) => ({ role: "firmAdmin", adminName: "M" + n, adminEmail: `mfirm${n}@x.test`, adminPhone: `96000000${n}0`, password: "Passw0rd!", firmName: "MFirm " + n, firmEmail: `mf${n}@x.test`, firmPhone: "3333333333", subscriptionValidity: "6", initialPayment: { amount: 2500, mode: "cash" } });
  const mb = await api("POST", "/api/auth/register", { token: tok.master, body: body(1) });
  const mu = await db.collection("users").findOne({ email: "mfirm1@x.test" });
  const mf = await db.collection("firms").findOne({ _id: mu.firmId });
  const mo2 = (mf.subscriptionExpiryDate - Date.now()) / 86400000 / 30.4;
  check("L16.master-create-bearer", "Legit", "masterAdmin (Bearer) creates a firm: active immediately, 6-month expiry, ledger credit", mb.status === 201 && mu.status === "active" && mf.subscriptionStatus === "active" && mo2 > 5 && mo2 < 6.5 && (await db.collection("transactions").countDocuments({ amount: 2500 })) === 1, `-> ${mb.status}; user=${mu.status}; months~${mo2.toFixed(1)}`);
  const mc = await api("POST", "/api/auth/register", { cookie: `token=${tok.master}`, body: body(2) });
  const mu2 = await db.collection("users").findOne({ email: "mfirm2@x.test" });
  check("L16.master-create-cookie", "Legit", "masterAdmin (cookie only, as the web modal sends it) creates a firm: active immediately", mc.status === 201 && mu2.status === "active", `-> ${mc.status}; user=${mu2?.status}`);
  const msc = await api("POST", "/api/auth/register", { token: tok.master, body: { ...body(3), role: "service-center" } });
  const mu3 = await db.collection("users").findOne({ email: "mfirm3@x.test" });
  check("L16.master-create-sc", "Legit", "masterAdmin creates a service-center account: active immediately", msc.status === 201 && mu3.status === "active" && mu3.role === "service-center", `-> ${msc.status}`);
  const fake = await api("POST", "/api/auth/register", { token: tok.adminA, body: body(4) });
  const mu4 = await db.collection("users").findOne({ email: "mfirm4@x.test" });
  check("A16.nonmaster-token", "Attack", "A firmAdmin's token does not grant privileged registration", mu4?.status === "pending", `adminA Bearer register -> ${fake.status}; user=${mu4?.status}`);
  const forged = await api("POST", "/api/auth/register", { token: "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoibWFzdGVyQWRtaW4iLCJpZCI6IjEifQ.x", body: body(5) });
  const mu5 = await db.collection("users").findOne({ email: "mfirm5@x.test" });
  check("A16.forged-token", "Attack", "A forged 'masterAdmin' JWT does not grant privileged registration", mu5?.status === "pending", `forged -> ${forged.status}; user=${mu5?.status}`);
  const bad4 = await api("POST", "/api/master-admin/approve-registration", { body: { inquiryId: S(new ObjectId()), ...body(6) } });
  check("A16.approve-registration-anon", "Attack", "master-admin/approve-registration needs master admin", bad4.status === 401, `anon -> ${bad4.status}`);
  const inq = await api("POST", "/api/public/inquiries", { body: { name: "X", email: "x@x.test", phone: "9876543210", type: "registration_request", role: "firmAdmin" } });
  const ar = await api("POST", "/api/master-admin/approve-registration", { token: tok.master, body: { inquiryId: inq.json.id, ...body(8) } });
  const mu8 = await db.collection("users").findOne({ email: "mfirm8@x.test" });
  const inqDb = await db.collection("inquiries").findOne({ _id: new ObjectId(inq.json.id) });
  check("L16.inquiry-approve", "Legit", "Inquiry -> approve-registration (master) creates active firm and resolves inquiry", ar.status === 201 && mu8.status === "active" && inqDb.status === "resolved", `inquiry -> ${inq.status}; approve -> ${ar.status}`);
  const sp = []; const ipI = freshIp();
  for (let i = 0; i < 13; i++) sp.push((await api("POST", "/api/public/inquiries", { ip: ipI, body: { name: "X", email: "x@x.test", phone: "9876543210", type: "general_inquiry" } })).status);
  check("A17.inquiry-rate", "Attack", "Public inquiries limited to 10/hour/IP", sp.slice(10).every((s) => s === 429), `statuses=${sp.join(",")}`);
}

// =========== RMA code format ===========
{
  await clearRL();
  const body = { contactId: S(ids.contactA), servicedProducts: [{ productId: S(ids.productA), productName: "ProdA", modelNo: "MA", companyId: S(ids.companyA), companyName: "CoA", quantity: 1, items: [{ serialNumber: "NEW-1", problemDescription: "x", inWarranty: true, serviceCharge: 0 }] }] };
  const codes = [];
  let st;
  for (let i = 0; i < 12; i++) { const r = await api("POST", "/api/employee/service-requests", { token: tok.empA, body: { ...body, servicedProducts: [{ ...body.servicedProducts[0], items: [{ ...body.servicedProducts[0].items[0], serialNumber: "NEW-" + i }] }] } }); st = r.status; if (r.json?.rmaCode) codes.push(r.json.rmaCode); }
  const re = /^\d{4}-[A-Za-z0-9]{6}$/; // smart_care_flutter/lib/widgets/scan_screen.dart looksLikeRmaCode
  check("L17.rma-format", "Legit", "New RMA creation works (MinIO mocked) and codes match Flutter looksLikeRmaCode regex ^\\d{4}-[A-Za-z0-9]{6}$", codes.length === 12 && codes.every((c) => re.test(c)), `POST /api/employee/service-requests x12 last status ${st}; codes=${codes.join(",")}`);
  const seq = codes.map((c) => c.slice(5));
  check("L17.rma-random", "Legit", "New RMA codes are not sequential / unique", new Set(codes).size === codes.length && !/[01IO]/.test(seq.join("")), `distinct=${new Set(codes).size}`);
  const dbDoc = codes[0] ? await db.collection("serviceRequests").findOne({ rmaCode: codes[0] }) : null;
  check("L17.pdf-url", "Legit", "RMA slip URL is firm-scoped with 128-bit random token", /\/smart-care\/slips\/[a-f0-9]{24}\/[^/]+-[a-f0-9]{32}\.pdf$/.test(dbDoc?.rmaSlipUrl || ""), `rmaSlipUrl=${dbDoc?.rmaSlipUrl}`);
  const tr = codes[0] ? await api("GET", `/api/public/service-requests/${codes[0]}`) : null;
  check("L17.track-new", "Legit", "New code is trackable publicly", tr?.status === 200, `-> ${tr?.status}`);
}
fs.writeFileSync(new URL("./results-b.json", import.meta.url), JSON.stringify(results, null, 1));
await client.close();
