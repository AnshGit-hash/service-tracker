/**
 * Scenario check for the richer on-site ticket creation (service type, priority,
 * site details, purchase/warranty info, assign-while-creating, duplicate
 * warning, save-to-contacts), run against a THROWAWAY local MongoDB:
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=onsite_create \
 *     npx tsx scripts/check-onsite-create.ts
 *
 * The native `canvas` module (PDF generation) isn't needed here, so it is stubbed.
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
const throwsWith = async (fn: () => Promise<unknown> | unknown, re: RegExp) => { try { await fn(); return false; } catch (e: any) { return re.test(e?.message ?? ""); } };

async function main() {
    const { connectToDatabase } = await import("../lib/mongodb");
    const os = await import("../lib/services/onSiteRequest.service");
    const t = await import("../lib/utils/on-site-ticket");
    const phone = await import("../lib/utils/phone");
    const { PUBLIC_URL_BASE } = await import("../lib/services/upload.service");
    const { db } = await connectToDatabase();
    await db.dropDatabase();

    // ---- pure validation
    const x = (b: any) => t.cleanTicketExtras(b, PUBLIC_URL_BASE);
    const d = x({});
    check("an old-style body gets repair / normal / no category", d.serviceType === "repair" && d.priority === "normal" && d.issueCategory === "" && Object.keys(d.siteDetails).length === 0 && d.warrantyMonths === null && d.invoiceUrl === "");
    check("valid extras are kept", (() => { const e = x({ serviceType: "amc", priority: "urgent", issueCategory: "noise_or_leak" }); return e.serviceType === "amc" && e.priority === "urgent" && e.issueCategory === "noise_or_leak"; })());
    check("unknown service type refused", await throwsWith(() => x({ serviceType: "installation" }), /valid service type/));
    check("unknown priority refused", await throwsWith(() => x({ priority: "asap" }), /valid priority/));
    check("unknown issue category refused", await throwsWith(() => x({ issueCategory: "haunted" }), /valid issue category/));
    check("site details: kept and trimmed", (() => { const s = t.cleanSiteDetails({ landmark: "  Near the temple ", mapLink: "https://maps.example/x?q=1", contactName: "Sita", contactPhone: "98765 43210", preferredTimeSlot: "morning" }); return s.landmark === "Near the temple" && s.mapLink === "https://maps.example/x?q=1" && s.contactName === "Sita" && s.preferredTimeSlot === "morning"; })());
    check("site details: empty stays empty", Object.keys(t.cleanSiteDetails({ landmark: "  ", mapLink: "" })).length === 0);
    check("site details: map link must be http(s)", await throwsWith(() => t.cleanSiteDetails({ mapLink: "javascript:alert(1)" }), /http/));
    check("site details: map link with spaces refused", await throwsWith(() => t.cleanSiteDetails({ mapLink: "https://a b" }), /http/));
    check("site details: bad contact number refused", await throwsWith(() => t.cleanSiteDetails({ contactPhone: "123" }), /10-digit on-site contact/));
    check("site details: unknown time slot refused", await throwsWith(() => t.cleanSiteDetails({ preferredTimeSlot: "midnight" }), /time slot/));
    check("site details: over-long landmark refused", await throwsWith(() => t.cleanSiteDetails({ landmark: "x".repeat(201) }), /too long/));

    const now = new Date("2026-09-20T10:00:00Z");
    check("purchase date: ordinary date ok", t.cleanPurchaseDate("2025-03-01", now)?.getUTCFullYear() === 2025);
    check("purchase date: blank is none", t.cleanPurchaseDate("", now) === null && t.cleanPurchaseDate(null, now) === null);
    check("purchase date: today ok", t.cleanPurchaseDate("2026-09-20", now) !== null);
    check("purchase date: future refused", await throwsWith(() => t.cleanPurchaseDate("2026-12-01", now), /future/));
    check("purchase date: 40 years ago refused", await throwsWith(() => t.cleanPurchaseDate("1985-01-01", now), /too far back/));
    check("purchase date: garbage refused", await throwsWith(() => t.cleanPurchaseDate("soon", now), /not a valid date/));
    check("warranty months: 0, 12, 120 ok; blank none", t.cleanWarrantyMonths(0) === 0 && t.cleanWarrantyMonths("12") === 12 && t.cleanWarrantyMonths(120) === 120 && t.cleanWarrantyMonths("") === null);
    check("warranty months: 1.5, -1, 121, abc refused", (await Promise.all([1.5, -1, 121, "abc"].map((v) => throwsWith(() => t.cleanWarrantyMonths(v), /whole number/)))).every(Boolean));
    check("invoice from our storage ok", x({ billingDetails: { invoiceUrl: `${PUBLIC_URL_BASE}/onsite/inv.jpg` } }).invoiceUrl.endsWith("inv.jpg"));
    check("invoice from elsewhere refused", await throwsWith(() => x({ billingDetails: { invoiceUrl: "https://evil.example/x.jpg" } }), /not uploaded through the app/));

    const eid = new ObjectId().toString();
    check("assignment: none when no engineer", t.cleanAssignment({}) === null && t.cleanAssignment(null) === null && t.cleanAssignment({ expectedVisitAt: "2026-09-21" }) === null);
    check("assignment: valid", (() => { const a = t.cleanAssignment({ engineerId: eid, expectedVisitAt: "2026-09-21T09:00:00", notes: " ring twice " }, now); return a?.engineerId === eid && a.expectedVisitAt instanceof Date && a.notes === "ring twice"; })());
    check("assignment: engineer id must look like an id", await throwsWith(() => t.cleanAssignment({ engineerId: "abc" }), /valid engineer/));
    check("assignment: visit last week refused", await throwsWith(() => t.cleanAssignment({ engineerId: eid, expectedVisitAt: "2026-09-10T09:00:00" }, now), /in the past/));
    check("assignment: a slot earlier today is fine", t.cleanAssignment({ engineerId: eid, expectedVisitAt: "2026-09-20T09:00:00Z" }, now) !== null);
    check("assignment: bad date refused", await throwsWith(() => t.cleanAssignment({ engineerId: eid, expectedVisitAt: "tomorrow-ish" }, now), /not a valid date/));
    check("visit time from date + slot", t.visitTimeFor("2026-09-21", "afternoon") === "2026-09-21T12:00:00" && t.visitTimeFor("2026-09-21", "") === "2026-09-21T09:00:00" && t.visitTimeFor("2026-09-21", "evening") === "2026-09-21T16:00:00");
    check("phone helpers", phone.isValidPhone10("+91 98765-43210") && phone.isValidPhone10("09876543210") && !phone.isValidPhone10("12345") && phone.localPhoneDigits("+919876543210") === "9876543210");

    // ---- seed a firm (WhatsApp off), a second firm, people
    const firmA = new ObjectId(), firmB = new ObjectId();
    const mk = (role: string, name: string, phoneNo: string, firm = firmA, status = "active") => ({ _id: new ObjectId(), role, name, phone: phoneNo, email: `${name}@x.test`, status, firmId: firm, area: "N", pincode: "110001" });
    const admin = mk("firmAdmin", "admin", "9000000001"), emp = mk("employee", "emp", "9000000002"), engA = mk("engineer", "engA", "9000000003"), engOff = mk("engineer", "engOff", "9000000005", firmA, "inactive"), engOther = mk("engineer", "engOther", "9000000006", firmB), adminB = mk("firmAdmin", "adminB", "9000000007", firmB);
    await db.collection("users").insertMany([admin, emp, engA, engOff, engOther, adminB]);
    await db.collection("firms").insertMany([{ _id: firmA, name: "Firm", enableWhatsApp: false }, { _id: firmB, name: "Other", enableWhatsApp: false }]);
    const act = (u: any) => ({ id: u._id.toString(), role: u.role, firmId: u.firmId.toString(), name: u.name });
    const inbox = async (u: any) => (await db.collection("notifications").find({ recipientUserId: u._id }).toArray()).map((n) => n.title);
    const get = (id: any) => db.collection("onSiteRequests").findOne({ _id: id }) as Promise<any>;
    const base = (over: any = {}) => ({ customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", problemDescription: "Not cooling" }, ...over });

    // ---- old-style creation still works and gets the defaults
    const plain = await os.createOnSiteRequest(act(emp), base());
    const plainDoc = await get(plain.id);
    check("plain ticket: open, repair, normal, no site details", plainDoc.status === "open" && plainDoc.serviceType === "repair" && plainDoc.priority === "normal" && plainDoc.issueCategory === "" && Object.keys(plainDoc.siteDetails).length === 0);
    check("plain ticket: nothing assigned, no billing extras", !plain.assigned && plainDoc.assignedEngineerId === null && plainDoc.billingDetails.warrantyMonths === undefined && plainDoc.billingDetails.invoiceUrl === undefined);
    check("plain ticket: admin told 'New on-site ticket'", (await inbox(admin)).includes("New on-site ticket"));

    // ---- a full ticket
    const full = await os.createOnSiteRequest(act(emp), base({
        serviceType: "maintenance", priority: "urgent", issueCategory: "noise_or_leak",
        siteDetails: { landmark: "Blue gate", mapLink: "https://maps.example/abc", contactName: "Sita", contactPhone: "9811111111", preferredTimeSlot: "afternoon" },
        billingDetails: { billerName: "Shop", billingDate: "2025-06-01", warrantyMonths: 24, invoiceUrl: `${PUBLIC_URL_BASE}/onsite/inv1.jpg` },
    }));
    const fullDoc = await get(full.id);
    check("full ticket: everything stored", fullDoc.serviceType === "maintenance" && fullDoc.priority === "urgent" && fullDoc.issueCategory === "noise_or_leak" && fullDoc.siteDetails.landmark === "Blue gate" && fullDoc.siteDetails.preferredTimeSlot === "afternoon");
    check("full ticket: purchase date, warranty months and invoice stored", fullDoc.billingDetails.billingDate instanceof Date && fullDoc.billingDetails.billingDate.getUTCFullYear() === 2025 && fullDoc.billingDetails.warrantyMonths === 24 && fullDoc.billingDetails.invoiceUrl.endsWith("inv1.jpg"));
    check("urgent ticket: admin told 'Urgent on-site ticket'", (await inbox(admin)).includes("Urgent on-site ticket"));
    check("zero warranty months is kept (not treated as blank)", (await get((await os.createOnSiteRequest(act(emp), base({ billingDetails: { warrantyMonths: 0 } }))).id)).billingDetails.warrantyMonths === 0);

    // ---- validation failures save nothing
    const count = () => db.collection("onSiteRequests").countDocuments();
    const before = await count();
    check("bad service type: refused, nothing saved", await throwsWith(() => os.createOnSiteRequest(act(emp), base({ serviceType: "x" })), /service type/) && await count() === before);
    check("future purchase date: refused, nothing saved", await throwsWith(() => os.createOnSiteRequest(act(emp), base({ billingDetails: { billingDate: "2999-01-01" } })), /future/) && await count() === before);
    check("foreign invoice: refused, nothing saved", await throwsWith(() => os.createOnSiteRequest(act(emp), base({ billingDetails: { invoiceUrl: "https://evil.example/i.jpg" } })), /not uploaded/) && await count() === before);
    check("still requires customer, product and issue", await throwsWith(() => os.createOnSiteRequest(act(emp), { customerDetails: { name: "x", phone: "9876543210" }, productDetails: {} }), /required/));

    // ---- assign while creating
    const soon = new Date(Date.now() + 86400000).toISOString();
    const withEng = await os.createOnSiteRequest(act(emp), base({ priority: "urgent", assignment: { engineerId: engA._id.toString(), expectedVisitAt: soon, notes: "Call first" } }));
    const withEngDoc = await get(withEng.id);
    check("assign at creation: assigned, engineer set, visit time and note stored", withEng.assigned === true && !withEng.assignmentError && withEngDoc.status === "assigned" && withEngDoc.assignedEngineerId.toString() === engA._id.toString() && withEngDoc.assignmentDetails.assignmentNotes === "Call first" && withEngDoc.assignmentDetails.expectedVisitAt instanceof Date);
    check("assign at creation: log shows created then assigned", withEngDoc.logs.length === 2 && withEngDoc.logs[0].status === "open" && withEngDoc.logs[1].status === "assigned");
    check("assign at creation: engineer told it is urgent", (await inbox(engA)).includes("Urgent job assigned to you"));
    check("assign at creation: creator (emp) is not notified of their own action", !(await inbox(emp)).some((n) => /assigned/i.test(n)));
    const before2 = await count();
    check("inactive engineer: refused, nothing saved", await throwsWith(() => os.createOnSiteRequest(act(emp), base({ assignment: { engineerId: engOff._id.toString() } })), /Invalid engineer/) && await count() === before2);
    check("another firm's engineer: refused, nothing saved", await throwsWith(() => os.createOnSiteRequest(act(emp), base({ assignment: { engineerId: engOther._id.toString() } })), /Invalid engineer/) && await count() === before2);
    check("an engineer can't assign while creating", await throwsWith(() => os.createOnSiteRequest(act(engA), base({ assignment: { engineerId: engA._id.toString() } })), /Only the office/) && await count() === before2);
    check("an engineer may still create without assigning", (await os.createOnSiteRequest(act(engA), base())).ticketId.length > 0);
    check("assignment without an engineer is ignored", (await os.createOnSiteRequest(act(emp), base({ assignment: { expectedVisitAt: soon } }))).assigned === false);

    // ---- messaging the customer
    const quiet = await os.createOnSiteRequest(act(emp), base({ notifyCustomer: false }));
    check("notifyCustomer:false says so and sends nothing", quiet.notificationSent === false && /not messaged/i.test(quiet.notificationReason ?? ""));
    const loud = await os.createOnSiteRequest(act(emp), base());
    check("default: reason is the firm's WhatsApp being off", /disabled/i.test(loud.notificationReason ?? ""));

    // ---- save to contacts
    const contacts = () => db.collection("contacts").find({ firmId: firmA }).toArray();
    await os.createOnSiteRequest(act(emp), base({ customerDetails: { name: "Meera", phone: "9822222222", address: "5 Lake Rd" }, saveContact: true }));
    let cs = await contacts();
    check("save contact: new customer added", cs.length === 1 && cs[0].name === "Meera" && cs[0].type === "customer" && cs[0].address === "5 Lake Rd");
    await os.createOnSiteRequest(act(emp), base({ customerDetails: { name: "Meera", phone: "+91 98222-22222", address: "5 Lake Rd" }, saveContact: true }));
    cs = await contacts();
    check("save contact: same number in another spelling is not added twice", cs.length === 1);
    await os.createOnSiteRequest(act(emp), base({ customerDetails: { name: "Nobody", phone: "9833333333", address: "x" } }));
    check("save contact: off by default", (await contacts()).length === 1);

    // ---- duplicates
    const dupA = await os.createOnSiteRequest(act(emp), base({ customerDetails: { name: "Dup", phone: "98 7654 3999", address: "a" }, productDetails: { name: "Fridge", serialNumber: "SN-ABC-1", problemDescription: "x" } }));
    const dupClosed = await os.createOnSiteRequest(act(emp), base({ customerDetails: { name: "Dup2", phone: "9876543999", address: "a" }, productDetails: { name: "Fridge", serialNumber: "SN-ABC-1", problemDescription: "x" } }));
    await db.collection("onSiteRequests").updateOne({ _id: dupClosed.id }, { $set: { status: "closed" } });
    await os.createOnSiteRequest({ ...act(adminB) }, base({ customerDetails: { name: "Other firm", phone: "9876543999", address: "a" } }));
    const dups = await os.findOpenDuplicates(act(emp), { phone: "+91-9876543999", serial: "sn-abc-1" });
    check("duplicates: found by phone in another spelling and by serial ignoring case", dups.length === 1 && dups[0].ticketId === dupA.ticketId && dups[0].matchedOn.includes("phone") && dups[0].matchedOn.includes("serial"));
    check("duplicates: closed tickets and other firms' tickets are not listed", !dups.some((r) => r.customerName === "Dup2" || r.customerName === "Other firm"));
    check("duplicates: serial only", (await os.findOpenDuplicates(act(emp), { serial: "SN-ABC-1" })).length === 1);
    check("duplicates: phone only, matched on phone", (await os.findOpenDuplicates(act(emp), { phone: "9876543999" }))[0]?.matchedOn.join() === "phone");
    check("duplicates: nothing typed / too short → nothing", (await os.findOpenDuplicates(act(emp), {})).length === 0 && (await os.findOpenDuplicates(act(emp), { phone: "12345", serial: "ab" })).length === 0);
    check("duplicates: the ticket being edited is excluded", (await os.findOpenDuplicates(act(emp), { phone: "9876543999", excludeId: dupA.id.toString() })).length === 0);
    check("duplicates: serial characters are not treated as a pattern", (await os.findOpenDuplicates(act(emp), { serial: "SN-.*" })).length === 0);

    // ---- editing keeps what it wasn't told about
    await os.updateOnSiteRequestDetails(full.id.toString(), act(emp), { customerDetails: { name: "Rahul K", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", problemDescription: "Louder now" }, billingDetails: { billerName: "Shop", billingDate: "2025-06-01" } });
    let e = await get(full.id);
    check("edit from an older client: new fields and invoice untouched", e.priority === "urgent" && e.serviceType === "maintenance" && e.siteDetails.landmark === "Blue gate" && e.billingDetails.warrantyMonths === 24 && e.billingDetails.invoiceUrl.endsWith("inv1.jpg") && e.customerDetails.name === "Rahul K" && e.productDetails.problemDescription === "Louder now");
    // an even older client that sends no billingDetails at all
    await os.updateOnSiteRequestDetails(full.id.toString(), act(emp), { customerDetails: { name: "Rahul K", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", problemDescription: "Louder still" } });
    e = await get(full.id);
    check("edit with no billingDetails at all: biller, purchase date, warranty and invoice all kept", e.billingDetails.billerName === "Shop" && e.billingDetails.billingDate instanceof Date && e.billingDetails.billingDate.getUTCFullYear() === 2025 && e.billingDetails.warrantyMonths === 24 && e.billingDetails.invoiceUrl.endsWith("inv1.jpg") && e.productDetails.problemDescription === "Louder still");
    await os.updateOnSiteRequestDetails(full.id.toString(), act(emp), { customerDetails: { name: "Rahul K", phone: "9876543210", address: "12 Main St" }, productDetails: { name: "Split AC", problemDescription: "Louder now" }, priority: "normal", serviceType: "repair", issueCategory: "", siteDetails: { landmark: "Red gate" }, billingDetails: { billerName: "Shop", billingDate: "2025-06-01", warrantyMonths: 12, invoiceUrl: "" } });
    e = await get(full.id);
    check("edit that sends them: updated, site details replaced, invoice cleared", e.priority === "normal" && e.serviceType === "repair" && e.issueCategory === "" && e.siteDetails.landmark === "Red gate" && e.siteDetails.contactName === undefined && e.billingDetails.warrantyMonths === 12 && e.billingDetails.invoiceUrl === "");
    check("edit: log names the new fields that changed", (e.logs.at(-1).metadata.editedFields as string[]).includes("priority") && (e.logs.at(-1).metadata.editedFields as string[]).includes("siteDetails"));
    check("edit: a bad value is refused and changes nothing", await throwsWith(() => os.updateOnSiteRequestDetails(full.id.toString(), act(emp), { customerDetails: { name: "Z", phone: "9876543210", address: "a" }, productDetails: { name: "Z", problemDescription: "z" }, priority: "asap" }), /valid priority/) && (await get(full.id)).customerDetails.name === "Rahul K");

    // ---- the form's lists
    const opts = await os.getOnSiteCreateOptions(act(emp));
    check("options: lists and WhatsApp state", opts.serviceTypes.length === 4 && opts.priorities.length === 2 && opts.issueCategories.length === 6 && opts.timeSlots.length === 4 && opts.whatsappEnabled === false && /disabled/i.test(opts.whatsappNote) && opts.firmName === "Firm");
    await db.collection("firms").updateOne({ _id: firmA }, { $set: { enableWhatsApp: true } });
    check("options: WhatsApp on", (await os.getOnSiteCreateOptions(act(emp))).whatsappEnabled === true);
}

main().then(() => { console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`); process.exit(failures === 0 ? 0 : 1); }).catch((e) => { console.error(e); process.exit(1); });
