/**
 * Scenario check for the on-site warranty check and part-request loop, run
 * against a THROWAWAY local MongoDB:
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=onsite_parts \
 *     npx tsx scripts/check-onsite-parts.ts
 */
import Module from "module";
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: any[]) {
    if (request === "canvas") return { createCanvas: () => ({ getContext: () => ({}) }) };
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
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : null);

async function main() {
    const w = await import("../lib/utils/on-site-warranty");
    const { connectToDatabase } = await import("../lib/mongodb");
    const os = await import("../lib/services/onSiteRequest.service");
    const parts = await import("../lib/services/onSiteParts.service");
    const { PUBLIC_URL_BASE } = await import("../lib/services/upload.service");

    // ------------------------------------------------------------------ pure rules
    const a = (o: Partial<Parameters<typeof w.assessWarranty>[0]>, now = d("2026-09-20")) => w.assessWarranty({ exclusions: [], noInvoice: false, ...o }, now);
    let r = a({ saleDate: d("2026-01-10"), warrantyMonths: 12 });
    check("in warranty within the period", r.decision === "in_warranty" && r.reasons.length === 0 && iso(r.expiresOn) === "2027-01-10");
    r = a({ saleDate: d("2025-01-10"), warrantyMonths: 12 });
    check("out of warranty once the period is over", r.decision === "out_of_warranty" && r.reasons.join() === "expired" && iso(r.expiresOn) === "2026-01-10");
    check("still in warranty on the expiry day", a({ saleDate: d("2026-01-10"), warrantyMonths: 12 }, d("2027-01-10")).decision === "in_warranty");
    check("out of warranty the day after", a({ saleDate: d("2026-01-10"), warrantyMonths: 12 }, d("2027-01-11")).decision === "out_of_warranty");
    check("31 Jan + 1 month lands on the last day of February", iso(a({ saleDate: d("2026-01-31"), warrantyMonths: 1 }).expiresOn) === "2026-02-28");
    check("leap-year February", iso(a({ saleDate: d("2023-02-28"), warrantyMonths: 12 }).expiresOn) === "2024-02-28" && iso(w.addMonthsUtc(d("2024-01-31"), 1)) === "2024-02-29");
    check("month arithmetic across years (Nov + 3)", iso(w.addMonthsUtc(d("2025-11-15"), 3)) === "2026-02-15");
    for (const e of ["water_damage", "physical_damage", "high_voltage"] as const) {
        r = a({ saleDate: d("2026-08-01"), warrantyMonths: 24, exclusions: [e] });
        check(`${e} → out of warranty even within the period`, r.decision === "out_of_warranty" && r.reasons.join() === e);
    }
    r = a({ saleDate: d("2024-01-01"), warrantyMonths: 12, exclusions: ["water_damage", "high_voltage", "water_damage"] });
    check("several reasons are all listed, once each", r.reasons.join() === "water_damage,high_voltage,expired");
    r = a({ noInvoice: true });
    check("no invoice → out of warranty (needs no date)", r.decision === "out_of_warranty" && r.reasons.join() === "no_invoice" && r.expiresOn === null);
    check("no invoice but a date is given: expiry is still worked out", iso(a({ noInvoice: true, saleDate: d("2026-01-10"), warrantyMonths: 12 }).expiresOn) === "2027-01-10");
    check("invoice needs a sale date and months", await throwsWith(async () => a({ warrantyMonths: 12 }), /sale date and the warranty period/) && await throwsWith(async () => a({ saleDate: d("2026-01-10") }), /sale date and the warranty period/));
    check("sale date in the future is refused", await throwsWith(async () => a({ saleDate: d("2026-09-21"), warrantyMonths: 12 }), /future/));
    check("sale date today is fine", a({ saleDate: d("2026-09-20"), warrantyMonths: 12 }).decision === "in_warranty");
    check("bad months are refused", (await Promise.all([-1, 1.5, 999].map((m) => throwsWith(async () => a({ saleDate: d("2026-01-10"), warrantyMonths: m }), /whole number of months/)))).every(Boolean));
    check("unknown warranty condition is refused", await throwsWith(async () => a({ saleDate: d("2026-01-10"), warrantyMonths: 12, exclusions: ["lightning" as any] }), /Unknown warranty condition/));
    check("zero-month warranty is out immediately after the sale day", a({ saleDate: d("2026-09-19"), warrantyMonths: 0 }).decision === "out_of_warranty" && a({ saleDate: d("2026-09-20"), warrantyMonths: 0 }).decision === "in_warranty");
    check("parseSaleDate: date-only and ISO forms, junk → null", iso(w.parseSaleDate("2026-03-05")) === "2026-03-05" && iso(w.parseSaleDate("2026-03-05T18:30:00.000Z")) === "2026-03-05" && w.parseSaleDate("nope") === null && w.parseSaleDate("") === null);
    check("amount to collect: in warranty → 0, out → parts + service", w.amountToCollect("in_warranty", 1500, 300) === 0 && w.amountToCollect("out_of_warranty", 1500, 300) === 1800 && w.amountToCollect("out_of_warranty", 10.1, 0.2) === 10.3);
    check("money input is validated", w.parseMoney("1500", "x") === 1500 && w.parseMoney(0, "x") === 0 && w.parseMoney("12.345", "x") === 12.35 && (await Promise.all([-1, "abc", "", null, undefined, NaN, 1e12].map((v) => throwsWith(async () => w.parseMoney(v, "Part cost"), /Part cost must be/)))).every(Boolean));
    check("the office's override wins", w.effectiveWarrantyDecision({ decision: "out_of_warranty", override: { decision: "in_warranty" } }) === "in_warranty" && w.effectiveWarrantyDecision({ decision: "in_warranty", override: null }) === "in_warranty" && w.effectiveWarrantyDecision(null) === null);

    // ------------------------------------------------------------------ the loop
    const { db } = await connectToDatabase();
    await db.dropDatabase();
    const firmA = new ObjectId(), firmB = new ObjectId();
    const mk = (role: string, name: string, phone: string, firmId = firmA) => ({ _id: new ObjectId(), role, name, phone, email: `${name}@x.test`, status: "active", firmId, area: "N", pincode: "110001" });
    const admin = mk("firmAdmin", "admin", "9000000001"), emp = mk("employee", "emp", "9000000002"), engA = mk("engineer", "engA", "9000000003"), engB = mk("engineer", "engB", "9000000004");
    const adminB = mk("firmAdmin", "adminB", "9000000005", firmB);
    await db.collection("users").insertMany([admin, emp, engA, engB, adminB]);
    await db.collection("firms").insertMany([{ _id: firmA, name: "Firm", enableWhatsApp: false }, { _id: firmB, name: "Other", enableWhatsApp: false }]);
    await db.collection("products").insertMany([{ firmId: firmA, name: "Split AC", modelNo: "X1", warranty: 12 }, { firmId: firmA, name: "Fridge", modelNo: "F9", warranty: 24 }, { firmId: firmB, name: "Split AC", modelNo: "X1", warranty: 99 }]);
    const act = (u: any) => ({ id: u._id.toString(), role: u.role, firmId: u.firmId.toString(), name: u.name });
    const good = (n: string) => `${PUBLIC_URL_BASE}/onsite/${n}.jpg`;
    const photos3 = [{ kind: "serial", url: good("s") }, { kind: "product", url: good("p") }, { kind: "issue", url: good("i") }];
    const inbox = async (u: any) => (await db.collection("notifications").find({ recipientUserId: u._id }).sort({ createdAt: 1 }).toArray()).map((n) => n.title as string);
    const get = async (id: string) => db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) }) as any;

    const mkJob = async (productName = "Split AC", model = "X1", checkIn = true) => {
        const created = await os.createOnSiteRequest(act(emp), { customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" }, productDetails: { name: productName, model, problemDescription: "Not cooling" } });
        const id = created.id.toString();
        await os.assignEngineerToOnSiteRequest(id, act(admin), engA._id.toString());
        if (checkIn) await os.checkInOnSiteRequest(id, act(engA), { photos: photos3 });
        return id;
    };
    const okWarranty = { saleDate: "2026-03-01", warrantyMonths: 12, invoiceUrl: good("inv"), exclusions: [] };
    const items = [{ name: "Compressor", quantity: 1 }, { name: "Capacitor 35uF", quantity: 2, notes: "spare" }];

    // suggested warranty months from the catalogue
    const list = (await os.getOnSiteRequestsForActor(act(engA))) as any[];
    const job = await mkJob();
    const listed = ((await os.getOnSiteRequestsForActor(act(engA))) as any[]).find((x) => x._id.toString() === job);
    check("suggested warranty months come from the firm's own catalogue", listed?.suggestedWarrantyMonths === 12 && list.length === 0);
    const other = await mkJob("Some Unlisted Thing", "", false);
    check("no catalogue match → no suggestion", ((await os.getOnSiteRequestsForActor(act(engA))) as any[]).find((x) => x._id.toString() === other)?.suggestedWarrantyMonths === null);
    check("matching by name alone works when the model differs", (await (async () => { const j = await mkJob("split ac", "ZZ", false); return ((await os.getOnSiteRequestsForActor(act(engA))) as any[]).find((x) => x._id.toString() === j)?.suggestedWarrantyMonths; })()) === 12);

    // --- warranty check: who / when / what
    check("warranty can't be checked before work starts", await throwsWith(() => parts.assessOnSiteWarranty(other, act(engA), okWarranty), /Start work/));
    check("office can't do the engineer's warranty check", await throwsWith(() => parts.assessOnSiteWarranty(job, act(emp), okWarranty), /Only the assigned engineer/));
    check("another engineer can't", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engB), okWarranty), /not assigned to you/));
    check("invoice photo is required (or 'no invoice')", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), { ...okWarranty, invoiceUrl: undefined }), /photo of the invoice/));
    check("a foreign invoice URL is refused", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), { ...okWarranty, invoiceUrl: "https://evil.example/x.jpg" }), /not uploaded through the app/));
    check("damage claimed → evidence photo required", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), { ...okWarranty, exclusions: ["water_damage"] }), /photo showing the damage/));
    check("evidence must be our own upload too", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), { ...okWarranty, exclusions: ["water_damage"], evidencePhotos: ["http://x/y.jpg"] }), /not uploaded through the app/));
    check("bad sale date / future date are refused", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), { ...okWarranty, saleDate: "not-a-date" }), /valid date/) && await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), { ...okWarranty, saleDate: "2999-01-01" }), /future/));
    check("nothing was saved by the refused attempts", !(await get(job)).warranty);

    // part request needs the warranty check first
    check("part request before the warranty check is refused", await throwsWith(() => parts.createPartRequest(job, act(engA), { items }), /Check the warranty first/));

    const res1 = await parts.assessOnSiteWarranty(job, act(engA), okWarranty);
    const t1 = await get(job);
    check("in-warranty assessment: decision worked out by the server", res1.decision === "in_warranty" && t1.warranty.decision === "in_warranty" && iso(t1.warranty.expiresOn) === "2027-03-01");
    check("the engineer can't just claim a decision", (await parts.assessOnSiteWarranty(job, act(engA), { ...okWarranty, decision: "in_warranty", exclusions: ["high_voltage"], evidencePhotos: [good("e")] }) as any).decision === "out_of_warranty");
    check("a re-check replaces the earlier one and is logged", (await get(job)).warranty.reasons.join() === "high_voltage" && (await get(job)).logs.filter((l: any) => l.metadata?.warranty).length === 2);
    await parts.assessOnSiteWarranty(job, act(engA), okWarranty); // back to in warranty
    const noInv = await parts.assessOnSiteWarranty(job, act(engA), { noInvoice: true, saleDate: "", warrantyMonths: "" });
    check("no invoice: out of warranty, no photo or date needed", noInv.decision === "out_of_warranty" && noInv.reasons.join() === "no_invoice");
    await parts.assessOnSiteWarranty(job, act(engA), okWarranty);

    // --- requesting a part
    check("office can't request parts", await throwsWith(() => parts.createPartRequest(job, act(emp), { items }), /Only the assigned engineer/));
    check("another engineer can't", await throwsWith(() => parts.createPartRequest(job, act(engB), { items }), /not assigned to you/));
    check("empty / bad items are refused", (await Promise.all([[], "x", [{ name: "", quantity: 1 }], [{ name: "Fan", quantity: 0 }], [{ name: "Fan", quantity: 1.5 }], [{ name: "Fan", quantity: 100 }], Array.from({ length: 21 }, () => ({ name: "Fan", quantity: 1 }))].map((bad) => throwsWith(() => parts.createPartRequest(job, act(engA), { items: bad }), /part|Part|List/)))).every(Boolean));
    check("part photos must be our own uploads", await throwsWith(() => parts.createPartRequest(job, act(engA), { items, photos: ["https://evil.example/p.jpg"] }), /not uploaded through the app/));
    check("still working after the refused attempts", (await get(job)).status === "work_in_progress" && !(await get(job)).partRequests?.length);

    const race = await Promise.allSettled([parts.createPartRequest(job, act(engA), { items, notes: "  urgent  ", photos: [good("pp")] }), parts.createPartRequest(job, act(engA), { items })]);
    const t2 = await get(job);
    check("double-tap: exactly one part request is created", race.filter((x) => x.status === "fulfilled").length === 1 && t2.partRequests.length === 1);
    const part = t2.partRequests[0], partId = part._id.toString();
    check("ticket waits for the part", t2.status === "awaiting_part" && part.status === "requested" && part.items.length === 2 && part.photos.length <= 1 && part.requestedByUserId.toString() === engA._id.toString());
    check("office (creator + admin) told; the engineer isn't", (await inbox(emp)).includes("Part requested") && (await inbox(admin)).includes("Part requested") && !(await inbox(engA)).includes("Part requested"));
    check("a second open request is refused", await throwsWith(() => parts.createPartRequest(job, act(engA), { items }), /already have a part request/));
    check("engineer can't change status while waiting", await throwsWith(() => os.updateOnSiteStatus(job, act(engA), "work_in_progress" as any), /waiting for a part/));
    check("engineer can't hold it either", await throwsWith(() => os.updateOnSiteStatus(job, act(engA), "on_hold" as any), /waiting for a part/));
    check("can't close while a part is outstanding", await throwsWith(() => os.closeOnSiteRequest(job, act(admin), { serviceCharge: 0 } as any), /waiting for a part/));
    check("the office can't set 'awaiting part' by hand", await throwsWith(() => os.updateOnSiteStatus(other, act(admin), "awaiting_part" as any), /engineer requests a part/));

    // --- the office prices it
    check("engineer can't price a part", await throwsWith(() => parts.quotePartRequest(job, partId, act(engA), { partsCost: 100 }), /Only the office/));
    check("another firm can't touch it", await throwsWith(() => parts.quotePartRequest(job, partId, act(adminB), { partsCost: 100 }), /not found|access denied/i));
    check("bad amounts are refused", (await Promise.all([{ partsCost: -5 }, { partsCost: "abc" }, {}, { partsCost: 100, serviceCharge: -1 }, { partsCost: 100, collectFromCustomer: "x" }].map((q) => throwsWith(() => parts.quotePartRequest(job, partId, act(emp), q), /must be an amount/)))).every(Boolean));
    check("unknown part id is refused", await throwsWith(() => parts.quotePartRequest(job, new ObjectId().toString(), act(emp), { partsCost: 100 }), /wasn't found/));
    check("can't send a part that isn't priced", await throwsWith(() => parts.dispatchPartRequest(job, partId, act(emp), {}), /Price the part before/));

    const q1 = await parts.quotePartRequest(job, partId, act(emp), { partsCost: 1500, serviceCharge: 300, notes: "OEM part" });
    check("in warranty: nothing to collect", q1.collectFromCustomer === 0 && q1.warrantyDecision === "in_warranty");
    check("engineer told what to collect (nothing, warranty)", (await inbox(engA)).some((t) => t.startsWith("Part approved: nothing to collect")));
    check("quote is stored with who and when", (await get(job)).partRequests[0].status === "quoted" && (await get(job)).partRequests[0].quote.partsCost === 1500 && !!(await get(job)).partRequests[0].quote.quotedAt);

    // warranty override
    check("engineer can't override the warranty", await throwsWith(() => parts.overrideOnSiteWarranty(job, act(engA), { decision: "out_of_warranty", reason: "no" }), /Only the office/));
    check("override needs a reason", await throwsWith(() => parts.overrideOnSiteWarranty(job, act(emp), { decision: "out_of_warranty", reason: "  " }), /reason/));
    check("override to the same decision is pointless", await throwsWith(() => parts.overrideOnSiteWarranty(job, act(emp), { decision: "in_warranty", reason: "same" }), /already the decision/));
    check("override needs a valid decision", await throwsWith(() => parts.overrideOnSiteWarranty(job, act(emp), { decision: "maybe", reason: "x y z" }), /Choose in warranty/));
    check("engineer can't re-check the warranty once a part is priced", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), okWarranty), /already priced a part/));
    await parts.overrideOnSiteWarranty(job, act(emp), { decision: "out_of_warranty", reason: "Customer admitted a power surge" });
    const t3 = await get(job);
    check("override recorded with reason, who and when", t3.warranty.override.decision === "out_of_warranty" && /power surge/.test(t3.warranty.override.reason) && t3.warranty.override.byUserId.toString() === emp._id.toString());
    check("the priced part follows the override (1500 + 300)", t3.partRequests[0].quote.collectFromCustomer === 1800 && t3.partRequests[0].quote.warrantyDecision === "out_of_warranty");
    check("engineer told the office declined the warranty", (await inbox(engA)).includes("Warranty declined by the office"));
    check("the engineer's own assessment is kept alongside", t3.warranty.decision === "in_warranty");
    check("engineer can't re-check after an override", await throwsWith(() => parts.assessOnSiteWarranty(job, act(engA), okWarranty), /already decided/));
    await parts.overrideOnSiteWarranty(job, act(admin), { decision: "in_warranty", reason: "Goodwill" });
    check("overriding back recalculates to 0", (await get(job)).partRequests[0].quote.collectFromCustomer === 0 && (await inbox(engA)).includes("Warranty approved by the office"));

    // manual amount survives an override
    const q2 = await parts.quotePartRequest(job, partId, act(emp), { partsCost: 1500, serviceCharge: 300, collectFromCustomer: 250 });
    check("the office can set its own amount (goodwill charge)", q2.collectFromCustomer === 250 && (await get(job)).partRequests[0].quote.manualAmount === true);
    await parts.overrideOnSiteWarranty(job, act(emp), { decision: "out_of_warranty", reason: "Re-checked the photos" });
    check("a typed amount is not overwritten by an override", (await get(job)).partRequests[0].quote.collectFromCustomer === 250);
    const q3 = await parts.quotePartRequest(job, partId, act(emp), { partsCost: 2000, serviceCharge: 500 });
    check("re-pricing without an amount uses the warranty rule again", q3.collectFromCustomer === 2500 && (await get(job)).partRequests[0].quote.manualAmount === false);

    // --- sending and receiving
    check("engineer can't mark it sent", await throwsWith(() => parts.dispatchPartRequest(job, partId, act(engA), {}), /Only the office/));
    check("bad expected date is refused", await throwsWith(() => parts.dispatchPartRequest(job, partId, act(emp), { expectedAt: "soon" }), /valid date/));
    await parts.dispatchPartRequest(job, partId, act(emp), { expectedAt: "2026-09-25", notes: "Courier XYZ" });
    check("part marked sent; engineer told", (await get(job)).partRequests[0].status === "sent" && (await inbox(engA)).includes("Your part has been sent"));
    check("can't send twice", await throwsWith(() => parts.dispatchPartRequest(job, partId, act(emp), {}), /can't be marked sent/));
    check("can't re-price once sent", await throwsWith(() => parts.quotePartRequest(job, partId, act(emp), { partsCost: 1 }), /can't be priced any more/));
    check("engineer can't withdraw a priced request", await throwsWith(() => parts.cancelPartRequest(job, partId, act(engA), { reason: "x" }), /already priced/));
    check("another engineer can't receive it", await throwsWith(() => parts.receivePartRequest(job, partId, act(engB)), /not assigned to you/));
    check("the office can't mark it received", await throwsWith(() => parts.receivePartRequest(job, partId, act(emp)), /Only the assigned engineer/));
    await parts.receivePartRequest(job, partId, act(engA));
    const t4 = await get(job);
    check("received: work resumes", t4.status === "work_in_progress" && t4.partRequests[0].status === "received" && !!t4.partRequests[0].receivedAt);
    check("office told the part arrived", (await inbox(admin)).includes("Part received, work resumed"));
    check("can't receive twice", await throwsWith(() => parts.receivePartRequest(job, partId, act(engA)), /already finished/));
    check("every step is in the job's log", ["Part requested", "Part priced", "Part sent", "Part received"].every((s) => t4.logs.some((l: any) => (l.notes || "").startsWith(s))));
    check("status changes work again after receiving", (await os.updateOnSiteStatus(job, act(engA), "on_hold" as any, "waiting", "waiting for the customer")) === true);
    await os.updateOnSiteStatus(job, act(engA), "work_in_progress" as any);

    // --- a second part request is fine once the first is done; the engineer can withdraw before pricing
    const r2 = await parts.createPartRequest(job, act(engA), { items: [{ name: "Fan motor", quantity: 1 }] });
    check("a second request after the first is received", (await get(job)).partRequests.length === 2 && (await get(job)).status === "awaiting_part");
    await parts.cancelPartRequest(job, r2.id, act(engA), { reason: "found one in the van" });
    check("engineer withdraws before pricing → work resumes; office told", (await get(job)).status === "work_in_progress" && (await get(job)).partRequests[1].status === "cancelled" && (await inbox(emp)).includes("Part request cancelled"));
    check("can't cancel twice", await throwsWith(() => parts.cancelPartRequest(job, r2.id, act(engA), {}), /already finished/));

    // --- the office cancels
    const r3 = await parts.createPartRequest(job, act(engA), { items: [{ name: "PCB", quantity: 1 }] });
    await parts.quotePartRequest(job, r3.id, act(emp), { partsCost: 900 });
    check("office cancel needs a reason", await throwsWith(() => parts.cancelPartRequest(job, r3.id, act(emp), {}), /reason/));
    const beforeCancel = (await inbox(engA)).filter((t) => t === "Part request cancelled").length;
    await parts.cancelPartRequest(job, r3.id, act(emp), { reason: "Part discontinued" });
    check("office cancels a priced request → work resumes; engineer told", (await get(job)).status === "work_in_progress" && (await inbox(engA)).filter((t) => t === "Part request cancelled").length === beforeCancel + 1);

    // --- 'received' straight from quoted (part arrived before the office pressed 'sent')
    const r4 = await parts.createPartRequest(job, act(engA), { items: [{ name: "Thermostat", quantity: 1 }] });
    await parts.quotePartRequest(job, r4.id, act(emp), { partsCost: 400 });
    await parts.receivePartRequest(job, r4.id, act(engA));
    check("a priced part can be received without the 'sent' click", (await get(job)).status === "work_in_progress" && (await get(job)).partRequests[3].status === "received");

    // --- the office moves a job that is waiting → the request is called off
    const r5 = await parts.createPartRequest(job, act(engA), { items: [{ name: "Sensor", quantity: 1 }] });
    await os.updateOnSiteStatus(job, act(admin), "work_in_progress" as any, "back to work");
    check("status changed by the office cancels the open request", (await get(job)).status === "work_in_progress" && (await get(job)).partRequests[4].status === "cancelled" && (await get(job)).partRequests[4]._id.toString() === r5.id);

    // --- a DOA requested while a part is awaited
    const r6 = await parts.createPartRequest(job, act(engA), { items: [{ name: "Board", quantity: 1 }] });
    const doaSvc = await import("../lib/services/onSiteDoa.service");
    check("an out-of-warranty job can't be DOA'd", await throwsWith(() => doaSvc.requestOnSiteDoa(job, act(engA), { reason: "Board burnt, unit beyond repair", photos: [good("d")], faultySerialNumber: "SN-DEAD" }), /out of warranty/));
    await parts.overrideOnSiteWarranty(job, act(admin), { decision: "in_warranty", reason: "Goodwill replacement" });
    await doaSvc.requestOnSiteDoa(job, act(engA), { reason: "Board burnt, unit beyond repair", photos: [good("d")], faultySerialNumber: "SN-DEAD" });
    check("a DOA request cancels the open part request", (await get(job)).partRequests[5].status === "cancelled" && (await get(job)).partRequests[5]._id.toString() === r6.id && (await get(job)).status === "doa");

    // --- job that never got a warranty check can still be worked (part requests are the only gate)
    const plain = await mkJob("Fridge", "F9", true);
    check("no warranty check → no part request, but the job is otherwise fine", await throwsWith(() => parts.createPartRequest(plain, act(engA), { items }), /Check the warranty first/) && (await get(plain)).status === "work_in_progress");
    // --- the firm's other data is untouched
    check("nothing leaked to another firm", (await inbox(adminB)).length === 0);

    await db.dropDatabase();
    console.log(failures === 0 ? "\nAll on-site warranty and part checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
