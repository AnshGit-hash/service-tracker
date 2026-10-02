/**
 * Scenario check for per-recipient notifications, run against a THROWAWAY
 * MongoDB (never point MONGODB_URI at real data; it wipes the database).
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=notif_check \
 *     npx tsx scripts/check-notifications.ts
 */
import { ObjectId } from "mongodb";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(uri)) {
    console.error("Refusing to run: MONGODB_URI must be a local mongod (this script wipes the database).");
    process.exit(2);
}

let failures = 0;
function check(name: string, ok: boolean, extra = "") {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${extra}`}`);
    if (!ok) failures++;
}

async function main() {
    const { connectToDatabase } = await import("../lib/mongodb");
    const events = await import("../lib/services/notification-events");
    const svc = await import("../lib/services/notification.service");
    const { db } = await connectToDatabase();
    await db.dropDatabase();

    const id = () => new ObjectId();
    const firmA = id(), firmB = id();
    const user = (role: string, name: string, phone: string, firmId: ObjectId | null) => ({ _id: id(), role, name, phone, email: `${name}@x.test`, status: "active", firmId });
    const adminA = user("firmAdmin", "adminA", "9000000001", firmA);
    const adminA2 = user("firmAdmin", "adminA2", "9000000011", firmA);
    const adminB = user("firmAdmin", "adminB", "9000000002", firmB);
    const empA = user("employee", "empA", "9000000003", firmA);
    const empA2 = user("employee", "empA2", "9000000004", firmA);
    const engA = user("engineer", "engA", "9000000005", firmA);
    const engA2 = user("engineer", "engA2", "9000000015", firmA);
    // Stored in a different format from the contact's number on purpose.
    const cust = user("customer", "cust", "+91 98765-43210", null);
    const cust2 = user("customer", "cust2", "9111111111", null);
    const centre = user("service-center", "centre", "9222222222", null);
    const master = user("masterAdmin", "master", "9333333333", null);
    const inactiveEmp = { ...user("employee", "gone", "9000000006", firmA), status: "inactive" };
    await db.collection("users").insertMany([adminA, adminA2, adminB, empA, empA2, engA, engA2, cust, cust2, centre, master, inactiveEmp]);

    const contact = { _id: id(), firmId: firmA, name: "Rahul", phone: "9876543210" };
    await db.collection("contacts").insertOne(contact);
    const contactUnknown = { _id: id(), firmId: firmA, name: "Nobody", phone: "9555555555" };
    await db.collection("contacts").insertOne(contactUnknown);
    const centreContact = { _id: id(), firmId: firmA, name: "Centre", phone: "+91 92222 22222" };
    await db.collection("service_contacts").insertOne(centreContact);

    const rma = { _id: id(), rmaCode: "2026-ABC123", firmId: firmA, createdByUserId: empA._id as ObjectId, contactId: contact._id };
    const inbox = async (u: { _id: ObjectId; role: string; firmId: ObjectId | null }) => {
        const r = await svc.listNotifications({ id: u._id.toString(), role: u.role as any, firmId: u.firmId?.toString() ?? null }, {});
        return r.notifications;
    };
    const titles = async (u: any) => (await inbox(u)).map((n) => n.title ?? n.message);

    // ---- RMA created: only the customer whose phone matches (despite formatting)
    await events.notifyRmaCreated(rma, empA._id.toString(), "Laptop");
    check("RMA created → the matching customer", (await titles(cust)).includes("Your repair was logged"));
    check("RMA created → not another customer", (await inbox(cust2)).length === 0);
    check("RMA created → not firm staff", (await inbox(adminA)).length === 0 && (await inbox(empA)).length === 0 && (await inbox(adminB)).length === 0);
    await events.notifyRmaCreated(rma, empA._id.toString(), "Laptop");
    check("RMA created twice → still one (dedupe)", (await inbox(cust)).length === 1);

    // ---- RMA ready for pickup, done by empA2: customer + creator + firm admins, not the actor, not firm B
    await events.notifyRmaStatusChange(rma, empA2._id.toString(), "back_from_service", { detail: "Laptop · SN1" });
    check("ready → customer told", (await titles(cust)).includes("Your repair is ready for pickup"));
    check("ready → RMA creator told", (await titles(empA)).includes("Ready for pickup — call the customer"));
    check("ready → both firm admins told", (await titles(adminA)).length === 1 && (await titles(adminA2)).length === 1);
    check("ready → actor not told", (await inbox(empA2)).length === 0);
    check("ready → other firm's admin not told", (await inbox(adminB)).length === 0);
    check("ready → other customer not told", (await inbox(cust2)).length === 0);
    check("ready → engineer/centre/master not told", (await inbox(engA)).length + (await inbox(centre)).length + (await inbox(master)).length === 0);

    // ---- internal move with notifyCustomer=false (challan dispatch): customer stays quiet
    const before = (await inbox(cust)).length;
    await events.notifyRmaStatusChange(rma, adminA._id.toString(), "gone_for_service", { detail: "SN1", notifyCustomer: false });
    check("notifyCustomer=false → customer not told", (await inbox(cust)).length === before);
    check("gone_for_service → staff not spammed", (await inbox(empA)).length === 1);

    // ---- RMA whose customer has no account: nobody outside the firm, no error
    const rma2 = { ...rma, _id: id(), contactId: contactUnknown._id, createdByUserId: adminA._id as ObjectId };
    await events.notifyRmaStatusChange(rma2, empA._id.toString(), "closed");
    check("customer without an account → no customer notification", (await inbox(cust)).length === before && (await inbox(cust2)).length === 0);
    check("closed by empA → admin(s) told, creator (adminA) told once", (await titles(adminA)).filter((t) => t === "A repair was delivered").length === 1);

    // ---- on-site
    const ticket = { _id: id(), firmId: firmA, ticketId: "OS-2026-0001", createdByUserId: empA._id as ObjectId, assignedEngineerId: null as ObjectId | null, customerDetails: { name: "Rahul" } };
    await events.notifyOnSiteCreated(ticket, empA._id.toString());
    check("on-site created → admins told", (await titles(adminA)).includes("New on-site ticket") && (await titles(adminA2)).includes("New on-site ticket"));
    check("on-site created → creator (actor) not told", !(await titles(empA)).includes("New on-site ticket"));
    check("on-site created → other firm not told", (await inbox(adminB)).length === 0);

    await events.notifyOnSiteAssigned(ticket, adminA._id.toString(), engA._id as ObjectId, "engA");
    check("assigned → that engineer gets the job", (await titles(engA)).includes("New job assigned to you"));
    check("assigned → another engineer does not", (await inbox(engA2)).length === 0);
    check("assigned → ticket creator hears who took it", (await titles(empA)).includes("Ticket assigned to engA"));
    check("assigned → actor (admin) not told", !(await titles(adminA)).some((t) => t.startsWith("Ticket assigned")));

    ticket.assignedEngineerId = engA._id as ObjectId;
    await events.notifyOnSiteStatus(ticket, { id: engA._id.toString(), role: "engineer" }, "engineer_en_route");
    check("engineer en route → creator told, engineer (actor) not", (await titles(empA)).includes("Ticket engineer is on the way") && !(await titles(engA)).includes("Ticket engineer is on the way"));
    check("engineer en route → admin not spammed", !(await titles(adminA)).includes("Ticket engineer is on the way"));
    await events.notifyOnSiteStatus(ticket, { id: engA._id.toString(), role: "engineer" }, "on_hold", "waiting for part");
    check("on hold → firm admin told", (await titles(adminA)).includes("Ticket put on hold"));
    await events.notifyOnSiteStatus(ticket, { id: adminA._id.toString(), role: "firmAdmin" }, "on_hold");
    check("office changes status → assigned engineer told", (await titles(engA)).filter((t) => t === "Ticket put on hold").length === 1);

    await events.notifyOnSiteClosed(ticket, engA._id.toString(), "engA");
    check("closed → creator + admin told, engineer (actor) not", (await titles(empA)).includes("Ticket closed by engA") && (await titles(adminA)).includes("Ticket closed by engA") && !(await titles(engA)).includes("Ticket closed by engA"));
    await events.notifyDoaRequested(ticket, engA._id.toString(), "SN-DEAD");
    check("DOA requested → admin told, engineer (actor) not", (await titles(adminA)).includes("DOA: replacement unit requested") && !(await titles(engA)).includes("DOA: replacement unit requested"));
    await events.notifyDoaApproved(ticket, adminA._id.toString(), "SN-NEW");
    check("DOA approved → the engineer learns which unit to hand over", (await titles(engA)).includes("DOA approved: hand over the new unit"));
    await events.notifyDoaDeclined(ticket, { id: adminA._id.toString(), role: "firmAdmin" }, "DOA rejected", "Repairable");
    check("DOA rejected by the office → engineer told", (await titles(engA)).includes("DOA rejected"));
    await events.notifyDoaDeclined(ticket, { id: engA._id.toString(), role: "engineer" }, "DOA request cancelled");
    check("DOA withdrawn by the engineer → admin told", (await titles(adminA)).includes("DOA request cancelled"));

    // ---- challan → the addressed service centre only
    await events.notifyChallanSent({ _id: id(), firmId: firmA, challanNumber: "TC-1", serviceCenterId: centreContact._id, items: [1, 2] }, adminA._id.toString());
    check("challan sent → the addressed centre (phone in another format)", (await titles(centre)).includes("A shipment is on its way to you"));
    check("challan sent → nobody else outside the firm", (await inbox(cust2)).length === 0 && (await inbox(adminB)).length === 0);

    // ---- service centre activity → firm side
    await events.notifyServiceCentreActivity(rma, centre._id.toString(), "Service centre accepted an item", "SN1");
    check("centre accepted → creator and admins told, centre (actor) not", (await titles(empA)).includes("Service centre accepted an item") && !(await titles(centre)).includes("Service centre accepted an item"));

    // ---- platform
    await events.notifyInquiryReceived({ _id: id(), name: "Acme", firmName: "Acme Co", type: "registration_request" });
    check("inquiry → master admin only", (await titles(master)).includes("New registration inquiry") && (await inbox(adminA)).every((n) => n.title !== "New registration inquiry"));
    const created = await events.notifyFirmFromPlatform(firmA, master._id.toString(), "Please pay", "payment_reminder");
    check("platform notice → firm A's admins, not firm B", created === 2 && (await titles(adminA2)).includes("Payment reminder") && !(await titles(adminB)).includes("Payment reminder"));
    check("platform notice to a firm with no admin → 0", (await events.notifyFirmFromPlatform(id(), master._id.toString(), "x")) === 0);

    // ---- inactive users never get anything
    check("inactive employee gets nothing", (await inbox(inactiveEmp)).length === 0);

    // ---- inbox isolation + read state
    const empAViewer = { id: empA._id.toString(), role: "employee" as const, firmId: firmA.toString() };
    const adminAViewer = { id: adminA._id.toString(), role: "firmAdmin" as const, firmId: firmA.toString() };
    const adminBViewer = { id: adminB._id.toString(), role: "firmAdmin" as const, firmId: firmB.toString() };
    const mine = (await inbox(empA))[0];
    check("someone else can't mark my notification read", (await svc.markNotificationRead(adminAViewer, mine._id!.toString())) === false);
    check("…and it stays unread", (await inbox(empA))[0].isRead === false);
    check("a different firm's admin can't either", (await svc.markNotificationRead(adminBViewer, mine._id!.toString())) === false);
    const unreadBefore = await svc.countUnread(empAViewer);
    check("I can mark mine read", (await svc.markNotificationRead(empAViewer, mine._id!.toString())) === true && (await svc.countUnread(empAViewer)) === unreadBefore - 1);
    check("read state is per person (admin's copy of similar event unaffected)", (await svc.countUnread(adminAViewer)) > 0);
    const adminA2Viewer = { id: adminA2._id.toString(), role: "firmAdmin" as const, firmId: firmA.toString() };
    const a2Unread = await svc.countUnread(adminA2Viewer);
    await svc.markAllNotificationsRead(adminAViewer);
    check("mark all read → only mine", (await svc.countUnread(adminAViewer)) === 0 && (await svc.countUnread(adminA2Viewer)) === a2Unread && a2Unread > 0);

    // ---- legacy firm-wide docs: firm admin of that firm only
    await db.collection("notifications").insertOne({ firmId: firmA, message: "On-site ticket OS-2025-0009 closed by Old.", type: "system_alert", isRead: false, createdAt: new Date() });
    check("legacy firm-wide → firm A admin sees it", (await titles(adminA)).some((t) => t.includes("OS-2025-0009")));
    check("legacy firm-wide → employee of same firm does not", !(await titles(empA)).some((t) => t.includes("OS-2025-0009")));
    check("legacy firm-wide → other firm's admin does not", !(await titles(adminB)).some((t) => t.includes("OS-2025-0009")));

    // ---- paging
    const page1 = await svc.listNotifications(adminAViewer, { limit: 3 });
    const page2 = await svc.listNotifications(adminAViewer, { limit: 3, before: page1.notifications[2].createdAt.toISOString() });
    check("paging returns hasMore and older items", page1.notifications.length === 3 && page1.hasMore === true && page2.notifications.every((n) => n.createdAt < page1.notifications[2].createdAt));

    await db.dropDatabase();
    console.log(failures === 0 ? "\nAll notification checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
