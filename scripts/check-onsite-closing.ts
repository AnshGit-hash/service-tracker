/**
 * Scenario check for closing an on-site job: what the customer owes, how they
 * paid, the OTP ordering and the customer's PDF. Runs against a THROWAWAY local
 * MongoDB, with the native canvas module and file storage faked (PDFs are
 * captured and inspected instead of uploaded):
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=onsite_closing \
 *     npx tsx scripts/check-onsite-closing.ts
 */
import Module from "module";
const uploaded: { name: string; text: string }[] = [];
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: any[]) {
    if (request === "canvas") return { createCanvas: () => ({ getContext: () => ({}) }) };
    if (request === "minio") {
        return {
            Client: class {
                async putObject(_bucket: string, name: string, buffer: Buffer) { uploaded.push({ name, text: buffer.toString("latin1").replace(/\\([()])/g, "$1") }); }
                async removeObject() {}
            },
        };
    }
    return origLoad.call(this, request, ...rest);
};
import { ObjectId } from "mongodb";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(uri)) {
    console.error("Refusing to run: MONGODB_URI must be a local mongod (this script wipes the database).");
    process.exit(2);
}
let failures = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${extra}`}`); if (!ok) failures++; };
const throwsWith = async (fn: () => Promise<unknown>, re: RegExp) => { try { await fn(); return false; } catch (e: any) { return re.test(e?.message ?? ""); } };
const sync = (fn: () => unknown, re: RegExp) => { try { fn(); return false; } catch (e: any) { return re.test(e?.message ?? ""); } };

async function main() {
    const b = await import("../lib/utils/on-site-billing");
    const { connectToDatabase } = await import("../lib/mongodb");
    const os = await import("../lib/services/onSiteRequest.service");
    const parts = await import("../lib/services/onSiteParts.service");
    const { OnSiteFlowError } = await import("../lib/services/on-site-flow-error");
    const { PUBLIC_URL_BASE } = await import("../lib/services/upload.service");
    const { buildFieldServiceReport } = await import("../lib/pdf-utils");
    const good = (n: string) => `${PUBLIC_URL_BASE}/onsite/${n}.jpg`;

    // ------------------------------------------------------------------ billing (pure)
    const rec = (items: string[], partsCost: number, service: number, collect: number) => ({ status: "received", items: items.map((name) => ({ name, quantity: 1 })), quote: { partsCost, serviceCharge: service, collectFromCustomer: collect } });
    const inW = { decision: "in_warranty" as const, override: null };
    const outW = { decision: "out_of_warranty" as const, override: null };
    let bl = b.computeOnSiteBilling({}, { enforceWarranty: true });
    check("no parts, no charge → nothing due", bl.amountDue === 0 && bl.source === "none" && bl.parts.length === 0);
    check("engineer can't charge before the warranty is checked", sync(() => b.computeOnSiteBilling({}, { serviceCharge: 500, enforceWarranty: true }), /Check the warranty/));
    check("engineer can't charge an in-warranty product", sync(() => b.computeOnSiteBilling({ warranty: inW }, { serviceCharge: 500, enforceWarranty: true }), /in warranty, so there is no charge/));
    bl = b.computeOnSiteBilling({ warranty: outW }, { serviceCharge: "500", enforceWarranty: true });
    check("engineer can charge an out-of-warranty product", bl.amountDue === 500 && bl.source === "service_charge" && bl.warranty === "out_of_warranty");
    check("the office can charge freely, even with no warranty check or in warranty", b.computeOnSiteBilling({}, { serviceCharge: 200, enforceWarranty: false }).amountDue === 200 && b.computeOnSiteBilling({ warranty: inW }, { serviceCharge: 200, enforceWarranty: false }).amountDue === 200);
    check("bad service charge is refused", (await Promise.all([-1, "abc", 1e12].map(async (v) => sync(() => b.computeOnSiteBilling({ warranty: outW }, { serviceCharge: v, enforceWarranty: true }), /Service charge must be/)))).every(Boolean));
    bl = b.computeOnSiteBilling({ warranty: outW, partRequests: [rec(["Compressor"], 1500, 300, 1800)] }, { enforceWarranty: true });
    check("parts job: billed as the office approved", bl.source === "parts_quote" && bl.amountDue === 1800 && bl.partsCost === 1500 && bl.serviceCharge === 300 && bl.parts.length === 1);
    check("parts job in warranty: nothing due but the cost is shown", (() => { const x = b.computeOnSiteBilling({ warranty: inW, partRequests: [rec(["Fan"], 900, 100, 0)] }, { enforceWarranty: true }); return x.amountDue === 0 && x.partsCost === 900 && x.warranty === "in_warranty"; })());
    check("the office's goodwill amount is what's due", b.computeOnSiteBilling({ warranty: inW, partRequests: [rec(["Fan"], 900, 100, 250)] }, { enforceWarranty: true }).amountDue === 250);
    check("engineer can't add a charge to a parts job", sync(() => b.computeOnSiteBilling({ warranty: outW, partRequests: [rec(["Fan"], 1, 1, 2)] }, { serviceCharge: 100, enforceWarranty: true }), /already set the charges/));
    bl = b.computeOnSiteBilling({ warranty: outW, partRequests: [rec(["A"], 100.1, 10, 110.1), rec(["B"], 200.2, 20, 220.2), { status: "cancelled", quote: { partsCost: 999, serviceCharge: 9, collectFromCustomer: 999 } }, { status: "quoted", quote: { partsCost: 999, serviceCharge: 9, collectFromCustomer: 999 } }] }, { enforceWarranty: true });
    check("several received parts add up (rounded); cancelled or unreceived ones are ignored", bl.amountDue === 330.3 && bl.parts.length === 2 && bl.partsCost === 300.3);
    check("the office's override decides the warranty shown", b.computeOnSiteBilling({ warranty: { decision: "out_of_warranty", override: { decision: "in_warranty" } } }, { enforceWarranty: true }).warranty === "in_warranty");

    // ------------------------------------------------------------------ payment (pure)
    const pay = (input: any, due: number, required = true) => b.validatePayment(input, due, { required, publicUrlBase: PUBLIC_URL_BASE });
    check("nothing due → no payment", pay(undefined, 0) === null && pay({ mode: "cash", amountCollected: 0 }, 0) === null);
    check("nothing due but money recorded → refused", sync(() => pay({ mode: "cash", amountCollected: 50 }, 0), /Nothing is due/));
    check("engineer must record the payment when something is due", sync(() => pay(undefined, 500), /Record how the customer paid/) && sync(() => pay({}, 500), /Record how the customer paid/));
    check("the office may close without recording a payment", pay(undefined, 500, false) === null);
    check("mode must be cash or online", sync(() => pay({ mode: "card", amountCollected: 500 }, 500), /Choose cash or online/));
    let p = pay({ mode: "cash", amountCollected: "500", reference: "  R-1  " }, 500)!;
    check("cash in full", p.mode === "cash" && p.amountCollected === 500 && p.balance === 0 && p.reference === "R-1" && p.screenshotUrl === undefined);
    check("amount defaults to the full amount due", pay({ mode: "cash" }, 500)!.amountCollected === 500);
    check("more than due / negative / junk is refused", sync(() => pay({ mode: "cash", amountCollected: 501 }, 500), /can't be more than/) && sync(() => pay({ mode: "cash", amountCollected: -1 }, 500), /Amount collected must be/) && sync(() => pay({ mode: "cash", amountCollected: "abc" }, 500), /Amount collected must be/));
    check("collecting less needs a reason", sync(() => pay({ mode: "cash", amountCollected: 300 }, 500), /Say why/) && sync(() => pay({ mode: "cash", amountCollected: 300, notes: "  " }, 500), /Say why/));
    p = pay({ mode: "cash", amountCollected: 300, notes: "Will pay the rest on Friday" }, 500)!;
    check("partial payment keeps the balance", p.balance === 200 && p.amountCollected === 300);
    check("collected nothing, with a reason, is allowed", pay({ mode: "cash", amountCollected: 0, notes: "Customer not home" }, 500)!.balance === 500);
    check("online: engineer needs a screenshot", sync(() => pay({ mode: "online", amountCollected: 500 }, 500), /screenshot/));
    check("online: the screenshot must be our own upload", sync(() => pay({ mode: "online", amountCollected: 500, screenshotUrl: "https://evil.example/x.jpg" }, 500), /not uploaded through the app/));
    p = pay({ mode: "online", amountCollected: 500, screenshotUrl: good("shot"), reference: "UPI123" }, 500)!;
    check("online with screenshot and reference", p.screenshotUrl === good("shot") && p.reference === "UPI123");
    check("online recorded by the office needs no screenshot", pay({ mode: "online", amountCollected: 500 }, 500, false)!.screenshotUrl === undefined);
    check("cash ignores a stray screenshot", pay({ mode: "cash", amountCollected: 500, screenshotUrl: "https://evil.example/x.jpg" }, 500)!.screenshotUrl === undefined);
    check("online but nothing collected: no screenshot needed", pay({ mode: "online", amountCollected: 0, notes: "Payment failed" }, 500)!.balance === 500);
    check("damaged items are cleaned and limited", JSON.stringify(b.cleanDamagedItems([{ name: "  Compressor ", note: " burnt " }])) === JSON.stringify([{ name: "Compressor", note: "burnt" }]) && b.cleanDamagedItems(undefined).length === 0 && sync(() => b.cleanDamagedItems([{ name: "x" }]), /needs a name/) && sync(() => b.cleanDamagedItems("x"), /must be a list/) && sync(() => b.cleanDamagedItems(Array.from({ length: 21 }, () => ({ name: "Fan" }))), /At most 20/));

    // ------------------------------------------------------------------ closing a job
    const { db } = await connectToDatabase();
    await db.dropDatabase();
    const firmA = new ObjectId();
    const mk = (role: string, name: string, phone: string) => ({ _id: new ObjectId(), role, name, phone, email: `${name}@x.test`, status: "active", firmId: firmA, area: "N", pincode: "110001" });
    const admin = mk("firmAdmin", "admin", "9000000001"), emp = mk("employee", "emp", "9000000002"), eng = mk("engineer", "eng", "9000000003");
    await db.collection("users").insertMany([admin, emp, eng]);
    await db.collection("firms").insertOne({ _id: firmA, name: "Demo Firm", address: "1 Road, City", email: "f@x.test", phone: "9999999999", enableWhatsApp: false });
    const act = (u: any) => ({ id: u._id.toString(), role: u.role, firmId: firmA.toString(), name: u.name });
    const photos3 = [{ kind: "serial", url: good("s") }, { kind: "product", url: good("p") }, { kind: "issue", url: good("i") }];
    const inbox = async (u: any) => (await db.collection("notifications").find({ recipientUserId: u._id }).toArray()).map((n) => `${n.title} | ${n.message}`);
    const get = async (id: string) => db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) }) as any;
    const setOtp = (id: string, attempts = 0) => db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 15 * 60_000), generatedAt: new Date(), attempts, resendCount: 1 } } });
    const mkJob = async () => {
        const created = await os.createOnSiteRequest(act(emp), { customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: "SN1", problemDescription: "Not cooling" } });
        const id = created.id.toString();
        await os.assignEngineerToOnSiteRequest(id, act(admin), eng._id.toString());
        await os.checkInOnSiteRequest(id, act(eng), { photos: photos3 });
        return id;
    };
    const warranty = (id: string, over: any = {}) => parts.assessOnSiteWarranty(id, act(eng), { saleDate: "2026-03-01", warrantyMonths: 12, invoiceUrl: good("inv"), exclusions: [], ...over });
    const outOfWarranty = { exclusions: ["water_damage"], evidencePhotos: [good("ev")] };
    const dmg = [{ name: "Compressor", note: "seized" }];
    const lastPdf = () => uploaded[uploaded.length - 1]?.text ?? "";

    // no cost, in warranty
    let job = await mkJob();
    await warranty(job);
    await setOtp(job);
    check("engineer must say what was damaged; the OTP is untouched", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), { otp: "123456" } as any), /Record what was damaged/) && (await get(job)).pendingOtp?.attempts === 0 && (await get(job)).status === "work_in_progress");
    check("a validation problem is a 'fixable' error (400)", await (async () => { try { await os.closeOnSiteRequest(job, act(eng), { otp: "123456" } as any); return false; } catch (e) { return e instanceof OnSiteFlowError; } })());
    check("a wrong OTP is still counted", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), { otp: "000000", damagedItems: dmg } as any), /Invalid OTP/) && (await get(job)).pendingOtp?.attempts === 1);
    const r1 = await os.closeOnSiteRequest(job, act(eng), { otp: "123456", damagedItems: dmg, resolutionSummary: "Replaced the fuse" } as any);
    let t = await get(job);
    check("no-cost job in warranty closes, with its PDF", t.status === "closed" && t.billing.amountDue === 0 && t.billing.source === "none" && t.payment === null && String(r1.fsrUrl).endsWith(`/fsr/${t.ticketId}.pdf`) && t.fsrUrl === r1.fsrUrl);
    check("damaged items feed the older text fields", t.closureDetails.faultyParts === "Compressor" && t.closureDetails.faultyPartsList[0] === "Compressor" && t.closureDetails.damagedItems[0].note === "seized" && t.closureDetails.serviceCharge === 0);
    let pdf = lastPdf();
    check("PDF: warranty section and 'nothing to pay'", pdf.includes("In warranty") && pdf.includes("Date of sale") && pdf.includes("Nothing to pay (covered by warranty)") && pdf.includes("Compressor (seized)") && pdf.includes("Replaced the fuse"));
    check("the OTP is used up", t.pendingOtp === null);
    check("closed job can't be closed again", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), { otp: "123456", damagedItems: dmg } as any), /already closed/));
    check("office told, with nothing to collect", (await inbox(emp)).some((n) => n.startsWith("Ticket closed by eng") && !n.includes("Collected")));

    // out of warranty, service charge, cash
    job = await mkJob();
    await warranty(job, outOfWarranty);
    await setOtp(job);
    const closeArgs = (over: any = {}) => ({ otp: "123456", damagedItems: dmg, serviceCharge: 500, ...over });
    check("engineer must record the payment when something is due (OTP untouched)", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), closeArgs() as any), /Record how the customer paid/) && (await get(job)).pendingOtp?.attempts === 0);
    check("online without a screenshot is refused", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), closeArgs({ payment: { mode: "online", amountCollected: 500 } }) as any), /screenshot/));
    check("a foreign screenshot is refused", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), closeArgs({ payment: { mode: "online", amountCollected: 500, screenshotUrl: "https://evil.example/s.jpg" } }) as any), /not uploaded through the app/));
    check("more than due is refused", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), closeArgs({ payment: { mode: "cash", amountCollected: 900 } }) as any), /can't be more than/));
    check("nothing was closed by the refused attempts", (await get(job)).status === "work_in_progress" && (await get(job)).pendingOtp?.attempts === 0);
    await os.closeOnSiteRequest(job, act(eng), closeArgs({ payment: { mode: "online", amountCollected: 300, screenshotUrl: good("upi"), reference: "UPI-77", notes: "Rest next week" } }) as any);
    t = await get(job);
    check("out-of-warranty visit: charge, partial online payment, balance", t.billing.amountDue === 500 && t.billing.source === "service_charge" && t.payment.mode === "online" && t.payment.amountCollected === 300 && t.payment.balance === 200 && t.payment.screenshotUrl === good("upi") && t.payment.collectedByUserId.toString() === eng._id.toString() && t.payment.collectedAt instanceof Date);
    check("the old charge field carries what is due", t.closureDetails.serviceCharge === 500);
    pdf = lastPdf();
    check("PDF: charges, payment, reference and balance", pdf.includes("Out of warranty") && pdf.includes("Water damage") && pdf.includes("Rs. 500.00") && pdf.includes("Online") && pdf.includes("UPI-77") && pdf.includes("Rs. 300.00") && pdf.includes("Balance due") && pdf.includes("Rs. 200.00"));
    check("office told what was collected and what is still due", (await inbox(admin)).some((n) => n.includes("Collected ₹300 (online), ₹200 still due")));

    // cash in full
    job = await mkJob();
    await warranty(job, outOfWarranty);
    await setOtp(job);
    await os.closeOnSiteRequest(job, act(eng), closeArgs({ serviceCharge: "750.5", payment: { mode: "cash", amountCollected: 750.5 } }) as any);
    t = await get(job);
    check("cash in full", t.payment.mode === "cash" && t.payment.balance === 0 && t.billing.amountDue === 750.5 && t.payment.screenshotUrl === undefined);
    check("PDF: cash, no balance line", lastPdf().includes("Cash") && lastPdf().includes("Rs. 750.50") && !lastPdf().includes("Balance due"));

    // engineer rules on charging
    job = await mkJob();
    await setOtp(job);
    check("engineer can't charge before checking the warranty", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), closeArgs({ payment: { mode: "cash", amountCollected: 500 } }) as any), /Check the warranty before charging/));
    await warranty(job);
    check("engineer can't charge an in-warranty product", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), closeArgs({ payment: { mode: "cash", amountCollected: 500 } }) as any), /in warranty, so there is no charge/));

    // parts job, out of warranty
    job = await mkJob();
    await warranty(job, outOfWarranty);
    const pr = await parts.createPartRequest(job, act(eng), { items: [{ name: "Compressor", quantity: 1 }, { name: "Capacitor", quantity: 2 }] });
    await parts.quotePartRequest(job, pr.id, act(emp), { partsCost: 1500, serviceCharge: 300 });
    await parts.receivePartRequest(job, pr.id, act(eng));
    await setOtp(job);
    check("parts job: the engineer can't add their own charge", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), closeArgs({ serviceCharge: 100, payment: { mode: "cash", amountCollected: 1800 } }) as any), /already set the charges/));
    check("parts job: what the office approved is what's due", await throwsWith(() => os.closeOnSiteRequest(job, act(eng), { otp: "123456", damagedItems: dmg, payment: { mode: "cash", amountCollected: 1900 } } as any), /can't be more than the amount due \(₹1800\)/));
    await os.closeOnSiteRequest(job, act(eng), { otp: "123456", damagedItems: dmg, payment: { mode: "cash", amountCollected: 1800 } } as any);
    t = await get(job);
    check("parts job closed at the office's figure; replaced parts filled in", t.billing.source === "parts_quote" && t.billing.amountDue === 1800 && t.closureDetails.replacedParts === "Compressor, Capacitor x2" && t.closureDetails.replacedPartsList.join() === "Compressor,Capacitor" && t.payment.amountCollected === 1800);
    pdf = lastPdf();
    check("PDF: parts, costs and total", pdf.includes("Compressor, Capacitor x2") && pdf.includes("Rs. 1500.00") && pdf.includes("Rs. 300.00") && pdf.includes("Rs. 1800.00") && pdf.includes("Total payable by customer"));

    // parts job in warranty
    job = await mkJob();
    await warranty(job);
    const pr2 = await parts.createPartRequest(job, act(eng), { items: [{ name: "Fan motor", quantity: 1 }] });
    await parts.quotePartRequest(job, pr2.id, act(emp), { partsCost: 900, serviceCharge: 100 });
    await parts.receivePartRequest(job, pr2.id, act(eng));
    await setOtp(job);
    await os.closeOnSiteRequest(job, act(eng), { otp: "123456", damagedItems: dmg } as any);
    t = await get(job);
    check("parts job in warranty: nothing due, no payment needed", t.billing.amountDue === 0 && t.billing.partsCost === 900 && t.payment === null);
    pdf = lastPdf();
    check("PDF: cost shown but covered by warranty", pdf.includes("Covered by warranty") && pdf.includes("- Rs. 1000.00") && pdf.includes("Rs. 0.00"));

    // office closing
    job = await mkJob();
    await os.closeOnSiteRequest(job, act(admin), { serviceCharge: 400, faultyParts: "Motor", replacedParts: "Motor" } as any);
    t = await get(job);
    check("firm admin can close directly, charge freely and skip the payment (balance stays due)", t.status === "closed" && t.billing.amountDue === 400 && t.payment === null && t.closureDetails.closureOtpUsed === "FIRM_ADMIN_BYPASS");
    check("PDF: unpaid balance shown", lastPdf().includes("Balance due") && lastPdf().includes("Rs. 400.00"));
    check("office told the money wasn't collected", (await inbox(emp)).some((n) => n.includes("₹400 due, not collected")));
    job = await mkJob();
    await os.closeOnSiteRequest(job, act(admin), { serviceCharge: 400, faultyParts: "Motor", payment: { mode: "cash", amountCollected: 400 } } as any);
    check("the office can record a payment too", (await get(job)).payment.amountCollected === 400 && (await get(job)).payment.collectedByUserId.toString() === admin._id.toString());

    // older callers (the previous web form) still work
    job = await mkJob();
    await os.closeOnSiteRequest(job, act(admin), { serviceCharge: 0, faultyParts: "Board", replacedParts: "Board", resolutionSummary: "Fixed" } as any);
    check("old-style close (text fields only) still works", (await get(job)).status === "closed" && (await get(job)).closureDetails.faultyParts === "Board");

    // still waiting for a part
    job = await mkJob();
    await warranty(job, outOfWarranty);
    await parts.createPartRequest(job, act(eng), { items: [{ name: "PCB", quantity: 1 }] });
    check("a job waiting for a part can't be closed", await throwsWith(() => os.closeOnSiteRequest(job, act(admin), { serviceCharge: 0 } as any), /waiting for a part/));

    // legacy PDF (closed before charges were itemised)
    const doc = buildFieldServiceReport({ name: "F", address: "A", email: "e", phone: "p" }, { ticketId: "OS-1", status: "closed", customerDetails: { name: "N", phone: "1", address: "a" }, productDetails: { name: "AC", problemDescription: "x" }, closureDetails: { serviceCharge: 250, faultyParts: "Fan", replacedParts: "None" } }, "Eng");
    const legacy = Buffer.from(doc.output("arraybuffer")).toString("latin1");
    check("older jobs still get their PDF (single charge line)", legacy.includes("Total Service Charge") && legacy.includes("Rs. 250.00"));

    await db.dropDatabase();
    console.log(failures === 0 ? "\nAll on-site closing checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
