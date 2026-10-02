/**
 * Scenario check for on-site DOA (product beyond repair → replacement unit),
 * the serial-number history and the warranty carry-over for replaced units.
 * Runs against a THROWAWAY local MongoDB, with the native canvas module and file
 * storage faked (PDFs are captured and inspected instead of uploaded):
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=onsite_doa \
 *     npx tsx scripts/check-onsite-doa.ts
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
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const iso = (x: any) => (x ? new Date(x).toISOString().slice(0, 10) : null);

async function main() {
    const { connectToDatabase } = await import("../lib/mongodb");
    const os = await import("../lib/services/onSiteRequest.service");
    const parts = await import("../lib/services/onSiteParts.service");
    const doaSvc = await import("../lib/services/onSiteDoa.service");
    const history = await import("../lib/services/serialHistory.service");
    const lineage = await import("../lib/services/serviceRequest.service");
    const stockSvc = await import("../lib/services/replacementStock.service");
    const { OnSiteFlowError } = await import("../lib/services/on-site-flow-error");
    const { PUBLIC_URL_BASE } = await import("../lib/services/upload.service");

    const { db } = await connectToDatabase();
    await db.dropDatabase();
    const firmA = new ObjectId(), firmB = new ObjectId();
    const mk = (role: string, name: string, phone: string, firmId = firmA) => ({ _id: new ObjectId(), role, name, phone, email: `${name}@x.test`, status: "active", firmId, area: "N", pincode: "110001" });
    const admin = mk("firmAdmin", "admin", "9000000001"), emp = mk("employee", "emp", "9000000002"), engA = mk("engineer", "engA", "9000000003"), engB = mk("engineer", "engB", "9000000004");
    const adminB = mk("firmAdmin", "adminB", "9000000005", firmB);
    await db.collection("users").insertMany([admin, emp, engA, engB, adminB]);
    await db.collection("firms").insertMany([{ _id: firmA, name: "Firm", enableWhatsApp: false }, { _id: firmB, name: "Other", enableWhatsApp: false }]);
    const product = { _id: new ObjectId(), firmId: firmA, name: "Split AC", modelNo: "X1", warranty: 12, companyId: new ObjectId() };
    await db.collection("products").insertOne(product);
    await db.collection("companies").insertOne({ _id: product.companyId, firmId: firmA, name: "Acme" });

    const act = (u: any) => ({ id: u._id.toString(), role: u.role, firmId: u.firmId.toString(), name: u.name });
    const good = (n: string) => `${PUBLIC_URL_BASE}/onsite/${n}.jpg`;
    const photos3 = [{ kind: "serial", url: good("s") }, { kind: "product", url: good("p") }, { kind: "issue", url: good("i") }];
    const inbox = async (u: any) => (await db.collection("notifications").find({ recipientUserId: u._id }).sort({ createdAt: 1 }).toArray()).map((n) => n.title as string);
    const get = async (id: string) => db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) }) as any;
    const stock = async (id: string) => db.collection("replacementStock").findOne({ _id: new ObjectId(id) }) as any;
    const stockBySerial = async (serial: string) => db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: serial }) as any;
    const setOtp = (id: string) => db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 15 * 60_000), generatedAt: new Date(), attempts: 0, resendCount: 1 } } });
    const addStock = async (serial: string, over: any = {}) => {
        const r = await db.collection("replacementStock").insertOne({
            firmId: firmA, productId: product._id, productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: serial,
            status: "available", addedAt: new Date(), addedByUserId: admin._id, currentChallanId: null, ...over,
        });
        return r.insertedId.toString();
    };

    const PHONE = "9876543210";
    const mkJob = async (serial: string, opts: { phone?: string; warranty?: boolean; checkIn?: boolean } = {}) => {
        const created = await os.createOnSiteRequest(act(emp), {
            customerDetails: { name: "Rahul", phone: opts.phone ?? PHONE, address: "12 Main St" },
            productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" },
        });
        const id = created.id.toString();
        await os.assignEngineerToOnSiteRequest(id, act(admin), engA._id.toString());
        if (opts.checkIn !== false) await os.checkInOnSiteRequest(id, act(engA), { photos: photos3 });
        if (opts.warranty !== false && opts.checkIn !== false) await parts.assessOnSiteWarranty(id, act(engA), { saleDate: day(60), warrantyMonths: 12, invoiceUrl: good("inv"), exclusions: [] });
        return id;
    };
    const dReq = { reason: "Compressor seized, board burnt: not repairable", photos: [good("dead1"), good("dead2")] };

    // ------------------------------------------------------------------ requesting
    const job = await mkJob("DEAD-1");
    const noWarrantyJob = await mkJob("DEAD-X", { warranty: false });
    check("escalation is gone", (os as any).escalateOnSiteRequestToRma === undefined);
    check("the office can't request a DOA", await throwsWith(() => doaSvc.requestOnSiteDoa(job, act(emp), dReq), /Only the assigned engineer/));
    check("another engineer can't", await throwsWith(() => doaSvc.requestOnSiteDoa(job, act(engB), dReq), /not assigned to you/));
    check("the warranty must be checked first", await throwsWith(() => doaSvc.requestOnSiteDoa(noWarrantyJob, act(engA), dReq), /Check the warranty first/));
    check("a reason is required", await throwsWith(() => doaSvc.requestOnSiteDoa(job, act(engA), { ...dReq, reason: " " }), /Explain why/));
    check("photos are required", await throwsWith(() => doaSvc.requestOnSiteDoa(job, act(engA), { ...dReq, photos: [] }), /at least one photo/));
    check("foreign photo URLs are refused", await throwsWith(() => doaSvc.requestOnSiteDoa(job, act(engA), { ...dReq, photos: ["https://evil.example/x.jpg"] }), /not uploaded through the app/));
    check("a refused request leaves the job alone", (await get(job)).status === "work_in_progress" && !(await get(job)).doaRequests?.length);

    const outJob = await mkJob("DEAD-OUT");
    await parts.assessOnSiteWarranty(outJob, act(engA), { saleDate: day(60), warrantyMonths: 12, invoiceUrl: good("inv"), exclusions: ["water_damage"], evidencePhotos: [good("w")] });
    check("an out-of-warranty product can't be DOA'd", await throwsWith(() => doaSvc.requestOnSiteDoa(outJob, act(engA), dReq), /out of warranty/));
    await parts.overrideOnSiteWarranty(outJob, act(admin), { decision: "in_warranty", reason: "Goodwill" });
    const outDoa = await doaSvc.requestOnSiteDoa(outJob, act(engA), dReq);
    check("…unless the office overrides the warranty decision", (await get(outJob)).status === "doa" && !!outDoa.id);
    await doaSvc.cancelOnSiteDoa(outJob, outDoa.id, act(engA), {});

    const r1 = await doaSvc.requestOnSiteDoa(job, act(engA), { ...dReq, notes: "customer present" });
    let t = await get(job);
    check("DOA requested: ticket is in 'doa', request recorded with the faulty serial", t.status === "doa" && t.doaRequests.length === 1 && t.doaRequests[0].status === "requested" && t.doaRequests[0].faultySerialNumber === "DEAD-1" && t.doaRequests[0].photos.length === 2 && t.doaRequests[0].reason.includes("seized"));
    check("…logged on the ticket", t.logs.some((l: any) => l.status === "doa" && /DOA requested/.test(l.notes)));
    check("…the office is told, the engineer isn't", (await inbox(admin)).includes("DOA: replacement unit requested") && !(await inbox(engA)).includes("DOA: replacement unit requested"));
    check("a second DOA while one is open is refused", await throwsWith(() => doaSvc.requestOnSiteDoa(job, act(engA), dReq), /already open/));
    check("the engineer can't move a DOA job around", await throwsWith(() => os.updateOnSiteStatus(job, act(engA), "on_hold" as any, "x", "x"), /DOA request is open/));
    check("nobody can set 'doa' by hand", await throwsWith(() => os.updateOnSiteStatus(job, act(admin), "doa" as any), /cannot be set/) && await throwsWith(() => os.updateOnSiteStatus(noWarrantyJob, act(engA), "doa" as any), /Request DOA/));
    check("no part can be requested during a DOA", await throwsWith(() => parts.createPartRequest(job, act(engA), { items: [{ name: "PCB", quantity: 1 }] }), /Start work/));
    check("the engineer can't be swapped during a DOA", await throwsWith(() => os.assignEngineerToOnSiteRequest(job, act(admin), engB._id.toString()), /DOA request is open/));
    check("can't close while the DOA waits for approval", await throwsWith(() => os.closeOnSiteRequest(job, act(admin), {}), /waiting for the office to approve/) && await throwsWith(() => os.closeOnSiteRequest(job, act(engA), { otp: "123456" }), /waiting for the office to approve/));
    check("no OTP is sent for it either", await throwsWith(() => os.generateAndSendClosureOtp(job, act(engA)), /hasn't approved the DOA/));

    // ------------------------------------------------------------------ rejecting / withdrawing
    check("the engineer can't reject", await throwsWith(() => doaSvc.rejectOnSiteDoa(job, r1.id, act(engA), { reason: "no" }), /Only the office/));
    check("a rejection needs a reason", await throwsWith(() => doaSvc.rejectOnSiteDoa(job, r1.id, act(admin), {}), /reason/));
    check("a made-up DOA id is refused", await throwsWith(() => doaSvc.rejectOnSiteDoa(job, new ObjectId().toString(), act(admin), { reason: "no" }), /wasn't found/));
    await doaSvc.rejectOnSiteDoa(job, r1.id, act(admin), { reason: "Try changing the PCB first" });
    t = await get(job);
    check("rejected: back to work, reason kept, engineer told", t.status === "work_in_progress" && t.doaRequests[0].status === "rejected" && t.doaRequests[0].rejectReason === "Try changing the PCB first" && (await inbox(engA)).includes("DOA rejected"));
    check("a rejected DOA can't be approved", await throwsWith(() => doaSvc.approveOnSiteDoa(job, r1.id, act(admin), { serialNumber: "N-1", productName: "Split AC" }), /can't be approved/));

    const r2 = await doaSvc.requestOnSiteDoa(job, act(engA), dReq);
    check("the engineer can ask again after a rejection", (await get(job)).status === "doa" && (await get(job)).doaRequests.length === 2);
    await doaSvc.cancelOnSiteDoa(job, r2.id, act(engA), {});
    t = await get(job);
    check("the engineer can withdraw before approval; the office is told", t.status === "work_in_progress" && t.doaRequests[1].status === "cancelled" && (await inbox(admin)).includes("DOA request cancelled"));

    // office moves the job while a DOA waits
    const r3 = await doaSvc.requestOnSiteDoa(job, act(engA), dReq);
    await os.updateOnSiteStatus(job, act(admin), "on_hold" as any, "x", "waiting");
    t = await get(job);
    check("the office moving a DOA job calls the DOA off", t.status === "on_hold" && t.doaRequests[2].status === "cancelled" && t.doaRequests[2]._id.toString() === r3.id);
    await os.updateOnSiteStatus(job, act(admin), "work_in_progress" as any);

    // ------------------------------------------------------------------ approving
    const r4 = await doaSvc.requestOnSiteDoa(job, act(engA), dReq);
    const unit1 = await addStock("NEW-1");
    const unit2 = await addStock("NEW-2");
    const brokenUnit = await addStock("BROKEN-1", { status: "unrepaired" });
    const awayUnit = await addStock("AWAY-1", { currentChallanId: new ObjectId() });
    const foreignUnit = (await db.collection("replacementStock").insertOne({ firmId: firmB, productId: product._id, productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: "FOREIGN-1", status: "available", addedAt: new Date(), addedByUserId: adminB._id, currentChallanId: null })).insertedId.toString();

    const options = await doaSvc.listDoaStockOptions(job, act(admin));
    const optionSerials = options.options.map((o) => o.serialNumber).sort();
    check("the office sees only available units of its own firm, matching products first", optionSerials.join() === "NEW-1,NEW-2" && options.options.every((o) => o.suggested));
    check("the engineer can't see or approve", await throwsWith(() => doaSvc.listDoaStockOptions(job, act(engA)), /Only the office/) && await throwsWith(() => doaSvc.approveOnSiteDoa(job, r4.id, act(engA), { stockItemId: unit1 }), /Only the office/));
    for (const [label, id] of [["a faulty unit", brokenUnit], ["a unit away at a service center", awayUnit], ["another firm's unit", foreignUnit]] as const) {
        check(`${label} can't be handed out`, await throwsWith(() => doaSvc.approveOnSiteDoa(job, r4.id, act(admin), { stockItemId: id }), /isn't available any more/));
    }
    check("a junk stock id is refused", await throwsWith(() => doaSvc.approveOnSiteDoa(job, r4.id, act(admin), { stockItemId: "nope" }), /Choose a unit from stock/));
    check("the unit can't have the faulty unit's serial", await (async () => {
        const same = await addStock("DEAD-1-COPY");
        await db.collection("replacementStock").updateOne({ _id: new ObjectId(same) }, { $set: { serialNumber: "dead-1" } });
        const ok = await throwsWith(() => doaSvc.approveOnSiteDoa(job, r4.id, act(admin), { stockItemId: same }), /same serial number/);
        return ok && (await stock(same)).status === "available";
    })());
    check("a unit already in stock can't be typed in by hand", await throwsWith(() => doaSvc.approveOnSiteDoa(job, r4.id, act(admin), { serialNumber: "new-1", productName: "Split AC" }), /already in your replacement stock/));
    check("a typed-in unit needs a serial and a name", await throwsWith(() => doaSvc.approveOnSiteDoa(job, r4.id, act(admin), { productName: "Split AC" }), /Choose a unit from stock/) && await throwsWith(() => doaSvc.approveOnSiteDoa(job, r4.id, act(admin), { serialNumber: "Z-1" }), /product name/));
    check("nothing changed by the refused approvals", (await get(job)).doaRequests[3].status === "requested" && (await stock(unit1)).status === "available");

    // two jobs, one unit, at the same moment
    const jobB = await mkJob("DEAD-B");
    const rB = await doaSvc.requestOnSiteDoa(jobB, act(engA), dReq);
    const race = await Promise.allSettled([
        doaSvc.approveOnSiteDoa(job, r4.id, act(admin), { stockItemId: unit1 }),
        doaSvc.approveOnSiteDoa(jobB, rB.id, act(admin), { stockItemId: unit1 }),
    ]);
    check("two approvals of the same unit: exactly one wins", race.filter((x) => x.status === "fulfilled").length === 1 && race.filter((x) => x.status === "rejected").length === 1);
    const winner = race[0].status === "fulfilled" ? job : jobB;
    const loser = winner === job ? jobB : job;
    const winnerDoa = winner === job ? r4.id : rB.id;
    const loserDoa = winner === job ? rB.id : r4.id;
    let u1 = await stock(unit1);
    check("the winner's unit is set aside for its ticket", u1.status === "used" && u1.usedInOnSiteRequestId.toString() === winner && u1.originalSerialNumber === (winner === job ? "DEAD-1" : "DEAD-B") && u1.usedByCustomerName === "Rahul");
    check("the loser is still waiting", (await get(loser)).status === "doa" && (await get(loser)).doaRequests.at(-1).status === "requested");
    const wt = await get(winner);
    check("the winner's DOA is approved with the unit's details; engineer told", wt.status === "doa" && wt.doaRequests.at(-1).status === "approved" && wt.doaRequests.at(-1).replacement.serialNumber === "NEW-1" && wt.doaRequests.at(-1).replacement.stockItemId.toString() === unit1 && (await inbox(engA)).includes("DOA approved: hand over the new unit"));
    check("the same unit can't go to the other job later either", await throwsWith(() => doaSvc.approveOnSiteDoa(loser, loserDoa, act(admin), { stockItemId: unit1 }), /isn't available any more/));
    check("the engineer can't withdraw an approved DOA", await throwsWith(() => doaSvc.cancelOnSiteDoa(winner, winnerDoa, act(engA), {}), /already approved/));

    // office cancels the approved DOA: the unit goes back on the shelf
    check("cancelling by the office needs a reason", await throwsWith(() => doaSvc.cancelOnSiteDoa(winner, winnerDoa, act(admin), {}), /reason/));
    await doaSvc.cancelOnSiteDoa(winner, winnerDoa, act(admin), { reason: "Customer changed mind" });
    u1 = await stock(unit1);
    check("cancelled: unit is back in stock, ticket back at work", u1.status === "available" && !u1.usedInOnSiteRequestId && !u1.originalSerialNumber && (await get(winner)).status === "work_in_progress" && (await get(winner)).doaRequests.at(-1).status === "cancelled");

    // the loser is cleaned up, and a cancelled ticket releases a reserved unit
    await doaSvc.rejectOnSiteDoa(loser, loserDoa, act(admin), { reason: "Not now" });
    const rJ2 = await doaSvc.requestOnSiteDoa(winner, act(engA), dReq);
    await doaSvc.approveOnSiteDoa(winner, rJ2.id, act(admin), { stockItemId: unit2, notes: "box sealed" });
    check("approved from stock again", (await stock(unit2)).status === "used");
    await os.updateOnSiteStatus(winner, act(admin), "cancelled" as any, "customer cancelled");
    check("cancelling the ticket frees the reserved unit and calls the DOA off", (await stock(unit2)).status === "available" && (await get(winner)).status === "cancelled" && (await get(winner)).doaRequests.at(-1).status === "cancelled");

    // ------------------------------------------------------------------ the full journey: request → approve → hand over → close
    const jobC = await mkJob("DEAD-C");
    const rC = await doaSvc.requestOnSiteDoa(jobC, act(engA), { ...dReq, faultySerialNumber: "DEAD-C" });
    await doaSvc.approveOnSiteDoa(jobC, rC.id, act(admin), { stockItemId: unit1 });
    check("can't close a DOA job without an OTP request", await throwsWith(() => os.closeOnSiteRequest(jobC, act(engA), { otp: "123456" }), /No OTP requested/));
    await setOtp(jobC);
    check("a wrong OTP is refused", await throwsWith(() => os.closeOnSiteRequest(jobC, act(engA), { otp: "000000" }), /Invalid OTP/));
    check("a DOA can't be charged for", await throwsWith(() => os.closeOnSiteRequest(jobC, act(engA), { otp: "123456", serviceCharge: 500 }), /free of charge/));
    uploaded.length = 0;
    const closedRes = await os.closeOnSiteRequest(jobC, act(engA), { otp: "123456" });
    const tc = await get(jobC);
    check("closed with the customer's OTP; no damaged-items or payment needed", closedRes.success === true && tc.status === "closed" && tc.pendingOtp === null);
    check("billing is nil", tc.billing.amountDue === 0 && tc.payment === null && tc.closureDetails.serviceCharge === 0);
    check("outcome is 'doa_replaced' with the whole product as the damaged item", tc.closureDetails.visitOutcome === "doa_replaced" && tc.closureDetails.damagedItems[0].name === "Split AC" && /NEW-1/.test(tc.closureDetails.replacedParts) && /NEW-1/.test(tc.closureDetails.resolutionSummary));
    const dc = tc.doaRequests[0];
    check("the DOA is marked delivered, by the engineer", dc.status === "delivered" && !!dc.deliveredAt && dc.deliveredByUserId.toString() === engA._id.toString());
    const faulty = await stockBySerial("DEAD-C");
    check("the dead unit is stocked as faulty ('unrepaired'), linked to the ticket", faulty?.status === "unrepaired" && faulty.faultyFromOnSiteRequestId.toString() === jobC && faulty.productName === "Split AC" && faulty.companyName === "Acme" && dc.faultyUnitStocked === true);
    const reship = await stockSvc.getReshippableReplacementStock(firmA.toString());
    check("…so it can be sent to the service center on a challan", (reship as any[]).some((i) => i.serialNumber === "DEAD-C"));
    const stockRows = await stockSvc.getAllReplacementStockForFirm(firmA.toString());
    check("stock list shows where each unit went / came from", stockRows.find((r) => r.serialNumber === "NEW-1")?.usedInOnSite === tc.ticketId && stockRows.find((r) => r.serialNumber === "DEAD-C")?.faultyFromOnSite === tc.ticketId);
    check("the handed-over unit stays 'used'", (await stock(unit1)).status === "used");
    const fsr = uploaded.find((u) => u.name.includes("fsr"));
    check("the customer's FSR mentions the replacement and no charge", !!fsr && /NEW-1/.test(fsr.text) && /DEAD-C/.test(fsr.text) && /replaced under warranty/.test(fsr.text), fsr ? "" : "no FSR captured");
    check("the office sees it as closed; the closure is told to the office", (await inbox(admin)).some((x) => /^Ticket closed by/.test(x)));
    check("a closed job can't get another DOA", await throwsWith(() => doaSvc.requestOnSiteDoa(jobC, act(engA), dReq), /Start work/));

    // the office (firm admin) closes a DOA job directly, without an OTP
    const jobD = await mkJob("DEAD-D");
    const rD = await doaSvc.requestOnSiteDoa(jobD, act(engA), dReq);
    await doaSvc.approveOnSiteDoa(jobD, rD.id, act(admin), { serialNumber: "SHIPPED-9", productName: "Split AC", modelNo: "X1", notes: "sent by the manufacturer" });
    await os.closeOnSiteRequest(jobD, act(admin), {});
    const td = await get(jobD);
    check("a unit that isn't in stock can be handed over; the admin can close without OTP", td.status === "closed" && td.doaRequests[0].status === "delivered" && td.doaRequests[0].replacement.serialNumber === "SHIPPED-9" && td.doaRequests[0].replacement.stockItemId === null && td.closureDetails.closureOtpUsed === "FIRM_ADMIN_BYPASS");
    check("…and that hand-typed serial can't be promised to a second ticket", await (async () => {
        const jobE = await mkJob("DEAD-E");
        const rE = await doaSvc.requestOnSiteDoa(jobE, act(engA), dReq);
        return throwsWith(() => doaSvc.approveOnSiteDoa(jobE, rE.id, act(admin), { serialNumber: "shipped-9", productName: "Split AC" }), /already assigned to ticket/);
    })());

    // ------------------------------------------------------------------ serial history and warranty carry-over
    // (1) a unit replaced in a DOA, now with the same customer
    const sale = td.warranty.saleDate; // what the engineer confirmed from the invoice on the DOA ticket
    const hist = await history.getSerialHistory(firmA.toString(), "SHIPPED-9", { customerPhone: PHONE });
    check("history: the replaced unit's DOA ticket is listed", hist.records.some((r) => r.kind === "on_site" && r.reference === td.ticketId) && hist.replacement?.source === "on_site" && hist.replacement.replacedSerial === "DEAD-D" && hist.replacement.sameCustomer === true && hist.previousSerials.includes("DEAD-D"));
    check("history: carry-over is the ORIGINAL purchase, not today", !!hist.carryOver && iso(hist.carryOver.originalPurchaseDate) === iso(sale) && hist.carryOver.reference === td.ticketId && hist.carryOver.replacedSerialNumber === "DEAD-D");
    const stranger = await history.getSerialHistory(firmA.toString(), "SHIPPED-9", { customerPhone: "9123456780" });
    check("a different customer sees the history but inherits no warranty", stranger.carryOver === null && stranger.replacement?.sameCustomer === false && stranger.records.length > 0);
    const noPhone = await history.getSerialHistory(firmA.toString(), "SHIPPED-9");
    check("without a customer phone nothing is inherited", noPhone.carryOver === null);
    check("a serial the system has never seen has no history", (await history.getSerialHistory(firmA.toString(), "NEVER-SEEN", { customerPhone: PHONE })).records.length === 0);
    check("another firm sees nothing", (await history.getSerialHistory(firmB.toString(), "SHIPPED-9", { customerPhone: PHONE })).records.length === 0);

    // (2) a new call for the replaced unit: purchase date is locked to the original
    const callRes = await os.createOnSiteRequest(act(emp), {
        customerDetails: { name: "Rahul", phone: "+91 98765 43210", address: "12 Main St" },
        productDetails: { name: "Split AC", model: "X1", serialNumber: "shipped-9", problemDescription: "Noise" },
        billingDetails: { billingDate: day(2) },
    });
    const call = await get(callRes.id.toString());
    check("new call for the replaced serial: carry-over saved, purchase date forced to the original", !!call.warrantyCarryOver && iso(call.warrantyCarryOver.originalPurchaseDate) === iso(sale) && iso(call.billingDetails.billingDate) === iso(sale));
    const callStranger = await os.createOnSiteRequest(act(emp), {
        customerDetails: { name: "Someone Else", phone: "9123456780", address: "9 Other St" },
        productDetails: { name: "Split AC", model: "X1", serialNumber: "SHIPPED-9", problemDescription: "Noise" },
        billingDetails: { billingDate: day(2) },
    });
    const cs = await get(callStranger.id.toString());
    check("the same unit for another customer starts fresh (their own date)", !cs.warrantyCarryOver && iso(cs.billingDetails.billingDate) === day(2));

    // (3) the engineer's warranty check uses the carried-over date, whatever is typed
    const callId = callRes.id.toString();
    await os.assignEngineerToOnSiteRequest(callId, act(admin), engA._id.toString());
    await os.checkInOnSiteRequest(callId, act(engA), { photos: photos3 });
    const w = await parts.assessOnSiteWarranty(callId, act(engA), { saleDate: day(1), warrantyMonths: 12, noInvoice: true, exclusions: [] });
    const wt2 = (await get(callId)).warranty;
    check("warranty counts from the original purchase; typed date and 'no invoice' are ignored", iso(wt2.saleDate) === iso(sale) && wt2.noInvoice === false && w.decision === "in_warranty" && !w.reasons.includes("no_invoice"));
    const strangerId = callStranger.id.toString();
    await os.assignEngineerToOnSiteRequest(strangerId, act(admin), engA._id.toString());
    await os.checkInOnSiteRequest(strangerId, act(engA), { photos: photos3 });
    check("another customer still has to show an invoice", await throwsWith(() => parts.assessOnSiteWarranty(strangerId, act(engA), { saleDate: day(2), warrantyMonths: 12, exclusions: [] }), /photo of the invoice/));

    // (4) editing the ticket re-checks the carry-over
    await os.updateOnSiteRequestDetails(strangerId, act(admin), {
        customerDetails: { name: "Rahul", phone: PHONE, address: "12 Main St" },
        productDetails: { name: "Split AC", model: "X1", serialNumber: "SHIPPED-9", problemDescription: "Noise" },
        billingDetails: { billingDate: day(2) },
    });
    const edited = await get(strangerId);
    check("editing the phone to the real owner applies the carry-over", !!edited.warrantyCarryOver && iso(edited.billingDetails.billingDate) === iso(sale));
    await os.updateOnSiteRequestDetails(strangerId, act(admin), {
        customerDetails: { name: "Someone Else", phone: "9123456780", address: "9 Other St" },
        productDetails: { name: "Split AC", model: "X1", serialNumber: "SHIPPED-9", problemDescription: "Noise" },
        billingDetails: { billingDate: day(2) },
    });
    check("…and editing it away removes it", (await get(strangerId)).warrantyCarryOver === null);

    // (5) a chain: DOA twice, the original purchase date still wins
    const jobF = await mkJob("SHIPPED-9");
    const rF = await doaSvc.requestOnSiteDoa(jobF, act(engA), dReq);
    await doaSvc.approveOnSiteDoa(jobF, rF.id, act(admin), { serialNumber: "SHIPPED-10", productName: "Split AC" });
    await os.closeOnSiteRequest(jobF, act(admin), {});
    const chain = await history.getSerialHistory(firmA.toString(), "SHIPPED-10", { customerPhone: PHONE });
    const jobFt = await get(jobF);
    check("two DOAs deep: still the very first purchase date", !!chain.carryOver && iso(chain.carryOver.originalPurchaseDate) === iso(sale) && chain.previousSerials.join() === "SHIPPED-9,DEAD-D" && chain.replacement?.replacedSerial === "SHIPPED-9");
    check("…and the chain records both tickets", chain.records.filter((r) => r.kind === "on_site").length >= 2 && jobFt.status === "closed");

    // (6) an RMA same-day replacement feeds the same logic, and so does a DOA into an RMA lookup
    const contact = { _id: new ObjectId(), firmId: firmA, name: "Meena", phone: "9811122233" };
    await db.collection("contacts").insertOne(contact);
    const rmaTime = new Date(Date.now() - 20 * 86_400_000);
    await db.collection("serviceRequests").insertOne({
        _id: new ObjectId(), firmId: firmA, contactId: contact._id, rmaCode: "2026-RMA001", status: "closed", createdAt: rmaTime, updatedAt: rmaTime,
        servicedProducts: [{ productId: product._id, productName: "Split AC", modelNo: "X1", items: [{ serialNumber: "RMA-OLD", problemDescription: "dead", purchaseDate: new Date(`${day(300)}T00:00:00Z`), status: "same_day_replacement" }] }],
        statusUpdates: [{ _id: new ObjectId(), status: "same_day_replacement", updatedAt: rmaTime, details: { item: "RMA-OLD", replacements: [{ oldSerial: "RMA-OLD", newSerial: "RMA-NEW" }] } }],
    });
    const viaRma = await history.getSerialHistory(firmA.toString(), "RMA-NEW", { customerPhone: "98111 22233" });
    check("a unit issued by an RMA also carries its original purchase date into an on-site call", !!viaRma.carryOver && iso(viaRma.carryOver.originalPurchaseDate) === day(300) && viaRma.carryOver.reference === "2026-RMA001" && viaRma.records.some((r) => r.kind === "rma"));
    const viaRmaCall = await os.createOnSiteRequest(act(emp), { customerDetails: { name: "Meena", phone: "9811122233", address: "5 Lane" }, productDetails: { name: "Split AC", model: "X1", serialNumber: "RMA-NEW", problemDescription: "Noise" } });
    check("…and the new call gets it", iso((await get(viaRmaCall.id.toString())).billingDetails.billingDate) === day(300));
    const rmaLookup = await lineage.findReplacementLineage(firmA.toString(), "SHIPPED-10", contact._id.toString());
    check("the RMA side's lineage lookup sees the on-site hops too, but not for a different customer", rmaLookup.history.length === 2 && rmaLookup.history.every((h) => h.source === "on_site") && rmaLookup.sameCustomer === null);
    const rmaLookupOwn = await lineage.findReplacementLineage(firmA.toString(), "SHIPPED-10", undefined, { customerPhone: PHONE });
    check("…and matches the owner by phone", rmaLookupOwn.sameCustomer?.source === "on_site" && iso(rmaLookupOwn.sameCustomer.originalPurchaseDate) === iso(sale));

    // ------------------------------------------------------------------ resend notification has no 'escalated' event
    check("resend-notification only knows created / assigned / closed", await throwsWith(() => os.resendOnSiteWhatsAppNotification(jobC, act(admin), "escalated" as any), /WhatsApp messages are disabled|Failed to send/));

    // ------------------------------------------------------------------ isolation
    check("nothing leaked to another firm", (await db.collection("notifications").find({ recipientUserId: adminB._id }).toArray()).length === 0);
    check("an OnSiteFlowError is what the user-facing problems throw", await (async () => { try { await doaSvc.requestOnSiteDoa(job, act(engA), dReq); return false; } catch (e) { return e instanceof OnSiteFlowError; } })());

    await db.dropDatabase();
    console.log(failures === 0 ? "\nAll on-site DOA, serial history and warranty carry-over checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
