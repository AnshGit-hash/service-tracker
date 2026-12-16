import { ObjectId } from "mongodb";
import { FIRM_ADMIN_ROLES } from "@/lib/auth/roles";
import { isSingleFirm } from "@/lib/edition";
import { connectToDatabase } from "@/lib/mongodb";
import {
    activeFirmUserIds,
    branchManagerIds,
    firmAdminIds,
    masterAdminIds,
    notifyUsers,
    userIdsByPhone,
} from "@/lib/services/notification.service";

/**
 * Who hears about what. Each function here is called where the event happens
 * and decides the audience; notification.service.ts does the delivery.
 *
 * Rules of thumb:
 *  - the person who did the thing is never told about it (notifyUsers drops
 *    the actor);
 *  - a customer only hears about their own RMAs;
 *  - an engineer only hears about jobs assigned to them;
 *  - a service centre only hears about shipments addressed to it;
 *  - staff hear about what needs them (ready to hand back, closed, DOA requests),
 *    not every step.
 *
 * Everything is best effort and never throws.
 */

const s = (v: unknown) => String(v ?? "").trim();
const join = (...parts: unknown[]) => parts.map(s).filter(Boolean).join(" · ");

/* ------------------------------------------------------------------ */
/* RMA (repair) events                                                 */
/* ------------------------------------------------------------------ */

const customerTitle: Record<string, string> = {
    in_for_service: "Your repair was logged",
    gone_for_service: "Your item was sent to the service centre",
    in_house_repair: "Repair work has started",
    back_from_service: "Your repair is ready for pickup",
    same_day_replacement: "A replacement was issued",
    rejected_for_service: "Your repair was rejected",
    closed: "Your repair was delivered",
};

/** Statuses the firm's own staff need to act on. */
const staffTitle: Record<string, string> = {
    back_from_service: "Ready for pickup — call the customer",
    rejected_for_service: "A repair was rejected",
    closed: "A repair was delivered",
};

type RmaRef = {
    _id: ObjectId;
    rmaCode: string;
    firmId: ObjectId;
    createdByUserId?: ObjectId | null;
    contactId?: ObjectId | null;
};

async function contactOf(rma: RmaRef) {
    if (!rma.contactId) return null;
    const { db } = await connectToDatabase();
    return db.collection("contacts").findOne({ _id: rma.contactId }, { projection: { name: 1, phone: 1 } });
}

/** The firm's own people who look after an RMA: whoever logged it, and the firm admin(s). */
async function firmStaffFor(rma: RmaRef): Promise<ObjectId[]> {
    const creator = await activeFirmUserIds(rma.firmId, [rma.createdByUserId]);
    return [...creator, ...(await firmAdminIds(rma.firmId))];
}

/** A new RMA: tell the customer it was logged. */
export async function notifyRmaCreated(rma: RmaRef, actorId: string, productSummary = "") {
    try {
        const contact = await contactOf(rma);
        await notifyUsers({
            recipients: await userIdsByPhone(contact?.phone, "customer"),
            actorId,
            firmId: rma.firmId,
            kind: "rma",
            title: customerTitle.in_for_service,
            message: join(rma.rmaCode, productSummary),
            ref: rma._id.toString(),
            refLabel: rma.rmaCode,
            dedupeKey: `rma:${rma._id}:created`,
        });
    } catch (err) {
        console.error("notifyRmaCreated failed:", err);
    }
}

/**
 * An RMA item moved to a new status. [notifyCustomer] false means the firm
 * deliberately doesn't want the customer told (e.g. internal challan moves).
 */
export async function notifyRmaStatusChange(
    rma: RmaRef,
    actorId: string,
    status: string,
    opts: { detail?: string; notifyCustomer?: boolean } = {}
) {
    try {
        const message = join(rma.rmaCode, opts.detail);
        const common = { actorId, firmId: rma.firmId, kind: "rma" as const, message, ref: rma._id.toString(), refLabel: rma.rmaCode };

        if (opts.notifyCustomer !== false && customerTitle[status]) {
            const contact = await contactOf(rma);
            await notifyUsers({ ...common, recipients: await userIdsByPhone(contact?.phone, "customer"), title: customerTitle[status] });
        }

        if (staffTitle[status]) {
            const contact = await contactOf(rma);
            await notifyUsers({ ...common, recipients: await firmStaffFor(rma), title: staffTitle[status], message: join(rma.rmaCode, contact?.name, opts.detail) });
        }
    } catch (err) {
        console.error("notifyRmaStatusChange failed:", err);
    }
}

/** The RMA's details were revised and a new slip issued: tells the customer. */
export async function notifyRmaInfoUpdated(rma: { _id: ObjectId; rmaCode: string; firmId: ObjectId }, actorId: string, customerPhone: string) {
    try {
        await notifyUsers({
            recipients: await userIdsByPhone(customerPhone, "customer"),
            actorId,
            firmId: rma.firmId,
            kind: "rma",
            title: "Your RMA details were updated",
            message: rma.rmaCode,
            ref: rma._id.toString(),
            refLabel: rma.rmaCode,
        });
    } catch (err) {
        console.error("notifyRmaInfoUpdated failed:", err);
    }
}

/** A service centre accepted an item, or posted an update on one. Tells the firm. */
export async function notifyServiceCentreActivity(rma: RmaRef, actorId: string, title: string, detail?: string) {
    try {
        await notifyUsers({
            recipients: await firmStaffFor(rma),
            actorId,
            firmId: rma.firmId,
            kind: "rma",
            title,
            message: join(rma.rmaCode, detail),
            ref: rma._id.toString(),
            refLabel: rma.rmaCode,
        });
    } catch (err) {
        console.error("notifyServiceCentreActivity failed:", err);
    }
}

/* ------------------------------------------------------------------ */
/* Transport challans                                                  */
/* ------------------------------------------------------------------ */

/** A challan was dispatched: tell the service centre it's addressed to. */
export async function notifyChallanSent(
    challan: { _id: ObjectId; firmId: ObjectId; challanNumber: string; serviceCenterId: ObjectId; items: unknown[] },
    actorId: string
) {
    try {
        const { db } = await connectToDatabase();
        // The challan is addressed to one of the firm's saved service-centre contacts;
        // the centre's login is the service-centre user with that phone number.
        const contact = await db.collection("service_contacts").findOne({ _id: challan.serviceCenterId }, { projection: { phone: 1 } });
        const n = challan.items.length;
        await notifyUsers({
            recipients: await userIdsByPhone(contact?.phone, "service-center"),
            actorId,
            firmId: challan.firmId,
            kind: "challan",
            title: "A shipment is on its way to you",
            message: join(challan.challanNumber, `${n} ${n === 1 ? "item" : "items"}`),
            ref: challan._id.toString(),
            refLabel: challan.challanNumber,
            dedupeKey: `challan:${challan._id}:sent`,
        });
    } catch (err) {
        console.error("notifyChallanSent failed:", err);
    }
}

/* ------------------------------------------------------------------ */
/* On-site tickets                                                     */
/* ------------------------------------------------------------------ */

type OnSiteRef = {
    _id: ObjectId;
    firmId: ObjectId;
    ticketId: string;
    createdByUserId?: ObjectId | null;
    assignedEngineerId?: ObjectId | null;
    /** The on-site service center handling the ticket; its manager is part of the office for this ticket. */
    branchId?: ObjectId | null;
    customerDetails?: { name?: string; phone?: string; address?: string };
    priority?: string;
};

/** The customer on this ticket, as a user — same phone-match used for RMAs. */
function onsiteCustomer(t: OnSiteRef) {
    return userIdsByPhone(t.customerDetails?.phone, "customer");
}

async function ticketCreator(t: OnSiteRef) {
    return activeFirmUserIds(t.firmId, [t.createdByUserId]);
}

/** The firm admin(s), plus the manager of the service center the ticket belongs to. */
async function officeIds(t: OnSiteRef): Promise<ObjectId[]> {
    const admins = await firmAdminIds(t.firmId);
    return t.branchId ? [...admins, ...(await branchManagerIds(t.branchId))] : admins;
}

function onsiteBase(t: OnSiteRef, actorId: string) {
    return { actorId, firmId: t.firmId, kind: "onsite" as const, ref: t._id.toString(), refLabel: t.ticketId };
}

/** A new ticket: the firm admin(s) see it (unless one of them made it), and the customer gets confirmation. */
export async function notifyOnSiteCreated(t: OnSiteRef, actorId: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: await officeIds(t),
            title: t.priority === "urgent" ? "Urgent on-site ticket" : "New on-site ticket",
            message: join(t.ticketId, t.customerDetails?.name),
            dedupeKey: `onsite:${t._id}:created`,
        });
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: await onsiteCustomer(t),
            title: "Your on-site service request was logged",
            message: t.ticketId,
            dedupeKey: `onsite:${t._id}:created:customer`,
        });
    } catch (err) {
        console.error("notifyOnSiteCreated failed:", err);
    }
}

/** An engineer was assigned: they get the job, whoever logged it hears who took it, and the customer hears who's coming. */
export async function notifyOnSiteAssigned(t: OnSiteRef, actorId: string, engineerId: ObjectId, engineerName: string, expectedVisitAt?: Date | null, engineerPhone?: string) {
    try {
        // Same detail level as the WhatsApp version (notifyEngineerAssignmentDetails
        // in whatsapp-utils.ts) — address and expected visit time, not just the ticket id.
        const visitText = expectedVisitAt ? expectedVisitAt.toLocaleString() : undefined;
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: [engineerId],
            title: t.priority === "urgent" ? "Urgent job assigned to you" : "New job assigned to you",
            message: join(t.ticketId, t.customerDetails?.name, t.customerDetails?.address, visitText),
        });
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: await ticketCreator(t),
            title: `Ticket assigned to ${engineerName}`,
            message: join(t.ticketId, t.customerDetails?.name),
        });
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: await onsiteCustomer(t),
            title: "An engineer has been assigned to your visit",
            message: join(t.ticketId, engineerName, engineerPhone),
        });
    } catch (err) {
        console.error("notifyOnSiteAssigned failed:", err);
    }
}

/**
 * The firm sent a ticket to a service center (or took it back). The center's manager gets the new job; if an
 * engineer was taken off it, they are told too.
 */
export async function notifyOnSiteBranchAssigned(
    t: OnSiteRef,
    actorId: string,
    branch: { id: ObjectId; name: string } | null,
    removedEngineerId?: ObjectId | null
) {
    try {
        if (branch) {
            await notifyUsers({
                ...onsiteBase(t, actorId),
                recipients: await branchManagerIds(branch.id),
                title: t.priority === "urgent" ? "Urgent ticket sent to your center" : "New ticket for your center",
                message: join(t.ticketId, t.customerDetails?.name, t.customerDetails?.address),
            });
        }
        if (t.branchId && (!branch || !t.branchId.equals(branch.id))) {
            await notifyUsers({
                ...onsiteBase(t, actorId),
                recipients: await branchManagerIds(t.branchId),
                title: branch ? `Ticket moved to ${branch.name}` : "Ticket taken back by the firm",
                message: join(t.ticketId, t.customerDetails?.name),
            });
        }
        if (removedEngineerId) {
            await notifyUsers({
                ...onsiteBase(t, actorId),
                recipients: [removedEngineerId],
                title: "You were taken off a job",
                message: join(t.ticketId, t.customerDetails?.name),
            });
        }
    } catch (err) {
        console.error("notifyOnSiteBranchAssigned failed:", err);
    }
}

const onsiteStatusLabel: Record<string, string> = {
    assigned: "assigned",
    engineer_en_route: "engineer is on the way",
    work_in_progress: "work started",
    on_hold: "put on hold",
    doa: "waiting for a replacement unit",
    cancelled: "cancelled",
};

/**
 * A ticket's status changed. Whoever logged it hears about every step; the
 * firm admin(s) only when it stalls (on hold / cancelled); and the assigned
 * engineer when someone else (the office) changed it.
 */
export async function notifyOnSiteStatus(t: OnSiteRef, actor: { id: string; role: string }, status: string, note?: string) {
    try {
        const label = onsiteStatusLabel[status] ?? status.replace(/_/g, " ");
        const stalled = status === "on_hold" || status === "cancelled";
        const recipients: ObjectId[] = [...(await ticketCreator(t))];
        if (stalled) recipients.push(...(await officeIds(t)));
        if (actor.role !== "engineer" && t.assignedEngineerId) recipients.push(t.assignedEngineerId);
        await notifyUsers({
            ...onsiteBase(t, actor.id),
            recipients,
            title: `Ticket ${label}`,
            message: join(t.ticketId, t.customerDetails?.name, note),
        });
    } catch (err) {
        console.error("notifyOnSiteStatus failed:", err);
    }
}

/** A ticket was closed on site: whoever logged it and the firm admin(s), with what was collected — and the customer, that the visit is complete. */
export async function notifyOnSiteClosed(t: OnSiteRef, actorId: string, closedBy: string, paymentSummary?: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: [...(await ticketCreator(t)), ...(await officeIds(t))],
            title: `Ticket closed by ${closedBy}`,
            message: join(t.ticketId, t.customerDetails?.name, paymentSummary),
            dedupeKey: `onsite:${t._id}:closed`,
        });
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: await onsiteCustomer(t),
            title: "Your on-site service visit is complete",
            message: join(t.ticketId, paymentSummary),
            dedupeKey: `onsite:${t._id}:closed:customer`,
        });
    } catch (err) {
        console.error("notifyOnSiteClosed failed:", err);
    }
}

/* ---- parts and warranty ---- */

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** The engineer needs a part: whoever logged the ticket and the firm admin(s) process it. */
export async function notifyPartRequested(t: OnSiteRef, actorId: string, itemsSummary: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: [...(await ticketCreator(t)), ...(await officeIds(t))],
            title: "Part requested",
            message: join(t.ticketId, itemsSummary),
        });
    } catch (err) {
        console.error("notifyPartRequested failed:", err);
    }
}

/** The firm priced the part: the engineer learns what to collect. */
export async function notifyPartQuoted(t: OnSiteRef, actorId: string, collect: number) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: t.assignedEngineerId ? [t.assignedEngineerId] : [],
            title: collect > 0 ? `Part approved: collect ${rupees(collect)}` : "Part approved: nothing to collect (warranty)",
            message: join(t.ticketId, t.customerDetails?.name),
        });
    } catch (err) {
        console.error("notifyPartQuoted failed:", err);
    }
}

/** The part is on its way to the engineer. */
export async function notifyPartSent(t: OnSiteRef, actorId: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: t.assignedEngineerId ? [t.assignedEngineerId] : [],
            title: "Your part has been sent",
            message: join(t.ticketId, t.customerDetails?.name),
        });
    } catch (err) {
        console.error("notifyPartSent failed:", err);
    }
}

/** The engineer has the part and resumed work: the firm can stop chasing it. */
export async function notifyPartReceived(t: OnSiteRef, actorId: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: [...(await ticketCreator(t)), ...(await officeIds(t))],
            title: "Part received, work resumed",
            message: join(t.ticketId, t.customerDetails?.name),
        });
    } catch (err) {
        console.error("notifyPartReceived failed:", err);
    }
}

/** A part request was called off. Tells the other side: the engineer if the office cancelled, the office if the engineer did. */
export async function notifyPartCancelled(t: OnSiteRef, actor: { id: string; role: string }, reason?: string) {
    try {
        const byEngineer = actor.role === "engineer";
        await notifyUsers({
            ...onsiteBase(t, actor.id),
            recipients: byEngineer ? [...(await ticketCreator(t)), ...(await officeIds(t))] : t.assignedEngineerId ? [t.assignedEngineerId] : [],
            title: "Part request cancelled",
            message: join(t.ticketId, reason),
        });
    } catch (err) {
        console.error("notifyPartCancelled failed:", err);
    }
}

/** The firm changed the warranty decision: the engineer needs to know what the customer will pay. */
export async function notifyWarrantyOverridden(t: OnSiteRef, actorId: string, inWarranty: boolean, reason: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: t.assignedEngineerId ? [t.assignedEngineerId] : [],
            title: inWarranty ? "Warranty approved by the office" : "Warranty declined by the office",
            message: join(t.ticketId, reason),
        });
    } catch (err) {
        console.error("notifyWarrantyOverridden failed:", err);
    }
}

/* ---- DOA (replacement unit) ---- */

/** The engineer found the product beyond repair and asks for a new unit: the office decides. */
export async function notifyDoaRequested(t: OnSiteRef, actorId: string, faultySerial: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: [...(await ticketCreator(t)), ...(await officeIds(t))],
            title: "DOA: replacement unit requested",
            message: join(t.ticketId, t.customerDetails?.name, `Serial ${faultySerial}`),
        });
    } catch (err) {
        console.error("notifyDoaRequested failed:", err);
    }
}

/** The office approved the DOA: the engineer learns which unit to hand over. */
export async function notifyDoaApproved(t: OnSiteRef, actorId: string, replacementSerial: string) {
    try {
        await notifyUsers({
            ...onsiteBase(t, actorId),
            recipients: t.assignedEngineerId ? [t.assignedEngineerId] : [],
            title: "DOA approved: hand over the new unit",
            message: join(t.ticketId, t.customerDetails?.name, `New unit ${replacementSerial}`),
        });
    } catch (err) {
        console.error("notifyDoaApproved failed:", err);
    }
}

/** The DOA was turned down or called off. Tells the other side: the engineer if the office did, the office if the engineer did. */
export async function notifyDoaDeclined(t: OnSiteRef, actor: { id: string; role: string }, title: string, reason?: string) {
    try {
        const byEngineer = actor.role === "engineer";
        await notifyUsers({
            ...onsiteBase(t, actor.id),
            recipients: byEngineer ? [...(await ticketCreator(t)), ...(await officeIds(t))] : t.assignedEngineerId ? [t.assignedEngineerId] : [],
            title,
            message: join(t.ticketId, reason),
        });
    } catch (err) {
        console.error("notifyDoaDeclined failed:", err);
    }
}

/* ------------------------------------------------------------------ */
/* Direct stock bills                                                  */
/* ------------------------------------------------------------------ */

/** A direct stock sale was billed: tells the customer their invoice is ready. */
export async function notifyDirectStockBillCreated(
    bill: { _id: ObjectId; firmId: ObjectId; billNumber: string },
    actorId: string,
    customerPhone: string
) {
    try {
        await notifyUsers({
            recipients: await userIdsByPhone(customerPhone, "customer"),
            actorId,
            firmId: bill.firmId,
            kind: "directStockBill",
            title: "Your invoice is ready",
            message: bill.billNumber,
            ref: bill._id.toString(),
            refLabel: bill.billNumber,
        });
    } catch (err) {
        console.error("notifyDirectStockBillCreated failed:", err);
    }
}

/* ------------------------------------------------------------------ */
/* On-site service center stock transfers                              */
/* ------------------------------------------------------------------ */

type BranchTransferRef = {
    _id: ObjectId;
    firmId: ObjectId;
    branchId: ObjectId;
    direction: "to_branch" | "to_firm";
    transferNo: string;
    items: unknown[];
};

/** The side that has to act on a transfer: the center for stock sent to it, the firm for stock it sent back. */
async function transferReceivers(t: BranchTransferRef) {
    return t.direction === "to_branch" ? branchManagerIds(t.branchId) : firmAdminIds(t.firmId);
}

async function transferSenders(t: BranchTransferRef) {
    return t.direction === "to_branch" ? firmAdminIds(t.firmId) : branchManagerIds(t.branchId);
}

export async function notifyBranchTransferSent(t: BranchTransferRef, actorId: string, branchName: string) {
    try {
        const n = t.items.length;
        await notifyUsers({
            recipients: await transferReceivers(t),
            actorId,
            firmId: t.firmId,
            kind: "system",
            title: t.direction === "to_branch" ? "Stock is on its way to your service center" : `${branchName} sent stock back`,
            message: join(t.transferNo, `${n} ${n === 1 ? "item" : "items"}`),
            dedupeKey: `branch-transfer:${t._id}:sent`,
            module: "branches",
        });
    } catch (err) {
        console.error("notifyBranchTransferSent failed:", err);
    }
}

export async function notifyBranchTransferReceived(t: BranchTransferRef, actorId: string, branchName: string) {
    try {
        await notifyUsers({
            recipients: await transferSenders(t),
            actorId,
            firmId: t.firmId,
            kind: "system",
            title: t.direction === "to_branch" ? `${branchName} received the stock` : "Your returned stock was received",
            message: t.transferNo,
            dedupeKey: `branch-transfer:${t._id}:received`,
            module: "branches",
        });
    } catch (err) {
        console.error("notifyBranchTransferReceived failed:", err);
    }
}

export async function notifyBranchTransferCancelled(t: BranchTransferRef, actorId: string, branchName: string, reason?: string) {
    try {
        await notifyUsers({
            recipients: await transferReceivers(t),
            actorId,
            firmId: t.firmId,
            kind: "system",
            title: t.direction === "to_branch" ? "A stock transfer to you was cancelled" : `${branchName} cancelled a return shipment`,
            message: join(t.transferNo, reason),
            dedupeKey: `branch-transfer:${t._id}:cancelled`,
            module: "branches",
        });
    } catch (err) {
        console.error("notifyBranchTransferCancelled failed:", err);
    }
}

/* ------------------------------------------------------------------ */
/* Platform                                                            */
/* ------------------------------------------------------------------ */

/**
 * Who hears about a new inquiry: the master admins (SaaS), or the owner and the firm admins (single-firm, where there is no
 * master admin and the inquiry belongs to the firm itself).
 */
async function inquiryRecipients(): Promise<ObjectId[]> {
    if (!isSingleFirm()) return masterAdminIds();
    const { db } = await connectToDatabase();
    const admins = await db.collection("users").find({ role: { $in: FIRM_ADMIN_ROLES }, status: { $ne: "inactive" } }, { projection: { _id: 1 } }).toArray();
    return admins.map((admin) => admin._id as ObjectId);
}

/** A new inquiry or registration request or account-deletion request. */
export async function notifyInquiryReceived(inquiry: { _id: ObjectId; name?: string; firmName?: string; type?: string }) {
    try {
        const registration = inquiry.type === "registration_request";
        await notifyUsers({
            recipients: await inquiryRecipients(),
            kind: "inquiry",
            title: registration ? "New registration inquiry" : "New inquiry",
            message: join(inquiry.name, inquiry.firmName),
            ref: inquiry._id.toString(),
            dedupeKey: `inquiry:${inquiry._id}`,
        });
    } catch (err) {
        console.error("notifyInquiryReceived failed:", err);
    }
}

/** A message from the master admin to one firm (e.g. a payment reminder): that firm's admin(s) only. */
export async function notifyFirmFromPlatform(firmId: ObjectId, actorId: string, message: string, type?: string): Promise<number> {
    try {
        return await notifyUsers({
            recipients: await firmAdminIds(firmId),
            actorId,
            firmId,
            kind: "system",
            title: type === "payment_reminder" ? "Payment reminder" : "Notice from SmartCare",
            message,
        });
    } catch (err) {
        console.error("notifyFirmFromPlatform failed:", err);
        return 0;
    }
}
