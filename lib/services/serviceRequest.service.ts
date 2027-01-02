// lib/services/serviceRequest.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { isFirmAdminRole } from "@/lib/auth/roles";
import { ObjectId, type ClientSession, type Db } from "mongodb";
import { HttpError, optionalString, requireObjectId, requireString } from "@/lib/security/validation";
import { generateOtp, otpMatches } from "@/lib/security/otp";
import { type ServiceRequest, type ServiceStatus, type StatusUpdate, type ServicedProduct, type ServicedItem, type PendingOtp, type ServicePayment } from "@/lib/models/serviceRequest.model";
import { generateRmaSlip, generateDeliveryChallan, regeneratePdfsForRequest, deletePdfByUrl } from "@/lib/pdf-utils";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";
import { markReplacementStockAsUsed, releaseReplacementStockFromRma } from "./replacementStock.service";
import { getCyclesForRequestSerial, getCyclesForRequestSerials, getOpenCyclesForRequests, renameCyclesForRequestSerial } from "./repairCycle.service";
import { deletePreServiceRequest } from "./preServiceRequest.service";
import { findOrCreateServiceContact } from "./serviceContact.service";
import { getCollectibleBreakdown, isFlagSet, isLiveUpdate, parseAmount, type PaymentMode } from "@/lib/utils/service-charges";
import { readChargeTo, readRepairLines, repairLinesTotal } from "@/lib/utils/status-details";
import { normalizeSerial } from "@/lib/utils";
import { withUnitStatuses } from "@/lib/utils/missing-unit-status";
import { reserveMonthlyServiceRequest } from "@/lib/entitlements/limits";
import { canSendFirmWhatsApp, moduleAllowsSideEffect, requireModuleForAction } from "@/lib/entitlements/firm-checks";
import { generateRmaCode } from "@/lib/utils/rma-code";
import { localPhoneDigits } from "@/lib/utils/phone";
import type { DoaRequest, OnSiteRequest } from "@/lib/models/onSiteRequest.model";
import { notifyRmaCreated, notifyRmaStatusChange, notifyRmaInfoUpdated } from "./notification-events";
import {
    anchorJobFields,
    assertRegistrationPossible,
    getAnchorMode,
    linkReplacement,
    releaseAnchorIfOrphan,
    resolveForEdit,
    resolveForRegistration,
    unlink,
    type AnchorCtx,
    type JobRef,
} from "./serialAnchor.service";
import { serialKeyOf } from "@/lib/utils/serial-key";
import {
    TERMINAL_STATUSES,
    challanLockMessage,
    challanSerialLockMessage,
    checkDetailValues,
    isServiceStatus,
    isTerminalStatus,
    planStatusChanges,
    statusBeforeChange,
    statusLabel,
    type ChallanLock,
    type PlannedStatusChange,
    type StatusChangeSource,
} from "@/lib/utils/service-status-rules";

const OTP_TERMINAL_STATUSES = TERMINAL_STATUSES;

export interface ReplacementHistoryHop {
    /** Where the replacement was issued: an RMA, or an on-site DOA. */
    source: 'rma' | 'on_site';
    /** The RMA code, or the on-site ticket id when `source` is 'on_site'. */
    rmaCode: string;
    /** Empty for an on-site hop (on-site tickets only record the customer's phone). */
    contactId: string;
    contactName: string;
    eventDate: Date;
    fromSerial: string;
    toSerial: string;
    fromPurchaseDate: string | Date | null;
}

export interface ReplacementLineageResult {
    hasHistory: boolean;
    // Every hop this serial has passed through, oldest first. A unit recycled through
    // replacement stock can pass through several *unrelated* customers (a dealer's
    // returned defective unit gets repaired and handed to a completely different
    // dealer's customer) — this is for display/audit only.
    history: ReplacementHistoryHop[];
    // Only set when the hops immediately preceding this serial's issuance all belong
    // to the SAME customer (contactId) asking right now. This is the only thing safe
    // to use for warranty-date inheritance — crediting a stranger's original purchase
    // date to an unrelated customer would be wrong, even though the physical unit is
    // the same.
    sameCustomer: {
        issuedAt: Date;
        rmaCode: string;
        source: 'rma' | 'on_site';
        oldSerialNumber: string;
        originalPurchaseDate: string | Date | null;
        originalRmaCode: string;
        originalSource: 'rma' | 'on_site';
        /** The serial of the unit the customer originally bought. */
        originalSerialNumber: string;
    } | null;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matches a serial however the engineer typed its case or surrounding spaces. */
export const serialRegex = (serial: string) => new RegExp(`^\\s*${escapeRegex(serial.trim())}\\s*$`, "i");

/**
 * A same-day-replaced unit's own serial is stamped forever as the *old* (defective)
 * serial on its item record — the new unit's serial only ever appears inside
 * `statusUpdates[].details.replacements[].newSerial`. This walks that trail backward,
 * live, however many hops it takes, and separates two different questions:
 *   1. What is this serial's full history? (`history` — always computed, any customer)
 *   2. What purchase date should govern warranty for the customer asking right now?
 *      (`sameCustomer` — only computed when the trail back to the true origin never
 *      crosses to a different customer; otherwise this customer's own recorded
 *      purchase date for their own item is the correct origin, handled by the caller)
 *
 * A replacement can also come from an on-site DOA (the engineer found the product
 * beyond repair and the office handed over a new unit); those hops are walked too.
 * The customer asking is identified by `contactId` (RMA callers) and/or their phone
 * (on-site callers) — on-site tickets only record a phone number.
 */
export async function findReplacementLineage(
    firmId: string,
    serialNumber: string,
    contactId?: string,
    opts: { customerPhone?: string; includeOnSite?: boolean } = {}
): Promise<ReplacementLineageResult> {
    const target = normalizeSerial(serialNumber);
    if (!target) return { hasHistory: false, history: [], sameCustomer: null };
    const includeOnSite = opts.includeOnSite !== false;

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(firmId);
    const history: ReplacementHistoryHop[] = [];
    const hopPhones: string[] = [];
    const contactCache = new Map<string, { name: string; phone: string }>();
    const getContact = async (id: ObjectId) => {
        const key = id.toString();
        if (!contactCache.has(key)) {
            const contact = await db.collection('contacts').findOne({ _id: id });
            contactCache.set(key, { name: contact?.name || 'Unknown', phone: contact?.phone || '' });
        }
        return contactCache.get(key)!;
    };

    let callerPhone = localPhoneDigits(opts.customerPhone);
    if (!callerPhone && contactId && ObjectId.isValid(contactId)) {
        callerPhone = localPhoneDigits((await getContact(new ObjectId(contactId))).phone);
    }

    const visited = new Set<string>([target.toLowerCase()]);
    let current = target;
    // A serial's own prior issuance must chronologically precede the hop that reused
    // it — otherwise the same digits showing up again later for an unrelated
    // transaction (recycled stock reissued to someone new, potentially even using the
    // very same serial text again down the line) gets mistaken for this unit's actual
    // earlier history. Without this bound, walking "1234"'s origin can wander into a
    // *later*, unrelated event that also happened to issue "1234" to someone else.
    let beforeDate: Date | null = null;

    for (let hop = 0; hop < 25; hop++) {
        const candidates = await db.collection<ServiceRequest>('serviceRequests').find({
            firmId: firmObjectId,
            "statusUpdates.details.replacements.newSerial": current,
        }).toArray();

        let best: { update: StatusUpdate; entry: any; request: ServiceRequest } | null = null;
        for (const request of candidates) {
            for (const update of request.statusUpdates || []) {
                // A replacement that was taken back (undone or reopened) never reached the customer.
                if (!isLiveUpdate(update)) continue;
                const replacements = Array.isArray(update.details?.replacements) ? update.details.replacements : [];
                for (const entry of replacements) {
                    if (normalizeSerial(entry?.newSerial) !== current) continue;
                    if (beforeDate && new Date(update.updatedAt).getTime() >= beforeDate.getTime()) continue;
                    if (!best || new Date(update.updatedAt).getTime() > new Date(best.update.updatedAt).getTime()) {
                        best = { update, entry, request };
                    }
                }
            }
        }

        let bestOnSite: { doa: DoaRequest; ticket: OnSiteRequest } | null = null;
        if (includeOnSite) {
            const tickets = await db.collection<OnSiteRequest>('onSiteRequests').find({
                firmId: firmObjectId,
                doaRequests: { $elemMatch: { status: 'delivered', 'replacement.serialNumber': serialRegex(current) } },
            }).toArray();
            for (const ticket of tickets) {
                for (const doa of ticket.doaRequests ?? []) {
                    if (doa.status !== 'delivered' || !doa.deliveredAt) continue;
                    if (!serialRegex(current).test(doa.replacement?.serialNumber ?? '')) continue;
                    if (beforeDate && new Date(doa.deliveredAt).getTime() >= beforeDate.getTime()) continue;
                    if (!bestOnSite || new Date(doa.deliveredAt).getTime() > new Date(bestOnSite.doa.deliveredAt!).getTime()) {
                        bestOnSite = { doa, ticket };
                    }
                }
            }
        }

        const rmaTime = best ? new Date(best.update.updatedAt).getTime() : -Infinity;
        const onSiteTime = bestOnSite ? new Date(bestOnSite.doa.deliveredAt!).getTime() : -Infinity;
        if (!best && !bestOnSite) break;

        let fromSerial: string;
        if (bestOnSite && onSiteTime > rmaTime) {
            const { doa, ticket } = bestOnSite;
            beforeDate = new Date(doa.deliveredAt!);
            fromSerial = normalizeSerial(doa.faultySerialNumber);
            history.push({
                source: 'on_site',
                rmaCode: ticket.ticketId,
                contactId: '',
                contactName: ticket.customerDetails?.name || 'Unknown',
                eventDate: doa.deliveredAt!,
                fromSerial,
                toSerial: current,
                // The sale date the engineer confirmed from the invoice, else the one the office typed in.
                fromPurchaseDate: ticket.warranty?.saleDate ?? ticket.billingDetails?.billingDate ?? null,
            });
            hopPhones.push(localPhoneDigits(ticket.customerDetails?.phone));
        } else {
            const rma = best!;
            beforeDate = new Date(rma.update.updatedAt);
            fromSerial = normalizeSerial(rma.update.details?.item || rma.entry.oldSerial);
            const fromItem = rma.request.servicedProducts
                .flatMap((p) => p.items)
                .find((i) => normalizeSerial(i.serialNumber) === fromSerial);
            const contact = await getContact(rma.request.contactId);
            history.push({
                source: 'rma',
                rmaCode: rma.request.rmaCode,
                contactId: rma.request.contactId.toString(),
                contactName: contact.name,
                eventDate: rma.update.updatedAt,
                fromSerial,
                toSerial: current,
                fromPurchaseDate: fromItem?.purchaseDate ?? null,
            });
            hopPhones.push(localPhoneDigits(contact.phone));
        }

        if (!fromSerial || visited.has(fromSerial.toLowerCase())) break; // no further hop, or a cyclic/corrupt chain
        visited.add(fromSerial.toLowerCase());
        current = fromSerial;
    }

    history.reverse(); // oldest -> newest, last entry's toSerial === the queried serial
    hopPhones.reverse();

    const isCaller = (i: number) =>
        (!!contactId && !!history[i].contactId && history[i].contactId === contactId) ||
        (!!callerPhone && hopPhones[i] === callerPhone);

    let sameCustomer: ReplacementLineageResult['sameCustomer'] = null;
    if (history.length > 0 && isCaller(history.length - 1)) {
        let idx = history.length - 1;
        while (idx > 0 && isCaller(idx - 1)) idx--;
        const originHop = history[idx];
        const mostRecentHop = history[history.length - 1];
        sameCustomer = {
            issuedAt: mostRecentHop.eventDate,
            rmaCode: mostRecentHop.rmaCode,
            source: mostRecentHop.source,
            oldSerialNumber: mostRecentHop.fromSerial,
            originalPurchaseDate: originHop.fromPurchaseDate,
            originalRmaCode: originHop.rmaCode,
            originalSource: originHop.source,
            originalSerialNumber: originHop.fromSerial,
        };
    }

    return { hasHistory: history.length > 0, history, sameCustomer };
}

function calculateOverallStatus(servicedProducts: ServicedProduct[]): ServiceStatus {
    const allItems = servicedProducts.flatMap(p => p.items);
    if (allItems.length === 0) return 'in_for_service';

    const statuses = allItems.map(item => item.status);

    if (statuses.every(s => OTP_TERMINAL_STATUSES.includes(s))) return 'closed';

    const precedenceOrder: ServiceStatus[] = ['in_house_repair', 'gone_for_service', 'back_from_service'];

    for (const status of precedenceOrder) {
        if (statuses.includes(status)) return status;
    }
    return 'in_for_service';
}

type ReplacementPair = { oldSerial: string; newSerial: string };

function replacementPairs(details: Record<string, any> | undefined, fallbackOld?: unknown): ReplacementPair[] {
    const list = Array.isArray(details?.replacements) ? details!.replacements : [];
    return list
        .map((r: any) => ({ oldSerial: normalizeSerial(r?.oldSerial || fallbackOld || details?.item), newSerial: normalizeSerial(r?.newSerial) }))
        .filter((r: ReplacementPair) => r.oldSerial && r.newSerial);
}

const rmaLinkRef = (updateId: ObjectId | string, newSerial: string) => `rma:${updateId}:${serialKeyOf(newSerial)}`;

/** Records the replacements of one status update as links in the serial anchors (mode shadow/on). A failure never fails the status update. */
async function linkRmaReplacements(
    request: Pick<ServiceRequest, "_id" | "rmaCode" | "contactId">,
    products: ServicedProduct[],
    update: Pick<StatusUpdate, "_id" | "updatedAt" | "details">,
    firmId: string,
    userId: string
) {
    const pairs = replacementPairs(update.details);
    if (pairs.length === 0) return;
    try {
        const mode = await getAnchorMode(firmId);
        if (mode === "off") return;
        const { db } = await connectToDatabase();
        const contact = await db.collection("contacts").findOne({ _id: request.contactId }, { projection: { name: 1, phone: 1 } });
        const job: JobRef = { kind: "rma", id: request._id.toString(), code: request.rmaCode };
        for (const pair of pairs) {
            const product = products.find((p) => p.items.some((i) => normalizeSerial(i.serialNumber) === pair.oldSerial));
            const item = product?.items.find((i) => normalizeSerial(i.serialNumber) === pair.oldSerial);
            const result = await linkReplacement({
                firmId,
                oldSerial: pair.oldSerial,
                newSerial: pair.newSerial,
                ref: { kind: "rma_same_day", ref: rmaLinkRef(update._id, pair.newSerial), id: request._id.toString(), code: request.rmaCode, stockItemId: update.details?.replacementStockId && ObjectId.isValid(update.details.replacementStockId) ? new ObjectId(update.details.replacementStockId) : null },
                eventAt: new Date(update.updatedAt),
                oldItem: product && item ? { purchaseDate: item.purchaseDate, job, companyId: product.companyId, companyName: product.companyName, productId: product.productId, productName: product.productName } : undefined,
                ctx: { mode, userId, owner: { contactId: request.contactId, phoneDigits: localPhoneDigits(contact?.phone), name: String(contact?.name ?? "") } },
            });
            if (!result.linked && result.reason === "cycle") {
                console.warn(`[serial-anchor] replacement ${pair.oldSerial} -> ${pair.newSerial} on ${request.rmaCode} was not linked: it would loop`);
            }
        }
    } catch (error) {
        console.error(`Could not record the replacement in the serial anchors for ${request.rmaCode}:`, error);
    }
}

/**
 * The status route can rename an item's serial (replacementDetails.newSerial) after a status update. The new serial is the
 * unit the customer now holds, so the anchors treat it as the replacement of the old one (same date, same chain). [before] is the
 * request as it was before the rename. Never fails the status update.
 */
export async function linkSerialRename(before: ServiceRequest, oldSerial: string, newSerial: string, firmId: string, userId: string) {
    const pair = { oldSerial: normalizeSerial(oldSerial), newSerial: normalizeSerial(newSerial) };
    if (!pair.oldSerial || !pair.newSerial || serialKeyOf(pair.oldSerial) === serialKeyOf(pair.newSerial)) return;
    await linkRmaReplacements(before, before.servicedProducts, { _id: new ObjectId(), updatedAt: new Date(), details: { replacements: [pair] } }, firmId, userId);
}

/** An edited status update added, removed or changed replacements: the anchors follow (removed ones are unlinked, new ones linked). */
async function syncReplacementLinksOnEdit(
    request: ServiceRequest,
    products: ServicedProduct[],
    update: StatusUpdate,
    previous: Record<string, any>,
    next: Record<string, any>,
    firmId: string,
    userId: string
) {
    try {
        const mode = await getAnchorMode(firmId);
        if (mode === "off") return;
        const sig = (p: ReplacementPair) => `${serialKeyOf(p.oldSerial)}>${serialKeyOf(p.newSerial)}`;
        const before = replacementPairs(previous);
        const after = replacementPairs(next);
        const nextSigs = new Set(after.map(sig));
        const prevSigs = new Set(before.map(sig));
        for (const pair of before.filter((p) => !nextSigs.has(sig(p)))) {
            await unlink({ firmId, serial: pair.newSerial, ref: rmaLinkRef(update._id, pair.newSerial), reason: "replacement edited", ctx: { mode, userId } });
        }
        const added = after.filter((p) => !prevSigs.has(sig(p)));
        if (added.length > 0) {
            await linkRmaReplacements(request, products, { _id: update._id, updatedAt: update.updatedAt, details: { ...next, replacements: added } }, firmId, userId);
        }
    } catch (error) {
        console.error(`Could not update the serial anchors after editing a status update of ${request.rmaCode}:`, error);
    }
}

/** The anchors this job just created for its serials go away when the job could not be saved. */
async function releaseRegisteredSerials(firmId: string, serials: string[], job: JobRef) {
    for (const serial of serials) await releaseAnchorIfOrphan(firmId, serial, job);
}

export async function createServiceRequest(
    requestData: any,
    firmId: string,
    userId: string
): Promise<ServiceRequest> {
    const { db } = await connectToDatabase();
    const { contactId, servicedProducts, billReferenceNo, billImageUrl, overallServiceCharge, preRmaCode } = requestData;

    if (!contactId || !servicedProducts || servicedProducts.length === 0) {
        throw new Error("Missing required fields (contactId, servicedProducts).");
    }
    // Converting a customer's pre-service request is a Customer Portal feature (P2.1.4 rule 1).
    if (preRmaCode) await requireModuleForAction(firmId, 'customer-portal', 'rma-pre-service-request');

    const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });
    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId), firmId: new ObjectId(firmId) });

    if (!firmDetails || !contactDetails || !userDetails) {
        throw new Error("Could not find firm, contact, or user details to process the request.");
    }

    const rmaCode = await generateRmaCode(db);
    const requestId = new ObjectId();
    const anchorMode = await getAnchorMode(firmId);
    const anchorJob: JobRef = { kind: "rma", id: requestId.toString(), code: rmaCode };
    const anchorOwner = { contactId: contactDetails._id, phoneDigits: localPhoneDigits(contactDetails.phone), name: String(contactDetails.name ?? "") };
    const anchorCtxFor = (p: any): AnchorCtx => ({
        mode: anchorMode,
        userId,
        owner: anchorOwner,
        companyId: p.companyId,
        companyName: p.companyName,
        productId: p.productId,
        productName: p.productName,
    });

    // Mode on: a real serial needs a purchase date (typed now, or already anchored). Checked for every item before any is saved.
    if (anchorMode === "on") {
        for (const p of servicedProducts) {
            for (const item of p.items) {
                await assertRegistrationPossible(firmId, item.serialNumber, item.purchaseDate, anchorCtxFor(p));
            }
        }
    }

    // Takes this month's slot (the plan limit) now that nothing refusable is left; given back below if the save fails.
    const reservation = await reserveMonthlyServiceRequest(firmId);

    const registeredSerials: string[] = [];
    const buildItems = async (p: any): Promise<ServicedItem[]> => {
        const items: ServicedItem[] = [];
        for (const item of p.items) {
            const base: ServicedItem = {
                serialNumber: normalizeSerial(item.serialNumber),
                problemDescription: item.problemDescription,
                purchaseDate: item.purchaseDate ? new Date(item.purchaseDate) : null,
                inWarranty: item.inWarranty,
                // The two damage ticks of the intake form; a form that has no ticks (the mobile app) leaves them off.
                waterDamage: isFlagSet(item.waterDamage),
                physicalDamage: isFlagSet(item.physicalDamage),
                serviceCharge: item.serviceCharge || 0,
                status: 'in_for_service',
            };
            if (anchorMode === "off") {
                items.push(base);
                continue;
            }
            let result;
            try {
                result = await resolveForRegistration({ firmId, serial: base.serialNumber, typedDate: item.purchaseDate, job: anchorJob, ctx: anchorCtxFor(p) });
            } catch (error) {
                // Shadow never fails a save because of the anchor: the item keeps what was typed.
                if (anchorMode === "on") throw error;
                console.error(`[serial-anchor] shadow: could not register ${base.serialNumber} on ${rmaCode}:`, error);
                items.push(base);
                continue;
            }
            registeredSerials.push(base.serialNumber);
            // Only mode on replaces the typed date; shadow stores it exactly as mode off would.
            items.push({ ...base, ...(anchorMode === "on" && result.status !== "placeholder" ? { purchaseDate: result.jobDate } : {}), ...anchorJobFields(result) } as ServicedItem);
        }
        return items;
    };

    const productDocs: ServicedProduct[] = [];
    try {
        for (const p of servicedProducts) {
            productDocs.push({
                productId: new ObjectId(p.productId),
                productName: p.productName,
                modelNo: p.modelNo,
                companyId: new ObjectId(p.companyId),
                companyName: p.companyName,
                quantity: p.quantity,
                items: await buildItems(p),
            } as ServicedProduct);
        }
    } catch (error) {
        await releaseRegisteredSerials(firmId, registeredSerials, anchorJob);
        await reservation.release();
        throw error;
    }

    const newServiceRequest: Omit<ServiceRequest, '_id'> = {
        firmId: new ObjectId(firmId),
        contactId: new ObjectId(contactId),
        rmaCode,
        status: 'in_for_service',
        billReferenceNo: billReferenceNo || null,
        billImageUrl: billImageUrl || null,
        overallServiceCharge: Number(overallServiceCharge) || 0,
        rmaSlipUrl: null,
        finalChallanUrl: null,
        createdByUserId: new ObjectId(userId),
        createdAt: new Date(),
        updatedAt: new Date(),
        servicedProducts: productDocs,
        statusUpdates: [{
            _id: new ObjectId(),
            status: 'in_for_service',
            updatedAt: new Date(),
            updatedByUserId: new ObjectId(userId),
            details: { notes: 'Service request created.' }
        }],
        serviceCenterStatusUpdates: [],
        pendingOtp: null,
    };

    newServiceRequest.updatedAt = newServiceRequest.statusUpdates[0].updatedAt;
    let rmaSlipUrl: string | null;
    let finalRequestDoc: Omit<ServiceRequest, '_id'>;
    let result: { insertedId: ObjectId };
    try {
        rmaSlipUrl = await generateRmaSlip(db, firmDetails, contactDetails, newServiceRequest, userDetails.name);
        finalRequestDoc = { ...newServiceRequest, rmaSlipUrl };
        result = await db.collection('serviceRequests').insertOne({ ...finalRequestDoc, _id: requestId } as any);
    } catch (error) {
        await releaseRegisteredSerials(firmId, registeredSerials, anchorJob);
        await reservation.release();
        throw error;
    }

    await reservation.commit();

    await notifyRmaCreated(
        { _id: result.insertedId, rmaCode, firmId: new ObjectId(firmId), createdByUserId: new ObjectId(userId), contactId: new ObjectId(contactId) },
        userId,
        newServiceRequest.servicedProducts.map((p) => p.productName).filter(Boolean).join(", ")
    );

    if (preRmaCode) {
        try {
            await deletePreServiceRequest(preRmaCode);
            console.log(`Pre-service request ${preRmaCode} converted and deleted.`);
        } catch (error) {
            console.error(`Failed to delete pre-service request ${preRmaCode} after conversion:`, error);
        }
    }

    try {
        if (!(await canSendFirmWhatsApp(firmDetails._id, 'service-requests', firmDetails.enableWhatsApp))) {
            console.log(`WhatsApp disabled for firm ${firmId}. Skipping rma_generation notification.`);
        }
        else if (contactDetails.phone && rmaSlipUrl) {
            await sendWhatsAppMessage({
                recipient_mobile_number: contactDetails.phone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "rma_generation",
                        language: "en",
                        components: [
                            {
                                type: "header",
                                parameters: [
                                    {
                                        type: "document",
                                        document: {
                                            link: rmaSlipUrl,
                                            filename: `RMA_${rmaCode}.pdf`
                                        }
                                    }
                                ]
                            },
                            {
                                type: "body",
                                parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: firmDetails.name },
                                    { type: "text", text: rmaCode }
                                ]
                            }
                        ]
                    }
                }]
            });
        }
    } catch (notificationError) {
        console.error(`Failed to send WhatsApp notification for RMA ${rmaCode}, but the service request was created successfully. Error:`, notificationError);
    }

    return { ...finalRequestDoc, _id: result.insertedId };
}

const RMA_OTP_MAX_ATTEMPTS = 5;
const RMA_OTP_RESEND_COOLDOWN_SECONDS = 30;
const RMA_OTP_MAX_RESENDS = 5;

async function verifyOtpForRequest(
    db: Db,
    request: ServiceRequest,
    otp: string | undefined,
    serialNumbers: string[]
) {
    if (typeof otp !== "string" || !otp) throw new HttpError("An OTP is required to set a final status.", 400);
    if (!request.pendingOtp) throw new HttpError("No OTP was found for this request. Please send one first.", 400);

    // Count the attempt atomically BEFORE comparing, so parallel guesses cannot get more than the cap between them.
    const counted = await db.collection<ServiceRequest>("serviceRequests").findOneAndUpdate(
        { _id: request._id, pendingOtp: { $ne: null } },
        { $inc: { "pendingOtp.attempts": 1 } },
        { returnDocument: "after", projection: { pendingOtp: 1 } }
    );
    const pendingOtp = counted?.pendingOtp;
    if (!pendingOtp) throw new HttpError("No OTP was found for this request. Please send one first.", 400);

    if ((pendingOtp.attempts ?? 0) > RMA_OTP_MAX_ATTEMPTS) {
        await db.collection<ServiceRequest>("serviceRequests").updateOne({ _id: request._id }, { $set: { pendingOtp: null } });
        throw new HttpError("Too many incorrect attempts. Please send a new OTP.", 429);
    }
    if (new Date() > new Date(pendingOtp.expiry)) throw new HttpError("The OTP has expired. Please send a new one.", 400);

    if (!otpMatches(pendingOtp.code, otp)) {
        if ((pendingOtp.attempts ?? 0) >= RMA_OTP_MAX_ATTEMPTS) {
            await db.collection<ServiceRequest>("serviceRequests").updateOne({ _id: request._id }, { $set: { pendingOtp: null } });
            throw new HttpError("Too many incorrect attempts. Please send a new OTP.", 429);
        }
        throw new HttpError("Invalid OTP.", 400);
    }

    // The customer's code covers the units it was sent for; closing only some of them is still covered.
    const otpSerials = new Set(pendingOtp.serialNumbers.map((serial) => normalizeSerial(serial)));
    const providedSerials = serialNumbers.map((serial) => normalizeSerial(serial));

    if (providedSerials.length === 0 || providedSerials.some((serial) => !otpSerials.has(serial))) {
        throw new HttpError("OTP mismatch. This OTP was intended for a different set of items.", 400);
    }

    // Consume the code atomically before anything is applied: of several parallel submissions of the right code,
    // exactly one proceeds; the others stop here and trigger no second close, PDF or WhatsApp.
    const consumed = await db.collection<ServiceRequest>("serviceRequests").updateOne(
        { _id: request._id, "pendingOtp.code": pendingOtp.code },
        { $set: { pendingOtp: null } }
    );
    if (consumed.modifiedCount !== 1) {
        throw new HttpError("This OTP was already used. Refresh the request to see its current status.", 409);
    }
}

export type StatusChangeInput = { serialNumber: string; newStatus: ServiceStatus; details: Record<string, any> };

/**
 * Detail keys only the server writes: the undo marks, and what a transport challan records on its rows.
 * A status picked by staff never carries them (a row born "undone" could not be billed, undone or reopened).
 */
const SERVER_SET_DETAIL_KEYS = [
    "reversed",
    "voided",
    "reversedAt",
    "reversalReason",
    "reversedByUserId",
    "reversalOfReceiveAt",
    "chargeSource",
    "challanNumber",
    "batchTotalCourierCharge",
    "batchItemCount",
    "carriedFromUpdateId",
    "takenOffChallanNumber",
    "stockRecordId",
    "undoOfUpdateId",
] as const;

/**
 * What an edit of a history entry keeps exactly as stored: the keys above, where the unit came from and
 * went to, and the stock unit it was given (the Reopen returns that unit to the shelf by this id).
 */
const EDIT_KEPT_DETAIL_KEYS = [...SERVER_SET_DETAIL_KEYS, "from", "to", "requestedStatus", "replacementStockId"] as const;

/**
 * What an edit keeps from the stored entry when the caller leaves the key out altogether: the mobile app's edit
 * form does not send these back. A key that is sent, even empty or as an empty list, is a real edit.
 * `totalAmount` is the billed amount of the parts added at close: the mobile app sends it for a closed unit, but
 * not for a close that was stored as a replacement.
 */
const EDIT_KEPT_WHEN_ABSENT_KEYS = [
    "partsAndServices",
    "repairCharge",
    "totalAmount",
    "chargeTo",
    "chargeToReason",
    "informCustomer",
    "dispatchMode",
    "receiveMode",
    "personName",
    "handoverMode",
    "receivedByName",
    "receivedByPhone",
    "handoverCourierName",
    "handoverDocketNumber",
    "waterDamage",
    "physicalDamage",
    "notes",
] as const;

const DAMAGE_FLAGS = ["waterDamage", "physicalDamage"] as const;

/** The statuses whose form has the "damage found" ticks. */
const hasDamageTicks = (status: unknown) => status === "in_house_repair" || status === "back_from_service";

/**
 * Where the amount of the repair lines is stored, the billed key first: `repairCharge` for in-house work,
 * `serviceChargeOnReturn` (and its older copy `repairCost`) for a service center's work.
 */
function repairAmountKeys(status: unknown): readonly string[] {
    if (status === "in_house_repair") return ["repairCharge"];
    if (status === "back_from_service") return ["serviceChargeOnReturn", "repairCost"];
    return [];
}

/** Money is billed from one amount per entry, never from the repair lines. So that amount is set to their sum. */
function setChargeFromRepairLines(status: unknown, details: Record<string, any>) {
    const lines = readRepairLines(details.partsAndServices);
    if (lines.length === 0) return;
    for (const key of repairAmountKeys(status)) details[key] = repairLinesTotal(lines);
}

/**
 * Keeps the repair lines of an edited entry and its billed amount together. `sent` holds the keys the caller sent,
 * `details` the entry as it will be saved.
 * - Lines sent: the amount is their sum.
 * - An empty list sent: the amount of the removed lines goes with them, unless another amount was typed.
 * - No list sent (the mobile app drops it and shows only the amount): the amount that was typed is billed. When the
 *   kept lines no longer add up to it they become one line, with all their names and the typed amount, so the next
 *   edit on the web, which bills the sum of the lines, does not bring the old amount back.
 */
function settleRepairAmount(status: unknown, details: Record<string, any>, previous: Record<string, any>, sent: ReadonlySet<string>) {
    const keys = repairAmountKeys(status);
    if (keys.length === 0) return;
    const lines = readRepairLines(details.partsAndServices);
    // The entry holds the amount twice for older readers: the copy that was changed is the one that was typed.
    const changed = keys.find((key) => sent.has(key) && parseAmount(details[key]) !== parseAmount(previous[key]));

    if (sent.has("partsAndServices")) {
        if (lines.length > 0) setChargeFromRepairLines(status, details);
        else if (readRepairLines(previous.partsAndServices).length > 0) {
            const amount = changed ? parseAmount(details[changed]) : 0;
            for (const key of keys) details[key] = amount;
        }
        return;
    }

    if (lines.length === 0) return;
    const typed = changed ?? keys.find((key) => sent.has(key));
    if (!typed) return;
    const amount = parseAmount(details[typed]);
    if (repairLinesTotal(lines) !== amount) {
        const names = lines.map((line) => line.name).filter(Boolean).join(", ");
        details.partsAndServices = [{ name: names || "Repair", cost: amount }];
    }
    for (const key of keys) details[key] = amount;
}

/**
 * A service center typed in the "Gone for Service" form is saved in the firm's list (or found there), so it can
 * be picked next time, and the entry gets its id. Only with the Service Centers module. If it cannot be saved
 * the status change goes on without the id.
 */
async function saveTypedServiceCenter(firmId: string, details: Record<string, any>, rmaCode: string) {
    const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const name = text(details.serviceCenterName);
    if (!name || String(details.serviceCenterId ?? "").trim()) return;
    try {
        if (!(await moduleAllowsSideEffect(firmId, "service-centers", "rma-save-typed-service-center"))) return;
        const { contact } = await findOrCreateServiceContact({
            firmId,
            name,
            phone: text(details.serviceCenterPhone),
            address: text(details.serviceCenterAddress) || text(details.address),
        });
        details.serviceCenterId = contact._id.toString();
    } catch (error) {
        console.error(`Could not save the service center "${name}" typed on ${rmaCode}; the status change goes on without it:`, error);
    }
}

type StatusChangeOptions = { otp?: string; notifyCustomer?: boolean; source?: StatusChangeSource };

/**
 * The units of these RMAs that are on a transport challan which has not come back
 * yet, by RMA id and then by serial number. While a unit is on one, the challan
 * moves it and the RMA does not.
 */
export async function getChallanLocks(db: Db, firmId: string, requestIds: ObjectId[]): Promise<Map<string, Map<string, ChallanLock>>> {
    const locks = new Map<string, Map<string, ChallanLock>>();
    const cycles = await getOpenCyclesForRequests(firmId, requestIds);
    if (cycles.length === 0) return locks;

    const challanIds = Array.from(new Set(cycles.map((cycle) => cycle.challanId.toString()))).map((id) => new ObjectId(id));
    const challans = await db
        .collection("transportChallans")
        .find(
            { _id: { $in: challanIds }, firmId: new ObjectId(firmId) },
            { projection: { status: 1, challanNumber: 1, "items.serialNumber": 1, "items.serviceRequestId": 1, "items.received": 1 } }
        )
        .toArray();
    const challanById = new Map(challans.map((challan) => [challan._id.toString(), challan]));

    for (const cycle of cycles) {
        const challan = challanById.get(cycle.challanId.toString());
        // A trip whose challan no longer exists locks nothing.
        if (!challan || !cycle.serviceRequestId) continue;
        const requestKey = cycle.serviceRequestId.toString();
        // Old data: a line marked received whose trip was never closed. The challan can do nothing more with
        // it (it cannot be received, reversed or removed), so it must not hold the unit either.
        const line = (challan.items || []).find(
            (item: any) => String(item.serviceRequestId ?? "") === requestKey && normalizeSerial(item.serialNumber) === normalizeSerial(cycle.originalSerialNumber)
        );
        if (line?.received === true) continue;
        const forRequest = locks.get(requestKey) ?? new Map<string, ChallanLock>();
        forRequest.set(normalizeSerial(cycle.originalSerialNumber), {
            challanNumber: String(challan.challanNumber || cycle.challanNumber || ""),
            challanId: challan._id.toString(),
            sent: challan.status !== "open",
        });
        locks.set(requestKey, forRequest);
    }
    return locks;
}

/** Adds `onChallan` to every unit that is on an open transport challan, for the screens that offer status changes. */
export async function attachChallanLocks<T extends Record<string, any>>(firmId: string, requests: T[]): Promise<T[]> {
    const ids = requests
        .map((request) => request?._id ?? request?.id)
        .filter((id) => id && ObjectId.isValid(String(id)))
        .map((id) => new ObjectId(String(id)));
    if (ids.length === 0) return requests;
    const { db } = await connectToDatabase();
    const locks = await getChallanLocks(db, firmId, ids);
    if (locks.size === 0) return requests;
    return requests.map((request) => {
        const forRequest = locks.get(String(request?._id ?? request?.id));
        if (!forRequest || !Array.isArray(request.servicedProducts)) return request;
        return {
            ...request,
            servicedProducts: request.servicedProducts.map((product: any) => ({
                ...product,
                items: (product.items || []).map((item: any) => {
                    const lock = forRequest.get(normalizeSerial(item.serialNumber));
                    return lock ? { ...item, onChallan: lock } : item;
                }),
            })),
        };
    });
}

/**
 * Saves the statuses `withUnitStatuses` worked out for units stored without one, just before such a request is
 * changed: the change itself is only saved where the unit's status is the one it was checked against.
 */
async function saveMissingUnitStatuses(db: Db, stored: ServiceRequest, filled: ServiceRequest, session?: ClientSession) {
    if (filled === stored) return;
    const before = stored.servicedProducts.flatMap((product) => product.items);
    // By serial: units that share a placeholder serial share their history, so they get the same status.
    const statusBySerial = new Map(
        filled.servicedProducts
            .flatMap((product) => product.items)
            .filter((unit, index) => unit !== before[index])
            .map((unit) => [unit.serialNumber, unit.status])
    );
    const set: Record<string, any> = {};
    const arrayFilters: Record<string, any>[] = [];
    for (const [serialNumber, status] of statusBySerial) {
        const name = `missing${arrayFilters.length}`;
        set[`servicedProducts.$[].items.$[${name}].status`] = status;
        arrayFilters.push({ [`${name}.serialNumber`]: serialNumber, [`${name}.status`]: { $in: [null, ""] } });
    }
    await db.collection<ServiceRequest>("serviceRequests").updateOne({ _id: stored._id }, { $set: set }, { arrayFilters, session });
}

/** Checks the changes against the rules and the transport challans. Throws what is wrong; nothing is written. */
async function planChangesForRequest(
    db: Db,
    request: ServiceRequest,
    firmId: string,
    updates: StatusChangeInput[],
    source: StatusChangeSource
): Promise<PlannedStatusChange[]> {
    const units = withUnitStatuses(request).servicedProducts.flatMap((product) => product.items);
    const locks = source === "manual" ? (await getChallanLocks(db, firmId, [request._id])).get(request._id.toString()) : undefined;
    const plan = planStatusChanges(units, updates, { source, locks });
    if (!plan.ok) {
        const codes = new Set(plan.errors.map((error) => error.code));
        const status = codes.has("unknown_unit") ? 404 : codes.has("invalid_details") || codes.has("unknown_status") || codes.has("duplicate_unit") ? 400 : 409;
        throw new HttpError(plan.errors.map((error) => error.reason).join(" "), status, { errors: plan.errors });
    }
    if (source === "manual") await checkReplacementStockForChanges(db, firmId, plan.changes);
    return plan.changes;
}

const stockIdOf = (details: Record<string, any> | undefined) => String(details?.replacementStockId ?? "").trim();

/** The filter a replacement stock unit must match to be handed out: the one markReplacementStockAsUsed takes it with. */
const takeableStockFilter = (stockId: string, firmId: string) => ({
    _id: new ObjectId(stockId),
    firmId: new ObjectId(firmId),
    status: "available",
    currentChallanId: null,
});

/**
 * The replacement units picked from stock can really be handed out. Checked with the rules, before the OTP
 * is asked for or used: a stale stock list must not cost the customer a second OTP.
 */
async function checkReplacementStockForChanges(db: Db, firmId: string, changes: PlannedStatusChange[]) {
    const fromStock = changes.filter((change) => stockIdOf(change.details));
    if (fromStock.length === 0) return;
    const refuse = (change: PlannedStatusChange, code: "invalid_details" | "stock_unavailable", reason: string, status: number) => {
        throw new HttpError(reason, status, { errors: [{ serialNumber: change.serialNumber, code, reason }] });
    };

    const chosenFor = new Map<string, PlannedStatusChange>();
    for (const change of fromStock) {
        const stockId = stockIdOf(change.details);
        if (typeof change.details.replacementStockId !== "string" || !ObjectId.isValid(stockId)) {
            refuse(change, "invalid_details", `${change.serialNumber}: The replacement unit chosen from stock is not valid. Choose it again.`, 400);
        }
        const other = chosenFor.get(stockId.toLowerCase());
        if (other) {
            refuse(change, "invalid_details", `The same replacement unit is chosen for ${other.serialNumber} and ${change.serialNumber}. Pick a different unit for one of them.`, 400);
        }
        chosenFor.set(stockId.toLowerCase(), change);
    }

    await requireModuleForAction(firmId, "stock", "rma-replacement-stock");
    for (const change of fromStock) {
        const unit = await db.collection("replacementStock").findOne(takeableStockFilter(stockIdOf(change.details), firmId), { projection: { _id: 1 } });
        if (!unit) refuse(change, "stock_unavailable", "That replacement unit is no longer available. Pick another one.", 409);
    }
}

/**
 * Says whether these status changes would be accepted, without saving anything or
 * using an OTP. The forms call it before they ask the customer for an OTP.
 */
export async function checkServiceRequestStatusChanges(serviceId: string, firmId: string, updates: StatusChangeInput[]) {
    const { db } = await connectToDatabase();
    const request = await db.collection<ServiceRequest>("serviceRequests").findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) });
    if (!request) throw new HttpError("Service request not found or access denied.", 404);
    const planned = await planChangesForRequest(db, request, firmId, updates, "manual");
    return { needsOtp: planned.some((change) => isTerminalStatus(change.effective)) };
}

const prettyStatus = (status: string) => status.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

/**
 * What a "Back from Service" entry tells the customer they owe, or 0. Only when staff ticked "tell the customer",
 * the customer pays, and the entry's own repair and courier amounts come to more than nothing.
 */
function chargesToTellCustomer(status: unknown, details: Record<string, any> | null | undefined): number {
    if (status !== "back_from_service" || !details || !isFlagSet(details.informCustomer)) return 0;
    if (readChargeTo(details.chargeTo) === "company") return 0;
    const courier = Math.max(0, parseAmount(details.inboundCourierCharge ?? details.courierCharge));
    const service = Math.max(0, parseAmount(details.serviceChargeOnReturn ?? details.repairCost));
    return Math.round((courier + service) * 100) / 100;
}

/**
 * One unit's line in the customer's `service_request_item_update` WhatsApp. Everything that sends that message
 * (a status change, a transport challan receive, both kinds of resend) builds the line here, from the stored
 * entry, so a resend reads exactly like the first message. The line stays on one line: it is a template variable.
 */
export function customerItemUpdateLine(productName: string, serialNumber: string, status: string, details?: Record<string, any> | null): string {
    const charges = chargesToTellCustomer(status, details);
    const amount = Number.isInteger(charges) ? String(charges) : charges.toFixed(2);
    return `- ${productName} (${normalizeSerial(serialNumber)}): ${prettyStatus(status)}${charges > 0 ? `, charges Rs. ${amount}` : ""}`;
}

/**
 * The one way a unit's status changes: staff in the web or mobile form, or a
 * transport challan being sent or received. Every change is checked against the
 * shared rules first, before an OTP is used or stock is taken, and is only saved
 * if the unit is still where the check found it.
 */
async function applyStatusChanges(
    serviceId: string,
    firmId: string,
    userId: string,
    updates: StatusChangeInput[],
    options: StatusChangeOptions = {}
) {
    const { otp, notifyCustomer = true, source = "manual" } = options;
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>("serviceRequests");
    const requestFilter = { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) };

    const existingRequest = await serviceRequestCollection.findOne(requestFilter);
    if (!existingRequest) throw new HttpError("Service request not found or access denied.", 404);

    const planned = await planChangesForRequest(db, existingRequest, firmId, updates, source);

    const terminalChanges = planned.filter((change) => isTerminalStatus(change.effective));
    if (terminalChanges.length > 0) {
        await verifyOtpForRequest(db, existingRequest, otp, terminalChanges.map((change) => change.serialNumber));
    }

    const firmDetails = await db.collection("firms").findOne({ _id: new ObjectId(firmId) });
    if (!firmDetails) throw new Error("Firm details not found.");

    await saveMissingUnitStatuses(db, existingRequest, withUnitStatuses(existingRequest));

    const updateTime = new Date();
    const storedUnits = existingRequest.servicedProducts.flatMap((product) => product.items);
    const newLogEntries: StatusUpdate[] = [];
    const payments: ServicePayment[] = [];
    const takenStockIds: string[] = [];
    const set: Record<string, any> = { updatedAt: updateTime };
    const arrayFilters: Record<string, any>[] = [];
    // Older RMAs kept serials with stray spaces: every stored form of the unit moves, as the check assumed.
    const storedSerialsOf = (serialNumber: string) =>
        Array.from(new Set(storedUnits.filter((unit) => normalizeSerial(unit.serialNumber) === normalizeSerial(serialNumber)).map((unit) => unit.serialNumber)));

    try {
        for (let index = 0; index < planned.length; index++) {
            const change = planned[index];
            const details: Record<string, any> = { ...change.details };
            if (source === "manual") {
                // What the server records about a change is not the form's to set.
                for (const key of SERVER_SET_DETAIL_KEYS) delete details[key];
                setChargeFromRepairLines(change.effective, details);
                if (change.effective === "gone_for_service") await saveTypedServiceCenter(firmId, details, existingRequest.rmaCode);
            }
            const storedSerials = storedSerialsOf(change.serialNumber);
            const storedSerial = storedSerials[0];

            const stockId = stockIdOf(details);
            if (stockId) {
                await requireModuleForAction(firmId, "stock", "rma-replacement-stock");
                // The check before the OTP found the unit on the shelf; someone else can still have taken it since.
                let stockItem: Awaited<ReturnType<typeof markReplacementStockAsUsed>> = null;
                try {
                    stockItem = await markReplacementStockAsUsed(stockId, firmId, serviceId, storedSerial);
                } catch (stockError) {
                    console.error(`Could not take replacement stock ${stockId} for ${change.serialNumber} on ${existingRequest.rmaCode}:`, stockError);
                }
                if (!stockItem) {
                    const reason = "That replacement unit is no longer available. Pick another one.";
                    throw new HttpError(reason, 409, { errors: [{ serialNumber: change.serialNumber, code: "stock_unavailable", reason }] });
                }
                takenStockIds.push(stockId);
                details.replacementStockId = stockId;
                details.replacements = [{ oldSerial: storedSerial, newSerial: stockItem.serialNumber }];
            }

            if (change.effective === "same_day_replacement" && change.requested === "closed") {
                details.awaitingServiceCenterReturn = true;
                details.customerHandedOver = true;
                details.closedAsReplaced = true;
            }

            // Keep item.serialNumber as the defective unit (old serial) that goes to SC.
            // Customer unit lives in details.replacements[].newSerial.
            const filterName = `unit${index}`;
            set[`servicedProducts.$[].items.$[${filterName}].status`] = change.effective;
            if (isTerminalStatus(change.effective)) set[`servicedProducts.$[].items.$[${filterName}].closedAt`] = updateTime;
            // Damage the engineer found marks the unit too. It is never unmarked here: that is done in Edit RMA.
            if (hasDamageTicks(change.effective)) {
                for (const flag of DAMAGE_FLAGS) {
                    if (isFlagSet(details[flag])) set[`servicedProducts.$[].items.$[${filterName}].${flag}`] = true;
                }
            }
            arrayFilters.push({ [`${filterName}.serialNumber`]: { $in: storedSerials }, [`${filterName}.status`]: change.from });

            newLogEntries.push({
                _id: new ObjectId(),
                status: change.effective,
                updatedAt: updateTime,
                updatedByUserId: new ObjectId(userId),
                details: {
                    ...details,
                    item: storedSerial,
                    from: change.from,
                    to: change.effective,
                    requestedStatus: change.requested,
                },
            });

            // Auto-record payment if staff entered amount while closing
            const collectedNow = Number(details.amountCollectedNow);
            if (Number.isFinite(collectedNow) && collectedNow > 0) {
                payments.push({
                    _id: new ObjectId(),
                    amount: collectedNow,
                    paymentMode: (details.paymentMode || "cash") as any,
                    paymentReference: details.paymentReference || undefined,
                    notes: details.chargeNotes || details.handoverNotes || "Collected on close",
                    collectedAt: updateTime,
                    collectedByUserId: new ObjectId(userId),
                });
            }
        }

        if (terminalChanges.length > 0) set.pendingOtp = null;
        const push: Record<string, any> = { statusUpdates: { $each: newLogEntries } };
        if (payments.length > 0) push.payments = { $each: payments };

        // Saved only if every unit is still in the status the check found it in.
        const stillThere = planned.flatMap((change) =>
            storedSerialsOf(change.serialNumber).map((serialNumber) => ({
                servicedProducts: { $elemMatch: { items: { $elemMatch: { serialNumber, status: change.from } } } },
            }))
        );
        const written = await serviceRequestCollection.updateOne(
            { ...requestFilter, $and: stillThere },
            { $set: set, $push: push } as any,
            { arrayFilters }
        );
        if (written.matchedCount === 0) {
            throw new HttpError("This service request was changed by someone else just now. Refresh it and try again.", 409);
        }
    } catch (error) {
        for (const stockId of takenStockIds) {
            try {
                await releaseReplacementStockFromRma(stockId, firmId, serviceId);
            } catch (releaseError) {
                console.error(`Could not return replacement stock ${stockId} after a failed status update on ${existingRequest.rmaCode}:`, releaseError);
            }
        }
        throw error;
    }

    // The change is saved. What follows (overall status, PDF, messages) never undoes it.
    const savedRequest = (await serviceRequestCollection.findOne(requestFilter)) ?? existingRequest;
    const updatedServicedProducts = savedRequest.servicedProducts;
    const overallStatus = calculateOverallStatus(updatedServicedProducts);
    if (savedRequest.status !== overallStatus) {
        await serviceRequestCollection.updateOne(requestFilter, { $set: { status: overallStatus } });
    }

    for (const entry of newLogEntries) await linkRmaReplacements(existingRequest, updatedServicedProducts, entry, firmId, userId);

    const contactDetails = await db.collection("contacts").findOne({ _id: existingRequest.contactId });
    const whatsAppOn = notifyCustomer && !!contactDetails?.phone && (await canSendFirmWhatsApp(firmDetails._id, "service-requests", firmDetails.enableWhatsApp));

    if (terminalChanges.length > 0) {
        try {
            const userDetails = await db.collection("users").findOne({ _id: new ObjectId(userId) });
            if (contactDetails && userDetails) {
                const allTerminalItems = updatedServicedProducts.flatMap((p) => p.items).filter((i) => OTP_TERMINAL_STATUSES.includes(i.status)).map((i) => i.serialNumber);
                const challanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, { ...savedRequest, status: overallStatus }, userDetails.name, allTerminalItems);
                await serviceRequestCollection.updateOne(requestFilter, { $set: { finalChallanUrl: challanUrl } });

                if (whatsAppOn && challanUrl) {
                    try {
                        await sendWhatsAppMessage({
                            recipient_mobile_number: contactDetails.phone,
                            messages: [{
                                kind: "template",
                                template: {
                                    name: "delivery",
                                    language: "en",
                                    components: [
                                        {
                                            type: "header",
                                            parameters: [
                                                {
                                                    type: "document",
                                                    document: {
                                                        link: challanUrl,
                                                        filename: `Delivery_Challan_${existingRequest.rmaCode}.pdf`
                                                    }
                                                }
                                            ]
                                        },
                                        {
                                            type: "body",
                                            parameters: [
                                                { type: "text", text: contactDetails.name },
                                                { type: "text", text: existingRequest.rmaCode }
                                            ]
                                        }
                                    ]
                                }
                            }]
                        });
                    } catch (notificationError) {
                        console.error(`Failed to send delivery notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
                    }
                }
            }
        } catch (challanError) {
            console.error(`The status of ${existingRequest.rmaCode} was saved, but its delivery challan could not be generated:`, challanError);
        }
    }

    // A closed unit is told by the delivery message above. Beside one, the message below goes out only
    // for the returned units whose charges staff asked to tell the customer.
    if (whatsAppOn && contactDetails) {
        const statusTexts = planned
            .map((change, index) => {
                if (terminalChanges.length > 0 && !(chargesToTellCustomer(change.requested, newLogEntries[index].details) > 0)) return null;
                const productForItem = updatedServicedProducts.find((p) => p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(change.serialNumber)));
                return productForItem ? customerItemUpdateLine(productForItem.productName, change.serialNumber, change.requested, newLogEntries[index].details) : null;
            })
            .filter((text): text is string => text !== null);

        if (statusTexts.length > 0) {
            try {
                await sendWhatsAppMessage({
                    recipient_mobile_number: contactDetails.phone,
                    messages: [{
                        kind: "template",
                        template: {
                            name: "service_request_item_update",
                            language: "en",
                            components: [
                                { type: "header", parameters: [ { type: "text", text: firmDetails.name } ] },
                                {
                                    type: "body",
                                    parameters: [
                                        { type: "text", text: contactDetails.name },
                                        { type: "text", text: existingRequest.rmaCode },
                                        { type: "text", text: statusTexts.join(", ") }
                                    ]
                                }
                            ]
                        }
                    }]
                });
            } catch (notificationError) {
                console.error(`Failed to send status update notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
            }
        }
    }

    const serialsByStatus = new Map<string, string[]>();
    for (const change of planned) {
        serialsByStatus.set(change.effective, [...(serialsByStatus.get(change.effective) ?? []), change.serialNumber]);
    }
    for (const [status, serials] of serialsByStatus) {
        let detail = `${serials.length} items`;
        if (serials.length === 1) {
            const productName = updatedServicedProducts.find((p) => p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(serials[0])))?.productName;
            detail = planned.length === 1 ? [productName, serials[0]].filter(Boolean).join(" · ") : serials[0];
        }
        await notifyRmaStatusChange(existingRequest, userId, status, { detail, notifyCustomer });
    }
    return true;
}

export async function updateServiceRequestItemStatus(
    serviceId: string,
    serialNumber: string,
    firmId: string,
    userId: string,
    newStatus: ServiceStatus,
    details: Record<string, any>,
    otp?: string,
    notifyCustomer: boolean = true,
    source: StatusChangeSource = "manual"
) {
    return applyStatusChanges(serviceId, firmId, userId, [{ serialNumber, newStatus, details }], { otp, notifyCustomer, source });
}

/**
 * One WhatsApp per RMA telling the customer which of their units are back from the service center
 * (same template as a manual status update). Called after a transport challan receive is saved. Never throws.
 */
export async function notifyCustomersItemsBackFromService(firmId: string, serialsByRequest: Map<string, Set<string>>) {
    if (serialsByRequest.size === 0) return;
    try {
        const { db } = await connectToDatabase();
        const firm = await db.collection("firms").findOne({ _id: new ObjectId(firmId) }, { projection: { name: 1, enableWhatsApp: 1 } });
        if (!firm || !(await canSendFirmWhatsApp(firmId, 'service-requests', firm.enableWhatsApp))) return;

        for (const [requestId, serials] of serialsByRequest) {
            try {
                const request = await db.collection<ServiceRequest>("serviceRequests").findOne(
                    { _id: new ObjectId(requestId), firmId: new ObjectId(firmId) },
                    { projection: { rmaCode: 1, contactId: 1, servicedProducts: 1, statusUpdates: 1 } }
                );
                if (!request) continue;
                const contact = await db.collection("contacts").findOne({ _id: request.contactId }, { projection: { name: 1, phone: 1 } });
                if (!contact?.phone) continue;

                const lines = [...serials]
                    .map((serial) => {
                        const product = request.servicedProducts.find((p) => p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(serial)));
                        // The entry the receive just wrote for the unit: the same one a resend reads.
                        const backRow = liveStatusRowsOf(request, serial).find((update) => update.status === "back_from_service");
                        return product ? customerItemUpdateLine(product.productName, serial, "back_from_service", backRow?.details) : null;
                    })
                    .filter((line): line is string => line !== null);
                if (lines.length === 0) continue;

                await sendWhatsAppMessage({
                    recipient_mobile_number: contact.phone,
                    messages: [{
                        kind: "template",
                        template: {
                            name: "service_request_item_update",
                            language: "en",
                            components: [
                                { type: "header", parameters: [{ type: "text", text: firm.name }] },
                                {
                                    type: "body",
                                    parameters: [
                                        { type: "text", text: contact.name },
                                        { type: "text", text: request.rmaCode },
                                        { type: "text", text: lines.join(", ") },
                                    ],
                                },
                            ],
                        },
                    }],
                });
            } catch (error) {
                console.error(`Failed to send back-from-service notification for RMA ${requestId}:`, error);
            }
        }
    } catch (error) {
        console.error("Failed to send back-from-service notifications:", error);
    }
}

export async function batchUpdateServiceRequestItemStatus(
    serviceId: string,
    firmId: string,
    userId: string,
    updates: StatusChangeInput[],
    otp?: string,
    notifyCustomer: boolean = true
) {
    return applyStatusChanges(serviceId, firmId, userId, updates, { otp, notifyCustomer });
}

/**
 * A unit left a transport challan that had been sent, or the challan was deleted: whatever that challan's dispatch
 * wrote for the unit (its dispatch row, or the courier share posted on a unit that was already replaced) no longer counts.
 */
export async function voidChallanDispatchRows(serviceId: string, serialNumber: string, firmId: string, userId: string, challanNumber: string) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>("serviceRequests");
    const requestFilter = { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) };
    const request = await serviceRequestCollection.findOne(requestFilter, { projection: { statusUpdates: 1 } });
    // The challan keeps the serial trimmed; an older RMA can hold it, and its rows, with stray spaces.
    const key = normalizeSerial(serialNumber);
    const rowIds = (request?.statusUpdates || [])
        .filter(
            (update) =>
                isLiveUpdate(update) &&
                normalizeSerial(update.details?.item) === key &&
                update.details?.chargeSource === "transport_challan_dispatch" &&
                update.details?.challanNumber === challanNumber
        )
        .map((update) => update._id);
    if (rowIds.length === 0) return false;

    const now = new Date();
    const result = await serviceRequestCollection.updateOne(
        requestFilter,
        {
            $set: {
                "statusUpdates.$[entry].details.reversed": true,
                "statusUpdates.$[entry].details.voided": true,
                "statusUpdates.$[entry].details.reversedAt": now,
                "statusUpdates.$[entry].details.reversalReason": `Removed from transport challan ${challanNumber}`,
                "statusUpdates.$[entry].details.reversedByUserId": new ObjectId(userId),
                updatedAt: now,
            },
        },
        { arrayFilters: [{ "entry._id": { $in: rowIds } }] }
    );
    return result.modifiedCount > 0;
}

/** Every history row that records a status of this unit, newest first: undone rows and challan-reversal rows included. */
function statusRowsOf(request: ServiceRequest, serialNumber: string): StatusUpdate[] {
    const key = normalizeSerial(serialNumber);
    return (request.statusUpdates || [])
        .map((update, index) => ({ update, index, time: new Date(update.updatedAt).getTime() || 0 }))
        .filter(({ update }) => isServiceStatus(update.status) && normalizeSerial(update.details?.item) === key)
        .sort((a, b) => b.time - a.time || b.index - a.index)
        .map(({ update }) => update);
}

/** The unit's history rows that record a real status, newest first. Notes, undone rows and challan-reversal rows are left out. */
function liveStatusRowsOf(request: ServiceRequest, serialNumber: string): StatusUpdate[] {
    return statusRowsOf(request, serialNumber).filter((update) => isLiveUpdate(update) && !("reversalOfReceiveAt" in (update.details || {})));
}

/**
 * Takes back the unit's last status change: the entry is kept in the history but
 * marked as undone (so its charges no longer count) and the unit returns to the
 * status it had before. Taking back a final status (closed, replaced, rejected) is
 * a reopen and needs a firm admin. A change made by a transport challan is undone
 * on the challan.
 */
export async function undoLastStatusChange(
    serviceId: string,
    serialNumber: string,
    firmId: string,
    actor: { id: string; role?: string },
    reason: string,
    /** Set by a transport challan taking back its own dispatch (a line removed from a sent challan). */
    byChallan?: { challanNumber: string },
    /** The status the caller saw. A second try after a lost answer would otherwise take back one status more. */
    expectedStatus?: string
) {
    const why = String(reason ?? "").trim();
    if (!why) throw new HttpError("Give the reason for undoing this status.", 400);

    const { client, db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>("serviceRequests");
    const requestFilter = { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) };
    const stored = await serviceRequestCollection.findOne(requestFilter);
    if (!stored) throw new HttpError("Service request not found or access denied.", 404);
    const request = withUnitStatuses(stored);

    const key = normalizeSerial(serialNumber);
    const matching = request.servicedProducts.flatMap((product) => product.items).filter((item) => normalizeSerial(item.serialNumber) === key);
    if (matching.length === 0) throw new HttpError(`${serialNumber} is not on this service request.`, 404);
    if (!byChallan && matching.length > 1) {
        throw new HttpError(`More than one unit on this service request has the serial number ${serialNumber}, so its status cannot be undone.`, 409);
    }
    // Units that share a placeholder serial went out on the challan together, so the challan takes them back
    // together: the ones that are still out. One that was replaced meanwhile stays as it is.
    const units = byChallan ? matching.filter((item) => item.status === "gone_for_service") : matching;
    if (units.length === 0) throw new HttpError(`${serialNumber} is not out on transport challan ${byChallan!.challanNumber}.`, 409);
    const unit = units[0];
    // Older RMAs can hold the serial with stray spaces: messages show it without them.
    const shown = normalizeSerial(unit.serialNumber);
    const storedSerials = Array.from(new Set(units.map((item) => item.serialNumber)));
    const currentStatus = unit.status;
    const isReopen = isTerminalStatus(currentStatus);
    if (expectedStatus && expectedStatus !== currentStatus) {
        throw new HttpError(`${shown} is ${statusLabel(currentStatus)} now, not ${statusLabel(expectedStatus)}. Nothing was undone. Load the service request again and check.`, 409);
    }

    const allRows = statusRowsOf(request, unit.serialNumber);
    const rows = liveStatusRowsOf(request, unit.serialNumber);
    const last = rows[0];
    if (!last) throw new HttpError(`${shown} is as it was taken in. There is nothing to undo.`, 409);
    if (last.status !== currentStatus) {
        throw new HttpError(`The history does not show how ${shown} became ${statusLabel(currentStatus)}, so it cannot be undone.`, 409);
    }

    const lastSource = String(last.details?.chargeSource || "");
    if (byChallan) {
        const isItsDispatch =
            currentStatus === "gone_for_service" &&
            lastSource === "transport_challan_dispatch" &&
            String(last.details?.challanNumber || "") === byChallan.challanNumber;
        if (!isItsDispatch) throw new HttpError(`${shown} is not out on transport challan ${byChallan.challanNumber}.`, 409);
    } else if (lastSource === "transport_challan_receive") {
        throw new HttpError(`${shown} was received on transport challan ${last.details?.challanNumber || ""}. Undo the receive on the challan.`.replace("  ", " "), 409);
    }
    if (!byChallan && lastSource === "transport_challan_dispatch") {
        throw new HttpError(`${shown} was sent on transport challan ${last.details?.challanNumber || ""}. Receive it on the challan; a sent challan is not undone here.`.replace("  ", " "), 409);
    }

    // Only a firm admin or the owner reopens; anyone else, a caller with no role included, is refused.
    if (!byChallan && isReopen && !isFirmAdminRole(actor.role)) {
        throw new HttpError(`Only a firm admin can reopen a unit that is ${statusLabel(currentStatus)}.`, 403);
    }

    // A final unit is reopened even while a challan still lists it: telling staff to receive a unit that was
    // already handed back leads nowhere. Once reopened it is live again and the challan holds it as usual.
    const lock = byChallan || isReopen ? undefined : (await getChallanLocks(db, firmId, [request._id])).get(request._id.toString())?.get(key);
    if (lock) throw new HttpError(challanLockMessage(unit.serialNumber, lock), 409);

    // Once the faulty unit has travelled to the service center after this entry, the entry stands.
    const lastTime = new Date(last.updatedAt).getTime();
    const cycles = byChallan ? [] : await getCyclesForRequestSerial(firmId, request._id, unit.serialNumber);
    const laterTrip = cycles.find((cycle) => new Date(cycle.dispatchedAt).getTime() > lastTime);
    if (laterTrip) {
        throw new HttpError(`${shown} has since been put on transport challan ${laterTrip.challanNumber}, so this status can no longer be undone.`, 409);
    }
    // A unit replaced while it was away, whose faulty unit has come back into replacement stock, is on the shelf now.
    const receivedSince = isReopen
        ? cycles.find((cycle) => cycle.status === "received" && cycle.receivedAt && new Date(cycle.receivedAt).getTime() > lastTime)
        : undefined;
    if (receivedSince) {
        throw new HttpError(
            `${shown} has since been received from the service center on transport challan ${receivedSince.challanNumber}, so it can no longer be reopened. Undo the receive on the challan first.`,
            409
        );
    }

    const earlierLive = rows[1] && !isTerminalStatus(rows[1].status) ? (rows[1].status as ServiceStatus) : undefined;
    let restoreStatus = statusBeforeChange(last);
    if (!isServiceStatus(last.details?.from) && earlierLive) restoreStatus = earlierLive;
    // The entry that put the unit into that status may have been struck out since (its challan was deleted, or its
    // receive was reversed): the unit then goes back to what its history still shows. Older rows that do not
    // name their unit are not found here, and the status the undone entry came from stands.
    // The row a reversed receive writes only says the unit is out again: the dispatch is what sent it.
    const cameFrom = allRows
        .slice(allRows.indexOf(last) + 1)
        .find((row) => row.status === restoreStatus && !("reversalOfReceiveAt" in (row.details || {})));
    if (cameFrom && !isLiveUpdate(cameFrom)) restoreStatus = earlierLive ?? "in_for_service";

    const now = new Date();
    const set: Record<string, any> = {
        "servicedProducts.$[].items.$[unit].status": restoreStatus,
        "statusUpdates.$[entry].details.reversed": true,
        "statusUpdates.$[entry].details.voided": true,
        "statusUpdates.$[entry].details.reversedAt": now,
        "statusUpdates.$[entry].details.reversalReason": why,
        "statusUpdates.$[entry].details.reversedByUserId": new ObjectId(actor.id),
        updatedAt: now,
    };
    const update: Record<string, any> = { $set: set };
    if (isReopen) update.$unset = { "servicedProducts.$[].items.$[unit].closedAt": "" };

    const note = byChallan
        ? `Removed from transport challan ${byChallan.challanNumber}: ${shown} is ${statusLabel(restoreStatus)} again.`
        : isReopen
        ? `Reopened: ${shown} was ${statusLabel(currentStatus)} and is ${statusLabel(restoreStatus)} again.`
        : `Undone: ${shown} was ${statusLabel(currentStatus)} and is ${statusLabel(restoreStatus)} again.`;
    const noteEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: "informationUpdated",
        updatedAt: now,
        updatedByUserId: new ObjectId(actor.id),
        details: {
            item: unit.serialNumber,
            note,
            changes: note,
            undoReason: why,
            undoOfUpdateId: last._id.toString(),
            undoneStatus: currentStatus,
            restoredStatus: restoreStatus,
        },
    };
    const lastDetails = last.details || {};
    const stockId = stockIdOf(lastDetails);

    // The unit, the entry, the note, the overall status and the replacement unit going back to the shelf are
    // saved together or not at all: a half-done undo could not be finished later, because the entry would
    // already be marked as undone and the next try would take back one status too many.
    let saved: ServiceRequest = request;
    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            await saveMissingUnitStatuses(db, stored, request, session);
            const written = await serviceRequestCollection.updateOne(
                {
                    ...requestFilter,
                    $and: storedSerials.map((serial) => ({
                        servicedProducts: { $elemMatch: { items: { $elemMatch: { serialNumber: serial, status: currentStatus } } } },
                    })),
                    statusUpdates: { $elemMatch: { _id: last._id, "details.reversed": { $ne: true } } },
                },
                update,
                { arrayFilters: [{ "unit.serialNumber": { $in: storedSerials }, "unit.status": currentStatus }, { "entry._id": last._id }], session }
            );
            if (written.matchedCount === 0) {
                throw new HttpError("This service request was changed by someone else just now. Refresh it and try again.", 409);
            }
            await serviceRequestCollection.updateOne(requestFilter, { $push: { statusUpdates: noteEntry } }, { session });

            const after = await serviceRequestCollection.findOne(requestFilter, { session });
            if (!after) throw new HttpError("Service request not found or access denied.", 404);
            const overallStatus = calculateOverallStatus(after.servicedProducts);
            if (after.status !== overallStatus) {
                await serviceRequestCollection.updateOne(requestFilter, { $set: { status: overallStatus } }, { session });
            }
            saved = { ...after, status: overallStatus };

            // A replacement that is taken back: its unit returns to the shelf.
            if (stockId) await releaseReplacementStockFromRma(stockId, firmId, serviceId, session);
        });
    } finally {
        await session.endSession();
    }

    // The undo is saved. The serial link and the delivery challan follow; both can be redone, and a failure
    // here never takes the undo back.
    const afterUndo = saved as ServiceRequest;
    await syncReplacementLinksOnEdit(request, afterUndo.servicedProducts, last, lastDetails, { ...lastDetails, replacements: [] }, firmId, actor.id);

    if (isReopen) {
        const stillFinal = afterUndo.servicedProducts.some((product) => product.items.some((item) => isTerminalStatus(item.status)));
        try {
            if (stillFinal) await regenerateDeliveryChallanForTerminalItems(serviceId, firmId);
            else if (afterUndo.finalChallanUrl) await serviceRequestCollection.updateOne(requestFilter, { $unset: { finalChallanUrl: "" } });
        } catch (error) {
            console.error(`Could not refresh the delivery challan after reopening ${shown} on ${request.rmaCode}:`, error);
        }
    }

    return { serialNumber: unit.serialNumber, undoneStatus: currentStatus, restoredStatus: restoreStatus, reopened: isReopen };
}

export async function generateAndSendOtp(
    serviceId: string,
    firmId: string,
    serialNumbers: string[]
): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!request) throw new HttpError("Service request not found or access denied.", 404);

    // No code is sent for a unit that is not on the request or is already final.
    const units = withUnitStatuses(request).servicedProducts.flatMap((product) => product.items);
    for (const serial of serialNumbers) {
        const unit = units.find((item) => normalizeSerial(item.serialNumber) === normalizeSerial(serial));
        if (!unit) throw new HttpError(`${serial} is not on this service request.`, 404);
        if (isTerminalStatus(unit.status)) throw new HttpError(`${serial} is already ${statusLabel(unit.status)}. No OTP is needed for it.`, 409);
    }

    const lastSentAt = request.pendingOtp?.generatedAt;
    if (lastSentAt && Date.now() - new Date(lastSentAt).getTime() < RMA_OTP_RESEND_COOLDOWN_SECONDS * 1000) {
        throw new HttpError("Please wait a moment before sending another OTP.", 429);
    }

    // Resends are capped while the previous code is still live, so a code can't be refreshed forever to reset its guess counter.
    const previous = request.pendingOtp && new Date(request.pendingOtp.expiry) > new Date() ? request.pendingOtp : null;
    const resendCount = (previous?.resendCount ?? 0) + 1;
    if (resendCount > RMA_OTP_MAX_RESENDS) {
        throw new HttpError("OTP resend limit reached. Wait a few minutes before sending another.", 429);
    }

    const contact = await db.collection('contacts').findOne({ _id: request.contactId });
    if (!contact) throw new HttpError("Contact not found.", 400);
    if (!contact.phone) throw new HttpError("This contact does not have a phone number to send an OTP to.", 400);

    const otp = generateOtp();
    const expiry = new Date(Date.now() + 5 * 60 * 1000); 

    const pendingOtp: PendingOtp = {
        code: otp,
        expiry,
        generatedAt: new Date(),
        attempts: 0,
        resendCount,
        serialNumbers: serialNumbers.slice().sort()
    };

    let sent = false;
    try {
        sent = await sendWhatsAppMessage({
            recipient_mobile_number: contact.phone,
            customer_name: contact.name || "Customer",
            messages: [
                {
                    kind: "template",
                    template: {
                        name: "service_closure_otp",
                        language: "en",
                        components: [
                            {
                                type: "body",
                                parameters: [
                                    { type: "text", text: otp }
                                ]
                            },
                            {
                                type: "button",
                                sub_type: "url",
                                index: "0",
                                parameters: [
                                    { type: "text", text: otp }
                                ]
                            }
                        ]
                    }
                }
            ]
        });
    } catch (notificationError) {
        console.error(`Failed to send OTP for RMA ${request.rmaCode}. Error:`, notificationError);
    }
    // sendWhatsAppMessage reports a rejected or failed send by returning false, not by throwing.
    if (!sent) {
        throw new HttpError("Failed to send OTP via WhatsApp. Please try again.", 502);
    }

    // Saved only once the OTP has actually gone out, so a failed resend doesn't
    // invalidate a code the customer already received (same order as on-site closure OTP).
    await serviceRequestCollection.updateOne(
        { _id: new ObjectId(serviceId) },
        { $set: { pendingOtp: pendingOtp } }
    );

    return true;
}

/**
 * Rebuilds the RMA slip (and, for RMAs with closed/rejected/replaced units, the delivery challan) of every
 * OTHER request that belongs to [contactId], so a corrected phone number or address shows on the old ones too.
 * Named fields, not positions: the ids are all plain strings and are easy to swap.
 */
export async function bulkUpdatePdfsForContact({ contactId, firmId, currentServiceId }: { contactId: string; firmId: string; currentServiceId: string }): Promise<number> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId), firmId: new ObjectId(firmId) });
    if (!firmDetails || !contactDetails) throw new Error("Could not find firm or contact details.");

    const otherRequests = await serviceRequestCollection.find({
        firmId: new ObjectId(firmId),
        contactId: new ObjectId(contactId),
        _id: { $ne: new ObjectId(currentServiceId) }
    }).toArray();

    const updatePromises = otherRequests.map(async (req) => {
        const updatePayload: { rmaSlipUrl?: string; finalChallanUrl?: string | null } = {};

        const newRmaSlipUrl = await regeneratePdfsForRequest(req, db, firmDetails, contactDetails, false);
        if (newRmaSlipUrl) {
            updatePayload.rmaSlipUrl = newRmaSlipUrl;
        }

        if (OTP_TERMINAL_STATUSES.includes(req.status)) {
            const newChallanUrl = await regeneratePdfsForRequest(req, db, firmDetails, contactDetails, true);
            if (newChallanUrl) {
                updatePayload.finalChallanUrl = newChallanUrl;
            }
        }

        if (Object.keys(updatePayload).length > 0) {
            return serviceRequestCollection.updateOne({ _id: req._id }, { $set: updatePayload });
        }
    });

    await Promise.all(updatePromises.filter(p => p));
    return otherRequests.length;
}

const buildFullServiceRequestPipeline = (matchStage: Record<string, any>) => [
    matchStage,
    { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
    { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
    { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
    { $addFields: { id: { $toString: '$_id' } } },
    { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'updaterDetails' } },
    { $unwind: { path: "$updaterDetails", preserveNullAndEmptyArrays: true } },
    {
        $group: {
            _id: '$_id',
            doc: { $first: '$$ROOT' },
            requesterInfo: { $first: '$requesterInfo' },
            creatorDetails: { $first: '$creatorDetails' },
            statusUpdates: {
                $push: {
                    $cond: [
                        { $ifNull: ['$statusUpdates', false] },
                        {
                            _id: '$statusUpdates._id',
                            status: '$statusUpdates.status',
                            updatedAt: '$statusUpdates.updatedAt',
                            updatedBy: '$updaterDetails.name',
                            details: '$statusUpdates.details',
                            editedAt: '$statusUpdates.editedAt',
                            editedByUserId: '$statusUpdates.editedByUserId'
                        },
                        "$$REMOVE"
                    ]
                }
            }
        }
    },
    { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'statusUpdates.editedByUserId', foreignField: '_id', as: 'editorDetails' } },
    { $unwind: { path: "$editorDetails", preserveNullAndEmptyArrays: true } },
    {
        $group: {
            _id: '$_id',
            doc: { $first: '$doc' },
            requesterInfo: { $first: '$requesterInfo' },
            creatorDetails: { $first: '$creatorDetails' },
            statusUpdates: {
                $push: {
                    $cond: [
                        { $ifNull: ['$statusUpdates', false] },
                        {
                            id: { $toString: '$statusUpdates._id' },
                            status: '$statusUpdates.status',
                            updatedAt: '$statusUpdates.updatedAt',
                            updatedBy: '$statusUpdates.updatedBy',
                            details: '$statusUpdates.details',
                            editedAt: '$statusUpdates.editedAt',
                            editedBy: { $ifNull: ['$editorDetails.name', null] }
                        },
                        "$$REMOVE"
                    ]
                }
            }
        }
    },
    { $unwind: { path: "$doc.serviceCenterStatusUpdates", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'doc.serviceCenterStatusUpdates.updatedByUserId', foreignField: '_id', as: 'scUpdaterDetails' } },
    { $unwind: { path: "$scUpdaterDetails", preserveNullAndEmptyArrays: true } },
    {
        $group: {
            _id: '$_id',
            doc: { $first: '$doc' },
            requesterInfo: { $first: '$requesterInfo' },
            creatorDetails: { $first: '$creatorDetails' },
            statusUpdates: { $first: '$statusUpdates' },
            serviceCenterStatusUpdates: {
                $push: {
                    $cond: [
                        { $ifNull: ['$doc.serviceCenterStatusUpdates', false] },
                        {
                            _id: '$doc.serviceCenterStatusUpdates._id',
                            status: '$doc.serviceCenterStatusUpdates.status',
                            updatedAt: '$doc.serviceCenterStatusUpdates.updatedAt',
                            updatedBy: '$scUpdaterDetails.name',
                            details: '$doc.serviceCenterStatusUpdates.details',
                        },
                        "$$REMOVE"
                    ]
                }
            },
            servicedProducts: { $first: '$doc.servicedProducts' }
        }
    },
    {
        $project: {
            _id: 0,
            id: { $toString: '$_id' },
            rmaCode: '$doc.rmaCode',
            requesterInfo: 1,
            servicedProducts: {
                $map: {
                    input: "$servicedProducts",
                    as: "p",
                    in: {
                        productId: { $toString: '$$p.productId' },
                        productName: '$$p.productName',
                        modelNo: '$$p.modelNo',
                        companyId: { $toString: '$$p.companyId' },
                        companyName: '$$p.companyName',
                        quantity: '$$p.quantity',
                        items: {
                            $map: {
                                input: '$$p.items',
                                as: "i",
                                in: {
                                    serialNumber: '$$i.serialNumber',
                                    problemDescription: '$$i.problemDescription',
                                    purchaseDate: '$$i.purchaseDate',
                                    inWarranty: '$$i.inWarranty',
                                    waterDamage: { $ifNull: ['$$i.waterDamage', false] },
                                    physicalDamage: { $ifNull: ['$$i.physicalDamage', false] },
                                    serviceCharge: '$$i.serviceCharge',
                                    status: '$$i.status',
                                    closedAt: '$$i.closedAt',
                                    serviceCenterStatus: {
                                        $let: {
                                            vars: {
                                                itemUpdates: {
                                                    $filter: {
                                                        input: { $ifNull: ["$serviceCenterStatusUpdates", []] },
                                                        as: "update",
                                                        cond: { $eq: ["$$update.details.item", "$$i.serialNumber"] }
                                                    }
                                                }
                                            },
                                            in: { $arrayElemAt: ["$$itemUpdates.status", -1] }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            billReferenceNo: '$doc.billReferenceNo',
            billImage: '$doc.billImageUrl',
            status: '$doc.status',
            statusUpdates: '$statusUpdates',
            serviceCenterStatusUpdates: {
                $map: {
                    input: '$serviceCenterStatusUpdates', as: 'update', in: {
                        id: { $toString: '$$update._id' },
                        status: '$$update.status',
                        updatedAt: '$$update.updatedAt',
                        updatedBy: '$$update.updatedBy',
                        details: '$$update.details'
                    }
                }
            },
            createdBy: { $ifNull: ['$creatorDetails.name', 'Unknown'] },
            createdAt: '$doc.createdAt',
            updatedAt: '$doc.updatedAt',
            overallServiceCharge: { $ifNull: ['$doc.overallServiceCharge', 0] },
            rmaSlipUrl: '$doc.rmaSlipUrl',
            finalChallanUrl: '$doc.finalChallanUrl',
            payments: { $ifNull: ['$doc.payments', []] },
            contactId: { $toString: '$doc.contactId' },
        }
    }
];

export async function getServiceRequestsByFirm(firmId: string) {
    const { db } = await connectToDatabase();
    const matchStage = { $match: { firmId: new ObjectId(firmId) } };
    const pipeline = buildFullServiceRequestPipeline(matchStage);
    const requests = await db.collection('serviceRequests').aggregate(pipeline).toArray();
    return attachChallanLocks(firmId, await attachPaymentCollectors(db, requests.map((req) => attachCollectibleBreakdown(withUnitStatuses(req)))));
}

export async function getServiceRequestById(serviceId: string, firmId: string): Promise<any | null> {
    const { db } = await connectToDatabase();
    const matchStage = { $match: { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) } };
    const pipeline = buildFullServiceRequestPipeline(matchStage);
    const requests = await db.collection('serviceRequests').aggregate(pipeline).toArray();
    if (requests.length === 0) return null;
    return (await attachChallanLocks(firmId, await attachPaymentCollectors(db, [attachCollectibleBreakdown(withUnitStatuses(requests[0]))])))[0];
}

/**
 * Pairs each submitted item with the stored item it is, so a corrected serial keeps its status, history and charges.
 * The web and mobile forms send no item ids, so identity is found in this order, each stored item used once:
 *  1. `previousSerialNumber` on the submitted item (explicit: the serial the form loaded), when it names an unused stored item;
 *  2. the same serial (duplicate placeholder serials still pair up one-to-one);
 *  3. only when exactly one item of a product is left unmatched on both sides (stored and submitted, same product id),
 *     the two are the same item with a corrected serial. With several left over nothing is guessed: they start fresh.
 */
function matchStoredItems(stored: ServicedProduct[], submitted: any[]): Map<any, ServicedItem> {
    const used = new Set<ServicedItem>();
    const matched = new Map<any, ServicedItem>();
    const pairUp = (raw: any, candidate: ServicedItem | undefined) => {
        if (!candidate || used.has(candidate)) return false;
        used.add(candidate);
        matched.set(raw, candidate);
        return true;
    };
    const allStored = stored.flatMap((p) => p.items);
    const findUnused = (serial: unknown) => {
        const key = normalizeSerial(String(serial ?? ""));
        return allStored.find((i) => !used.has(i) && normalizeSerial(i.serialNumber) === key);
    };
    const rawItems = submitted.flatMap((p) => p.items as any[]);
    for (const raw of rawItems) {
        if (typeof raw?.previousSerialNumber === "string" && raw.previousSerialNumber.trim()) pairUp(raw, findUnused(raw.previousSerialNumber));
    }
    for (const raw of rawItems) {
        if (!matched.has(raw)) pairUp(raw, findUnused(raw?.serialNumber));
    }
    for (const product of submitted) {
        const left = (product.items as any[]).filter((raw) => !matched.has(raw));
        const sameProduct = stored.filter((p) => String(p.productId) === String(product.productId));
        const leftStored = sameProduct.flatMap((p) => p.items.filter((i) => !used.has(i)));
        if (left.length === 1 && leftStored.length === 1) pairUp(left[0], leftStored[0]);
    }
    return matched;
}

/**
 * The products / items of an RMA after the "edit details" form, built from an allow-list of editable fields.
 *
 * The form posts the whole list back, but an item's progress (status, closedAt, which service center took it, ...)
 * is changed only by the status routes, which check the customer's OTP. So those fields are carried over from the stored
 * item, never read from the request body; a new item always starts as 'in_for_service'.
 * Items are matched to the stored ones by `matchStoredItems` (identity, not only serial), so correcting a serial keeps the
 * item's status, history and charges. Catalogue ids must belong to the caller's firm.
 */
async function sanitizeEditedProducts(
    db: Db,
    firmId: string,
    existingRequest: ServiceRequest,
    submitted: unknown,
    anchorMode: "off" | "shadow" | "on" = "off",
    /** Receives each item's purchase date exactly as submitted (the anchor judges it, not `new Date(string)`). */
    typedDates?: Map<ServicedItem, unknown>,
    /** Receives, for each submitted item that is an existing stored one, that stored item (also when its serial was corrected). */
    matches?: Map<ServicedItem, ServicedItem>
): Promise<ServicedProduct[]> {
    if (!Array.isArray(submitted) || submitted.length === 0 || submitted.length > 100) {
        throw new HttpError("At least one product is required.", 400);
    }
    const text = (value: unknown, field: string, max = 200) => optionalString(value, field, max) ?? "";

    const productIds = new Set<string>();
    const companyIds = new Set<string>();
    const products = submitted.map((raw: any) => {
        if (!raw || typeof raw !== "object" || !Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > 500) {
            throw new HttpError("Each product needs at least one item.", 400);
        }
        productIds.add(requireObjectId(raw.productId, "productId").toString());
        companyIds.add(requireObjectId(raw.companyId, "companyId").toString());
        return raw;
    });

    const firmObjectId = new ObjectId(firmId);
    const [ownedProducts, ownedCompanies] = await Promise.all([
        db.collection("products").countDocuments({ _id: { $in: [...productIds].map((id) => new ObjectId(id)) }, firmId: firmObjectId }),
        db.collection("companies").countDocuments({ _id: { $in: [...companyIds].map((id) => new ObjectId(id)) }, firmId: firmObjectId }),
    ]);
    if (ownedProducts !== productIds.size || ownedCompanies !== companyIds.size) {
        throw new HttpError("A selected product or company does not belong to this firm.", 400);
    }

    const storedFor = matchStoredItems(existingRequest.servicedProducts, products);

    return products.map((product): ServicedProduct => ({
        productId: new ObjectId(product.productId),
        productName: text(product.productName, "Product name"),
        model: text(product.model ?? product.modelNo, "Model"),
        modelNo: text(product.modelNo ?? product.model, "Model"),
        companyId: new ObjectId(product.companyId),
        companyName: text(product.companyName, "Company name"),
        quantity: product.items.length,
        items: product.items.map((rawItem: any): ServicedItem => {
            const serialNumber = normalizeSerial(requireString(rawItem?.serialNumber, "Serial number", 120));
            const stored = storedFor.get(rawItem);
            const renamed = !!stored && normalizeSerial(stored.serialNumber) !== serialNumber;
            const serviceCharge = Number(rawItem.serviceCharge);
            // Mode on: a closed job is untouched, so its warranty flag and charge never come from the form (the purchase
            // date is restored by the anchor step). Other modes keep today's behaviour.
            const keepClosed = anchorMode === "on" && !!stored && OTP_TERMINAL_STATUSES.includes(stored.status);
            // The damage ticks are editable, but a form that does not send them (the mobile app posts the whole list
            // without them) must not clear them: then the unit keeps what is stored.
            const damageFlag = (key: "waterDamage" | "physicalDamage") =>
                rawItem[key] === undefined || rawItem[key] === null ? isFlagSet(stored?.[key]) : isFlagSet(rawItem[key]);
            const item: ServicedItem = {
                // Progress fields (status, closedAt, acceptedByServiceCenterId, ...) come only from the stored item.
                ...(stored ?? { status: "in_for_service" as ServiceStatus }),
                serialNumber,
                problemDescription: text(rawItem.problemDescription, "Problem description", 1000),
                purchaseDate: renamed && keepClosed ? stored!.purchaseDate ?? (rawItem.purchaseDate ? new Date(rawItem.purchaseDate) : null) : rawItem.purchaseDate ? new Date(rawItem.purchaseDate) : null,
                inWarranty: keepClosed ? stored!.inWarranty : Boolean(rawItem.inWarranty),
                waterDamage: damageFlag("waterDamage"),
                physicalDamage: damageFlag("physicalDamage"),
                serviceCharge: keepClosed ? stored!.serviceCharge : Number.isFinite(serviceCharge) && serviceCharge >= 0 ? serviceCharge : 0,
            };
            typedDates?.set(item, renamed && keepClosed ? item.purchaseDate : rawItem.purchaseDate);
            if (stored) matches?.set(item, stored);
            return item;
        }),
    }));
}

/** What the intake screens need per item after a save: the date the job stores and whether it came from an anchor. */
export function intakeItems(products: ServicedProduct[]) {
    return products.flatMap((p) =>
        p.items.map((i: any) => ({
            serialNumber: i.serialNumber,
            purchaseDate: i.purchaseDate ?? null,
            purchaseDateSource: i.purchaseDateSource ?? null,
            anchored: i.purchaseDateSource === "anchor" || i.purchaseDateSource === "inherited",
            ...(i.typedPurchaseDate ? { typedPurchaseDate: i.typedPurchaseDate } : {}),
        }))
    );
}

/**
 * The edit form posts every item with a date. Under the anchor an item keeps the anchored date (except the same-job fix),
 * a closed item keeps what it stored, and a new or renamed serial is registered like a new item.
 */
async function applyAnchorsOnEdit(args: {
    db: Db;
    mode: "shadow" | "on";
    firmId: string;
    userId: string;
    existing: ServiceRequest;
    contactId: ObjectId;
    products: ServicedProduct[];
    job: JobRef;
    typedDates: Map<ServicedItem, unknown>;
    /** Each item that is an existing stored one (a corrected serial still maps to its stored item). */
    matches: Map<ServicedItem, ServicedItem>;
}) {
    const { db, mode, firmId, userId, products, job, typedDates, matches } = args;
    const contact = await db.collection("contacts").findOne({ _id: args.contactId, firmId: new ObjectId(firmId) }, { projection: { name: 1, phone: 1 } });
    const owner = { contactId: args.contactId, phoneDigits: localPhoneDigits(contact?.phone), name: String(contact?.name ?? "") };
    const ctxFor = (p: ServicedProduct): AnchorCtx => ({ mode, userId, owner, companyId: p.companyId, companyName: p.companyName, productId: p.productId, productName: p.productName });

    // A corrected serial is a new registration of the new serial (its date stays the item's own for a closed item), not an existing one.
    const priorOf = (item: ServicedItem) => {
        const stored = matches.get(item);
        return stored && normalizeSerial(stored.serialNumber) === normalizeSerial(item.serialNumber) ? stored : undefined;
    };
    const rows = products.flatMap((p) => p.items.map((item) => ({ product: p, item, prior: priorOf(item) })));

    if (mode === "on") {
        for (const { product, item, prior } of rows) {
            if (prior) continue; // an existing item is not a new registration
            await assertRegistrationPossible(firmId, item.serialNumber, typedDates.get(item), ctxFor(product));
        }
    }
    for (const { product, item, prior } of rows) {
        const closed = !!prior && OTP_TERMINAL_STATUSES.includes(prior.status);
        let result;
        try {
            result = await resolveForEdit({
                firmId,
                serial: item.serialNumber,
                typedDate: typedDates.get(item),
                storedDate: prior?.purchaseDate ?? null,
                job,
                existedBefore: !!prior,
                closed: mode === "on" && closed,
                ctx: ctxFor(product),
            });
        } catch (error) {
            // Shadow never fails a save because of the anchor: the item keeps what was typed.
            if (mode === "on") throw error;
            console.error(`[serial-anchor] shadow: could not check ${item.serialNumber} on ${job.code}:`, error);
            continue;
        }
        if (mode === "on" && closed) {
            item.purchaseDate = prior!.purchaseDate;
            continue;
        }
        if (result.status === "placeholder" || (result.status === "existing" && !result.anchorKey)) continue;
        const target = item as any;
        for (const key of ["typedPurchaseDate", "anchorCheck"]) delete target[key];
        if (mode === "on") item.purchaseDate = result.jobDate; // shadow keeps the typed date exactly as mode off does
        Object.assign(target, anchorJobFields(result));
    }
}

/** A unit whose serial number is being corrected, or (`to` null) that is being taken off the RMA. */
type UnitSerialChange = { from: string; to: string | null; status?: string };
/** A corrected serial that has to follow outside the RMA document: the stored forms it replaces, and the new serial. */
type SerialCarry = { from: string[]; to: string };

/**
 * The one check for every place that changes a unit's serial number or takes a unit off the RMA: the Edit RMA
 * form, an edited history entry and the single-item status route. The transport challans, their trips (repair
 * cycles) and replacement stock know a unit by its RMA and serial number, so:
 *  - a unit a challan still holds (not received back) keeps its serial and stays on the RMA;
 *  - a unit whose trips are all received may be corrected. What is returned here is then saved with the RMA
 *    (`saveWithSerialCarries`), so the challan lock and the undo checks still find the unit under its new serial.
 * `stillUsed` holds the serials that units keep after the change: units that share a placeholder serial share
 * their trips, which stay with the units that keep the serial.
 */
async function checkUnitSerialChanges(
    db: Db,
    firmId: string,
    request: ServiceRequest,
    changes: UnitSerialChange[],
    stillUsed: ReadonlySet<string> = new Set()
): Promise<SerialCarry[]> {
    // The forms post every unit back: only the ones that are removed or get another serial are looked at.
    const real = changes.filter((change) => change.to === null || (normalizeSerial(change.to) && normalizeSerial(change.to) !== normalizeSerial(change.from)));
    if (real.length === 0) return [];
    const locks = (await getChallanLocks(db, firmId, [request._id])).get(request._id.toString());
    for (const change of real) {
        const lock = locks?.get(normalizeSerial(change.from));
        // Units that share a placeholder serial: a sent challan moved its units on, so one that is still In for
        // Service is not the one it holds, and may be corrected while another unit keeps the serial.
        const notTheChallansUnit = !!lock?.sent && change.status === "in_for_service" && stillUsed.has(normalizeSerial(change.from));
        if (lock && !notTheChallansUnit) throw new HttpError(challanSerialLockMessage(normalizeSerial(change.from), lock, change.to === null ? "remove" : "correct"), 409);
    }

    const renames = real.filter((change) => change.to !== null).map((change) => ({ from: change.from, to: normalizeSerial(change.to) }));
    if (renames.length === 0) return [];

    const cycles = await getCyclesForRequestSerials(firmId, request._id, renames.flatMap((rename) => [rename.from, rename.to]));
    const cyclesOf = (serial: string) => cycles.filter((cycle) => normalizeSerial(cycle.originalSerialNumber) === normalizeSerial(serial));
    const carries: SerialCarry[] = [];
    for (const rename of renames) {
        const taken = cyclesOf(rename.to)[0];
        if (taken) {
            throw new HttpError(
                `${rename.to} has already been on transport challan ${taken.challanNumber} for this service request, so ${normalizeSerial(rename.from)} cannot be given that serial number.` +
                    (renames.some((other) => normalizeSerial(other.from) === rename.to)
                        ? " Correct one serial number at a time; to swap two, go through a temporary serial number."
                        : ""),
                409
            );
        }
        if (stillUsed.has(normalizeSerial(rename.from))) continue;
        const forms = Array.from(new Set([rename.from, normalizeSerial(rename.from)]));
        const known =
            cyclesOf(rename.from).length > 0 ||
            (await db.collection("replacementStock").countDocuments(
                {
                    firmId: new ObjectId(firmId),
                    $or: [
                        { serviceRequestId: request._id, originalSerialNumber: { $in: forms } },
                        { "origin.serviceRequestId": request._id, "origin.originalSerialNumber": { $in: forms } },
                    ],
                },
                { limit: 1 }
            )) > 0;
        if (known) carries.push({ from: forms, to: rename.to });
    }
    return carries;
}

/** A corrected serial follows to the unit's trips, its transport challan lines and the replacement stock records of this RMA. */
async function carrySerialChanges(db: Db, firmId: string, requestId: ObjectId, carries: SerialCarry[], session: ClientSession) {
    const firmObjectId = new ObjectId(firmId);
    for (const carry of carries) {
        await renameCyclesForRequestSerial(firmId, requestId, carry.from, carry.to, session);
        await db.collection("transportChallans").updateMany(
            { firmId: firmObjectId, items: { $elemMatch: { serviceRequestId: requestId, serialNumber: { $in: carry.from } } } },
            { $set: { "items.$[line].serialNumber": carry.to } },
            { arrayFilters: [{ "line.serviceRequestId": requestId, "line.serialNumber": { $in: carry.from } }], session }
        );
        // The faulty unit's own stock record, and the unit given out in its place, both name the serial they belong to.
        await db.collection("replacementStock").updateMany(
            { firmId: firmObjectId, serviceRequestId: requestId, originalSerialNumber: { $in: carry.from } },
            { $set: { originalSerialNumber: carry.to } },
            { session }
        );
        // A returned unit that was later given out on another RMA remembers where it came from.
        await db.collection("replacementStock").updateMany(
            { firmId: firmObjectId, "origin.serviceRequestId": requestId, "origin.originalSerialNumber": { $in: carry.from } },
            { $set: { "origin.originalSerialNumber": carry.to } },
            { session }
        );
    }
}

/** Saves the RMA. When a corrected serial has to follow elsewhere, both are saved in one transaction or not at all. */
async function saveWithSerialCarries(firmId: string, requestId: ObjectId, carries: SerialCarry[], save: (session?: ClientSession) => Promise<void>) {
    if (carries.length === 0) return save();
    const { client, db } = await connectToDatabase();
    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            await save(session);
            await carrySerialChanges(db, firmId, requestId, carries, session);
        });
    } catch (error) {
        // The trips are unique per RMA, serial and product: another unit took this serial at the same moment.
        if ((error as { code?: number })?.code === 11000) {
            throw new HttpError("That serial number is already used by a transport challan of this service request. Nothing was changed.", 409);
        }
        throw error;
    } finally {
        await session.endSession();
    }
}

export async function updateServiceRequestInfo(
    serviceId: string, firmId: string, userId: string, updateData: any
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = withUnitStatuses(await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    }));
    if (!existingRequest) throw new HttpError("Service request not found or access denied.", 404);

    const { billReferenceNo, overallServiceCharge } = updateData;
    const contactObjectId = requireObjectId(updateData.contactId, "contactId");
    const anchorMode = await getAnchorMode(firmId);
    const typedDates = new Map<ServicedItem, unknown>();
    const matches = new Map<ServicedItem, ServicedItem>();
    const servicedProducts = await sanitizeEditedProducts(db, firmId, existingRequest, updateData.servicedProducts, anchorMode, typedDates, matches);

    // The form posts the whole list back. A stored unit that no submitted row matched is being removed; a matched
    // one whose serial differs is being corrected. Both are checked before anything is registered or saved.
    const keptUnits = new Set(matches.values());
    const removedUnits = existingRequest.servicedProducts.flatMap((p) => p.items).filter((item) => !keptUnits.has(item));
    const serialsAfterEdit = new Set(servicedProducts.flatMap((p) => p.items.map((i) => normalizeSerial(i.serialNumber))));
    const serialCarries = await checkUnitSerialChanges(
        db,
        firmId,
        existingRequest,
        [
            ...removedUnits.map((item) => ({ from: item.serialNumber, to: null, status: item.status })),
            ...Array.from(matches, ([item, stored]) => ({ from: stored.serialNumber, to: item.serialNumber, status: stored.status })),
        ],
        serialsAfterEdit
    );
    // A new unit may not take the serial of a unit a challan holds: the challan could no longer tell them apart.
    const addedUnits = servicedProducts.flatMap((p) => p.items).filter((item) => !matches.has(item));
    if (addedUnits.length > 0) {
        const locks = (await getChallanLocks(db, firmId, [existingRequest._id])).get(existingRequest._id.toString());
        for (const item of addedUnits) {
            const lock = locks?.get(normalizeSerial(item.serialNumber));
            if (!lock) continue;
            throw new HttpError(
                `${normalizeSerial(item.serialNumber)} is ${lock.sent ? "out on" : "on"} transport challan ${lock.challanNumber}. Give the new unit another serial number.`,
                409
            );
        }
    }
    for (const item of removedUnits) {
        // A unit that has moved on leaves the RMA only after its status changes are undone: removing it and adding
        // it again would otherwise turn a closed unit into a fresh one, with no OTP and no Reopen.
        const moved = isServiceStatus(item.status) && item.status !== "in_for_service";
        const hasHistory = !serialsAfterEdit.has(normalizeSerial(item.serialNumber)) && liveStatusRowsOf(existingRequest, item.serialNumber).length > 0;
        if (moved || hasHistory) {
            throw new HttpError(
                `${normalizeSerial(item.serialNumber)} is ${statusLabel(item.status || "in_for_service")}. Undo its status changes before removing it from the service request.`,
                409
            );
        }
    }

    const updateTime = new Date();
    const anchorJob: JobRef = { kind: "rma", id: existingRequest._id.toString(), code: existingRequest.rmaCode };
    if (anchorMode !== "off") {
        await applyAnchorsOnEdit({ db, mode: anchorMode, firmId, userId, existing: existingRequest, contactId: contactObjectId, products: servicedProducts, job: anchorJob, typedDates, matches });
    }

    // Detect item serial renames so status-update / replacement history stays searchable.
    const oldSerials = existingRequest.servicedProducts.flatMap((p) =>
        p.items.map((i) => normalizeSerial(i.serialNumber))
    );
    const newSerials = (servicedProducts as ServicedProduct[]).flatMap((p) =>
        p.items.map((i) => normalizeSerial(i.serialNumber))
    );
    const serialRenameMap = new Map<string, string>();
    for (const [item, stored] of matches) {
        const from = normalizeSerial(stored.serialNumber);
        const to = normalizeSerial(item.serialNumber);
        if (from && to && from !== to) serialRenameMap.set(from, to);
    }

    let statusUpdates = existingRequest.statusUpdates || [];
    if (serialRenameMap.size > 0) {
        statusUpdates = statusUpdates.map((u) => {
            const details = { ...(u.details || {}) };
            // Rows of an older RMA can hold the serial with stray spaces: they follow the unit all the same.
            if (details.item && serialRenameMap.has(normalizeSerial(details.item))) {
                details.item = serialRenameMap.get(normalizeSerial(details.item));
            }
            if (Array.isArray(details.replacements)) {
                details.replacements = details.replacements.map((r: any) => ({
                    ...r,
                    oldSerial: serialRenameMap.get(normalizeSerial(r?.oldSerial)) || r?.oldSerial,
                }));
            }
            return { ...u, details };
        });
    }

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: "informationUpdated",
        updatedAt: updateTime,
        updatedByUserId: new ObjectId(userId),
        details: {
            changes: "Service request details were updated.",
            ...(serialRenameMap.size > 0
                ? {
                      serialRenames: Array.from(serialRenameMap.entries()).map(
                          ([from, to]) => ({ from, to })
                      ),
                  }
                : {}),
        },
    };

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: contactObjectId, firmId: new ObjectId(firmId) });
    const userDetails = await db.collection('users').findOne({ _id: existingRequest.createdByUserId });
    const actorName = (await db.collection('users').findOne({ _id: new ObjectId(userId), firmId: new ObjectId(firmId) }, { projection: { name: 1 } }))?.name ?? "staff";
    // One history line per corrected serial, so the item's history reads "Serial corrected from X to Y by <user>".
    const renameLogs: StatusUpdate[] = Array.from(serialRenameMap.entries()).map(([from, to]) => ({
        _id: new ObjectId(),
        status: "informationUpdated",
        updatedAt: updateTime,
        updatedByUserId: new ObjectId(userId),
        details: { item: to, changes: `Serial corrected from ${from} to ${to} by ${actorName}`, serialCorrection: { from, to } },
    }));

    if (!firmDetails || !contactDetails || !userDetails) {
        throw new Error("Could not find firm, contact, or user details for PDF regeneration.");
    }

    const newRmaSlipUrl = await generateRmaSlip(
        db,
        firmDetails,
        contactDetails,
        { ...existingRequest, servicedProducts, overallServiceCharge },
        userDetails.name
    );

    const updateOperation = {
        $set: {
            contactId: contactObjectId,
            billReferenceNo,
            overallServiceCharge: Number(overallServiceCharge) || 0,
            servicedProducts,
            // Units can be added or removed here, so the overall status is worked out again (left alone on an
            // RMA from before units had a status of their own).
            status: servicedProducts.every((p) => p.items.every((i) => isServiceStatus(i.status))) ? calculateOverallStatus(servicedProducts) : existingRequest.status,
            statusUpdates: [...statusUpdates, newLogEntry, ...renameLogs],
            rmaSlipUrl: newRmaSlipUrl,
            updatedAt: updateTime,
        },
    };

    await saveWithSerialCarries(firmId, existingRequest._id, serialCarries, async (session) => {
        await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation, { session });
    });

    if (anchorMode !== "off") {
        const kept = new Set(newSerials.map((x) => serialKeyOf(x)));
        for (const serial of oldSerials) {
            if (!kept.has(serialKeyOf(serial))) await releaseAnchorIfOrphan(firmId, serial, anchorJob, { mode: anchorMode });
        }
    }

    if (contactDetails.phone) {
        await notifyRmaInfoUpdated(
            { _id: existingRequest._id, rmaCode: existingRequest.rmaCode, firmId: existingRequest.firmId },
            userId,
            contactDetails.phone
        );
    }

    if (firmDetails && (await canSendFirmWhatsApp(firmDetails._id, 'service-requests', firmDetails.enableWhatsApp)) && contactDetails.phone && newRmaSlipUrl) {
        try {
            await sendWhatsAppMessage({
                recipient_mobile_number: contactDetails.phone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "service_request_info_update_rma",
                        language: "en",
                        components: [
                            {
                                type: "header",
                                parameters: [
                                    {
                                        type: "document",
                                        document: {
                                            link: newRmaSlipUrl,
                                            filename: `RMA_${existingRequest.rmaCode}.pdf`
                                        }
                                    }
                                ]
                            },
                            {
                                type: "body",
                                parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: existingRequest.rmaCode }
                                ]
                            }
                        ]
                    }
                }]
            });
        } catch (notificationError) {
            console.error(`Failed to send info update notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
        }
    }

    return { items: intakeItems(servicedProducts) };
}

/**
 * What is wrong with the details of an edited entry, or null: the checks of a new status change (amounts, repair
 * lines, who pays, how it travelled) without its required fields, which an older client cannot always send.
 * A fault the stored entry already had is let through: an edit is refused for what it makes wrong, not for what
 * was saved before these checks existed.
 */
function editedDetailsProblem(next: Record<string, any>, previous: Record<string, any>): string | null {
    // The mobile app's edit form writes a stored null back as the text "null": it still means nothing was entered.
    const entered = (details: Record<string, any>) => Object.fromEntries(Object.entries(details).filter(([, value]) => value !== "null"));
    const problemOf = (details: Record<string, any>) => checkDetailValues(entered(details));
    const problem = problemOf(next);
    return problem && problem !== problemOf(previous) ? problem : null;
}

export async function editStatusUpdateDetails(
    serviceId: string,
    statusUpdateId: string,
    firmId: string,
    userId: string,
    newDetails: Record<string, any>
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = withUnitStatuses(await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId),
        "statusUpdates._id": new ObjectId(statusUpdateId),
    }));
    if (!request) {
        throw new Error("Service request or status update not found.");
    }

    const statusUpdate = request.statusUpdates.find(
        (u) => u._id?.toString() === String(statusUpdateId).toLowerCase()
    );
    const previousDetails = statusUpdate?.details || {};
    const previousItemSerial = String(previousDetails.item || "");
    if (statusUpdate && !isLiveUpdate(statusUpdate)) {
        throw new HttpError("This entry was undone and can no longer be edited.", 409);
    }
    if (newDetails === null || typeof newDetails !== "object" || Array.isArray(newDetails)) {
        throw new HttpError("The details of the entry are missing.", 400);
    }
    // What the server recorded about the change itself is not the form's to rewrite: an edit corrects what
    // staff typed, it does not undo the entry, change where the unit came from, or move it to another challan
    // or stock unit.
    for (const key of EDIT_KEPT_DETAIL_KEYS) {
        if (key in previousDetails) newDetails[key] = previousDetails[key];
        else delete newDetails[key];
    }
    // What an older client leaves out is kept as stored. A list of lines that is sent brings its own amount, so the
    // stored amount is not put back beside it (least of all beside a list that was emptied).
    const sentKeys = new Set(Object.keys(newDetails));
    for (const key of EDIT_KEPT_WHEN_ABSENT_KEYS) {
        if (sentKeys.has(key) || !(key in previousDetails)) continue;
        if ((key === "repairCharge" || key === "totalAmount") && sentKeys.has("partsAndServices")) continue;
        newDetails[key] = previousDetails[key];
    }

    const problem = editedDetailsProblem(newDetails, previousDetails);
    if (problem) throw new HttpError(problem, 400);
    settleRepairAmount(statusUpdate?.status, newDetails, previousDetails, sentKeys);

    // Sync defective-unit serial on the item when replacement oldSerial / item key changes.
    // Transport challan stock searches `items.serialNumber` (the unit going to SC).
    const replacements = Array.isArray(newDetails.replacements)
        ? newDetails.replacements
        : [];
    const nextOldSerial =
        (replacements[0]?.oldSerial && String(replacements[0].oldSerial).trim()) ||
        (newDetails.item ? String(newDetails.item).trim() : "") ||
        previousItemSerial;

    let servicedProducts = request.servicedProducts;
    let serialCarries: SerialCarry[] = [];
    if (nextOldSerial && previousItemSerial && nextOldSerial !== previousItemSerial) {
        // The unit gets another serial: refused while a transport challan holds it, carried to its received trips otherwise.
        if (normalizeSerial(nextOldSerial) !== normalizeSerial(previousItemSerial)) {
            serialCarries = await checkUnitSerialChanges(db, firmId, request, [{ from: previousItemSerial, to: nextOldSerial }]);
        }
        servicedProducts = request.servicedProducts.map((product) => ({
            ...product,
            items: product.items.map((item) => {
                if (item.serialNumber !== previousItemSerial) return item;
                return { ...item, serialNumber: nextOldSerial };
            }),
        }));
        newDetails.item = nextOldSerial;
    } else if (nextOldSerial && !previousItemSerial) {
        newDetails.item = nextOldSerial;
    }
    // A caller that leaves the unit out does not take the entry away from its unit (Undo finds the entry by it).
    if (previousItemSerial && !newDetails.item) newDetails.item = previousItemSerial;

    // Damage the engineer ticks while correcting a repair entry marks the unit too. A tick that was already
    // there does nothing, so an unrelated edit does not bring back a mark that was removed in Edit RMA.
    const damageFound = hasDamageTicks(statusUpdate?.status) ? DAMAGE_FLAGS.filter((flag) => isFlagSet(newDetails[flag]) && !isFlagSet(previousDetails[flag])) : [];
    const damagedSerial = normalizeSerial(String(newDetails.item || ""));
    if (damageFound.length > 0 && damagedSerial) {
        const marks = Object.fromEntries(damageFound.map((flag) => [flag, true]));
        servicedProducts = servicedProducts.map((product) => ({
            ...product,
            items: product.items.map((item) => (normalizeSerial(item.serialNumber) === damagedSerial ? { ...item, ...marks } : item)),
        }));
    }

    // If this update is a replacement close that was wrongly left as `closed`,
    // flip the item to same_day_replacement so it shows in challan stock.
    if (
        (statusUpdate?.status === "closed" || statusUpdate?.status === "same_day_replacement") &&
        (newDetails.resolution === "replaced" || replacements.length > 0)
    ) {
        const serialToFlip = nextOldSerial || previousItemSerial;
        if (serialToFlip) {
            servicedProducts = servicedProducts.map((product) => ({
                ...product,
                items: product.items.map((item) => {
                    if (item.serialNumber !== serialToFlip) return item;
                    if (item.status === "closed") {
                        return { ...item, status: "same_day_replacement" as ServiceStatus };
                    }
                    return item;
                }),
            }));
            newDetails.awaitingServiceCenterReturn = true;
            newDetails.closedAsReplaced = true;
        }
    }

    const updateOperation: any = {
        $set: {
            "statusUpdates.$.details": newDetails,
            "statusUpdates.$.editedAt": new Date(),
            "statusUpdates.$.editedByUserId": new ObjectId(userId),
            // Written only when this edit changes the units, so it cannot put back an older copy of them.
            ...(servicedProducts !== request.servicedProducts ? { servicedProducts } : {}),
            updatedAt: new Date(),
        },
    };

    // Also rewrite the status update status itself if it was closed-as-replaced
    if (
        statusUpdate?.status === "closed" &&
        (newDetails.resolution === "replaced" || replacements.length > 0)
    ) {
        updateOperation.$set["statusUpdates.$.status"] = "same_day_replacement";
        if ("to" in newDetails) newDetails.to = "same_day_replacement";
    }

    await saveWithSerialCarries(firmId, request._id, serialCarries, async (session) => {
        const result = await serviceRequestCollection.updateOne(
            {
                _id: new ObjectId(serviceId),
                firmId: new ObjectId(firmId),
                "statusUpdates._id": new ObjectId(statusUpdateId),
                // Saved only on the RMA as it was read: an Undo or a status change made meanwhile is never overwritten.
                updatedAt: request.updatedAt,
            },
            updateOperation,
            { session }
        );

        if (result.matchedCount === 0) {
            throw new HttpError("This service request was changed by someone else just now. Refresh it and try again.", 409);
        }
    });

    if (statusUpdate) await syncReplacementLinksOnEdit(request, servicedProducts, statusUpdate, previousDetails, newDetails, firmId, userId);

    // Delivery challan embeds status-update details (service charge, parts, notes, etc.).
    // After editing history, regenerate so the PDF matches the corrected details.
    const shouldRefreshDeliveryChallan =
        !!request.finalChallanUrl ||
        servicedProducts.some((product) =>
            product.items.some((item) => OTP_TERMINAL_STATUSES.includes(item.status))
        );

    if (shouldRefreshDeliveryChallan) {
        try {
            await regenerateDeliveryChallanForTerminalItems(serviceId, firmId);
        } catch (error) {
            console.error(
                `Failed to regenerate delivery challan after editing status update ${statusUpdateId} on ${serviceId}:`,
                error
            );
            // Don't fail the edit itself — details are already saved.
        }
    }

    return true;
}

export type ItemExtras = { repairCost?: number; newSerial?: string };

const storedUnitsOf = (request: ServiceRequest, serialNumber: string) =>
    request.servicedProducts.flatMap((product) => product.items).filter((item) => normalizeSerial(item.serialNumber) === normalizeSerial(serialNumber));

/**
 * The single-item status route can also carry a repair cost and a corrected serial for the unit. They are checked
 * here, before anything is saved: a unit that is final keeps both (it changes only with the customer's OTP or a
 * Reopen), a unit on a transport challan is left to the challan, and a serial changes only as everywhere else.
 * Says whether the call changes no status, because the unit already is in `status`, and so only applies the extras.
 */
export async function checkItemExtras(serviceId: string, serialNumber: string, firmId: string, status: string, extras: ItemExtras): Promise<{ onlyExtras: boolean }> {
    const { db } = await connectToDatabase();
    const request = withUnitStatuses(await db.collection<ServiceRequest>("serviceRequests").findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) }));
    if (!request) throw new HttpError("Service request not found or access denied.", 404);
    const units = storedUnitsOf(request, serialNumber);
    if (units.length === 0) throw new HttpError(`${serialNumber} is not on this service request.`, 404);

    const onlyExtras = units.every((unit) => unit.status === status);
    const final = units.find((unit) => isTerminalStatus(unit.status));
    if (onlyExtras && final) {
        throw new HttpError(
            `${normalizeSerial(serialNumber)} is ${statusLabel(final.status)}, which is final. Its repair cost and serial number can no longer be changed here. Reopen the unit first.`,
            409
        );
    }
    if (extras.newSerial) {
        await checkUnitSerialChanges(db, firmId, request, units.map((unit) => ({ from: unit.serialNumber, to: extras.newSerial! })));
    }
    const lock = (await getChallanLocks(db, firmId, [request._id])).get(request._id.toString())?.get(normalizeSerial(serialNumber));
    if (lock) throw new HttpError(challanLockMessage(normalizeSerial(serialNumber), lock), 409);
    return { onlyExtras };
}

/** Saves the extras that `checkItemExtras` allowed, after the status change of the same call (when it carried one). */
export async function applyItemExtras(serviceId: string, serialNumber: string, firmId: string, userId: string, extras: ItemExtras) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>("serviceRequests");
    const requestFilter = { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) };
    const before = await serviceRequestCollection.findOne(requestFilter);
    if (!before) throw new HttpError("Service request not found or access denied.", 404);
    const storedSerials = Array.from(new Set(storedUnitsOf(before, serialNumber).map((unit) => unit.serialNumber)));
    if (storedSerials.length === 0) throw new HttpError(`${serialNumber} is not on this service request.`, 404);

    const set: Record<string, any> = {};
    const arrayFilters: Record<string, any>[] = [{ "item.serialNumber": { $in: storedSerials } }];
    let serialCarries: SerialCarry[] = [];
    if (extras.repairCost !== undefined) set["servicedProducts.$[].items.$[item].serviceCharge"] = extras.repairCost;
    if (extras.newSerial) {
        serialCarries = await checkUnitSerialChanges(db, firmId, before, storedSerials.map((from) => ({ from, to: extras.newSerial! })));
        set["servicedProducts.$[].items.$[item].serialNumber"] = extras.newSerial;
        // The unit's history follows it, so Undo and Reopen still find its entries.
        if ((before.statusUpdates || []).some((update) => storedSerials.includes(update.details?.item))) {
            set["statusUpdates.$[row].details.item"] = extras.newSerial;
            arrayFilters.push({ "row.details.item": { $in: storedSerials } });
        }
    }
    if (Object.keys(set).length === 0) return;

    await saveWithSerialCarries(firmId, before._id, serialCarries, async (session) => {
        await serviceRequestCollection.updateOne(requestFilter, { $set: set }, { arrayFilters, session });
    });
    // The unit is now the new serial: the purchase-date anchors follow (it replaces the old one).
    if (extras.newSerial) await linkSerialRename(before, serialNumber, extras.newSerial, firmId, userId);
}

export async function regeneratePdfs(serviceId: string, firmId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = withUnitStatuses(await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) }));
    if (!request) throw new Error("Service request not found.");

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: request.contactId });
    const creatorDetails = await db.collection('users').findOne({ _id: request.createdByUserId });

    if (!firmDetails || !contactDetails || !creatorDetails) {
        throw new Error("Could not find all necessary details for PDF regeneration.");
    }

    const newRmaSlipUrl = await generateRmaSlip(db, firmDetails, contactDetails, request, creatorDetails.name);

    let newFinalChallanUrl = request.finalChallanUrl;
    const itemsWithTerminalStatus = request.servicedProducts.flatMap(p => p.items).filter(i => OTP_TERMINAL_STATUSES.includes(i.status));

    if (itemsWithTerminalStatus.length > 0) {
        const lastUpdate = request.statusUpdates.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
        if (lastUpdate) {
            const updaterDetails = await db.collection('users').findOne({ _id: lastUpdate.updatedByUserId });
            newFinalChallanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, request, updaterDetails?.name || 'N/A', itemsWithTerminalStatus.map(i => i.serialNumber));
        }
    }

    await serviceRequestCollection.updateOne(
        { _id: new ObjectId(serviceId) },
        { $set: { rmaSlipUrl: newRmaSlipUrl, finalChallanUrl: newFinalChallanUrl } }
    );

    return true;
}

export async function regenerateDeliveryChallanForTerminalItems(serviceId: string, firmId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = withUnitStatuses(await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) }));
    if (!request) throw new Error("Service request not found.");

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: request.contactId });
    const creatorDetails = await db.collection('users').findOne({ _id: request.createdByUserId });

    if (!firmDetails || !contactDetails || !creatorDetails) {
        throw new Error("Could not find all necessary details for PDF regeneration.");
    }

    const itemsWithTerminalStatus = request.servicedProducts
        .flatMap((p) => p.items)
        .filter((i) => OTP_TERMINAL_STATUSES.includes(i.status));

    // Prefer currently terminal items; if none, keep regenerating for whatever
    // serials were previously on an existing delivery challan by using all items.
    const serialsForChallan =
        itemsWithTerminalStatus.length > 0
            ? itemsWithTerminalStatus.map((i) => i.serialNumber)
            : request.finalChallanUrl
              ? request.servicedProducts.flatMap((p) => p.items.map((i) => i.serialNumber))
              : [];

    if (serialsForChallan.length === 0) {
        return false;
    }

    const sortedUpdates = [...(request.statusUpdates || [])].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    const lastUpdate = sortedUpdates[0];
    const issuerUserId =
        lastUpdate?.editedByUserId || lastUpdate?.updatedByUserId || request.createdByUserId;
    const updaterDetails = await db.collection("users").findOne({ _id: new ObjectId(issuerUserId) });

    const newFinalChallanUrl = await generateDeliveryChallan(
        db,
        firmDetails,
        contactDetails,
        request,
        updaterDetails?.name || creatorDetails.name || "N/A",
        serialsForChallan
    );

    // Same MinIO object key is reused; bust caches so "View Final Challan" shows the new PDF.
    const cacheBustedUrl = `${String(newFinalChallanUrl).split("?")[0]}?v=${Date.now()}`;

    await serviceRequestCollection.updateOne(
        { _id: new ObjectId(serviceId) },
        { $set: { finalChallanUrl: cacheBustedUrl, updatedAt: new Date() } }
    );
    return true;
}

export async function deleteServiceRequest(serviceId: string, firmId: string, userId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');
    const deletedServiceRequestCollection = db.collection('deletedServiceRequests');
    const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });

    const requestToDelete = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });

    if (!requestToDelete) {
        throw new Error("Service request not found or you do not have permission to delete it.");
    }

    // Files are named with a random token, so they're removed by the link saved on the request.
    await deletePdfByUrl(requestToDelete.rmaSlipUrl);
    await deletePdfByUrl(requestToDelete.finalChallanUrl);

    const deletedLog = {
        ...requestToDelete,
        deletedAt: new Date(),
        deletedBy: userDetails?.name || 'Unknown User'
    };

    await deletedServiceRequestCollection.insertOne(deletedLog);
    await serviceRequestCollection.deleteOne({ _id: new ObjectId(serviceId) });

    const anchorMode = await getAnchorMode(firmId);
    if (anchorMode !== "off") {
        try {
            for (const update of requestToDelete.statusUpdates ?? []) {
                for (const pair of replacementPairs(update.details)) {
                    await unlink({ firmId, serial: pair.newSerial, ref: rmaLinkRef(update._id, pair.newSerial), reason: "service request deleted", ctx: { mode: anchorMode, userId } });
                }
            }
            const job: JobRef = { kind: "rma", id: serviceId, code: requestToDelete.rmaCode };
            for (const item of requestToDelete.servicedProducts.flatMap((p) => p.items)) {
                await releaseAnchorIfOrphan(firmId, item.serialNumber, job, { mode: anchorMode });
            }
        } catch (error) {
            console.error(`Could not update the serial anchors after deleting ${requestToDelete.rmaCode}:`, error);
        }
    }

    return true;
}

export async function getDeletedServiceRequestsByFirm(firmId: string) {
    const { db } = await connectToDatabase();
    const deletedRequests = await db.collection('deletedServiceRequests').aggregate([
        { $match: { firmId: new ObjectId(firmId) } },
        { $sort: { deletedAt: -1 } },
        { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
        { $unwind: "$requesterInfo" },
        {
            $project: {
                _id: 0,
                id: { $toString: '$_id' },
                rmaCode: 1,
                requesterName: '$requesterInfo.name',
                deletedAt: 1,
                deletedBy: 1
            }
        }
    ]).toArray();
    return deletedRequests;
}

/** Full snapshot of a deleted service request, reusing the exact same shaping
 * pipeline as a live one — the deleted-logs collection stores a full copy of the
 * original document (see deleteServiceRequest above), so nothing here is lossy. */
export async function getDeletedServiceRequestById(deletedLogId: string, firmId: string): Promise<any | null> {
    const { db } = await connectToDatabase();
    const matchStage = { $match: { _id: new ObjectId(deletedLogId), firmId: new ObjectId(firmId) } };
    const pipeline = buildFullServiceRequestPipeline(matchStage);
    const requests = await db.collection('deletedServiceRequests').aggregate(pipeline).toArray();
    if (requests.length === 0) return null;

    const deletionMeta = await db.collection('deletedServiceRequests').findOne(
        { _id: new ObjectId(deletedLogId), firmId: new ObjectId(firmId) },
        { projection: { deletedAt: 1, deletedBy: 1 } }
    );

    const [request] = await attachPaymentCollectors(db, [attachCollectibleBreakdown(withUnitStatuses(requests[0]))]);
    return {
        ...request,
        deletedAt: deletionMeta?.deletedAt || null,
        deletedBy: deletionMeta?.deletedBy || 'Unknown User',
    };
}

export async function resendWhatsAppNotification(
    serviceId: string,
    firmId: string,
    userId: string,
    targetStatus?: string
): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) {
        throw new Error("Service request not found or access denied.");
    }

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

    if (!firmDetails || !contactDetails) {
        throw new Error("Could not find firm or contact details.");
    }

    if (!(await canSendFirmWhatsApp(firmDetails._id, 'service-requests', firmDetails.enableWhatsApp))) {
        throw new Error("Cannot resend notification; WhatsApp messages are disabled for this firm.");
    }

    if (!contactDetails.phone) {
        throw new Error("Requester does not have a phone number.");
    }

    // An entry that was undone (or struck out with its transport challan) is not a status the request reached:
    // the customer is never told again about a close that was reopened.
    const sortedUpdates = (existingRequest.statusUpdates || [])
        .filter(isLiveUpdate)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    let lastUpdates = [];

    if (targetStatus) {
        const specificUpdate = sortedUpdates.find(u => u.status === targetStatus);
        if (!specificUpdate) {
            throw new Error(`Status '${targetStatus}' has not been reached for this request.`);
        }
        // Units saved together share one time. Only the status that was picked is told again: beside a closed unit,
        // "Back from Service" is the message with the charges, not the delivery challan.
        lastUpdates = sortedUpdates.filter(u => u.status === targetStatus && u.updatedAt.getTime() === specificUpdate.updatedAt.getTime());
    } else {
        const lastUpdateTime = existingRequest.updatedAt;
        lastUpdates = sortedUpdates.filter(
            upd => upd.updatedAt.getTime() === lastUpdateTime.getTime()
        );

        if (lastUpdates.length === 0) {
            if (sortedUpdates.length > 0) {
                // Something was saved after the last status (an edit, a payment): tell all units that were saved with it.
                const latestTime = sortedUpdates[0].updatedAt.getTime();
                lastUpdates = sortedUpdates.filter((update) => update.updatedAt.getTime() === latestTime);
            } else {
                throw new Error("No status updates found for this request.");
            }
        }
    }

   // Inside resendWhatsAppNotification, replace from here:
    const firstOfLastUpdates = lastUpdates[0];
    
    // --- NEW: Check if ANY of the updates being resent is a terminal status ---
    const anyTerminal = lastUpdates.some(upd => OTP_TERMINAL_STATUSES.includes(upd.status as ServiceStatus));

    try {
        const isBatchItemUpdate = lastUpdates.length > 1 &&
            lastUpdates.every(upd => upd.details.item &&
                upd.status !== 'in_for_service' &&
                upd.status !== 'informationUpdated');

        // 1. Check for Initial RMA
        if (firstOfLastUpdates.status === 'in_for_service' && existingRequest.rmaSlipUrl) {
            await sendWhatsAppMessage({
                recipient_mobile_number: contactDetails.phone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "rma_generation",
                        language: "en",
                        components: [
                            {
                                type: "header",
                                parameters: [
                                    {
                                        type: "document",
                                        document: {
                                            link: existingRequest.rmaSlipUrl,
                                            filename: `RMA_${existingRequest.rmaCode}.pdf`
                                        }
                                    }
                                ]
                            },
                            {
                                type: "body",
                                parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: firmDetails.name },
                                    { type: "text", text: existingRequest.rmaCode }
                                ]
                            }
                        ]
                    }
                }]
            });

        // 2. Check for Info Update
        } else if (firstOfLastUpdates.status === 'informationUpdated' && existingRequest.rmaSlipUrl) {
            await sendWhatsAppMessage({
                recipient_mobile_number: contactDetails.phone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "service_request_info_update_rma",
                        language: "en",
                        components: [
                            {
                                type: "header",
                                parameters: [
                                    {
                                        type: "document",
                                        document: {
                                            link: existingRequest.rmaSlipUrl,
                                            filename: `RMA_${existingRequest.rmaCode}.pdf`
                                        }
                                    }
                                ]
                            },
                            {
                                type: "body",
                                parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: existingRequest.rmaCode }
                                ]
                            }
                        ]
                    }
                }]
            });

        // 3. --- MOVED UP --- Check for Terminal Statuses (Delivery Challan)
        } else if (anyTerminal && existingRequest.finalChallanUrl) {
            await sendWhatsAppMessage({
                recipient_mobile_number: contactDetails.phone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "delivery",
                        language: "en",
                        components: [
                            {
                                type: "header",
                                parameters: [
                                    {
                                        type: "document",
                                        document: {
                                            link: existingRequest.finalChallanUrl,
                                            filename: `Delivery_Challan_${existingRequest.rmaCode}.pdf`
                                        }
                                    }
                                ]
                            },
                            {
                                type: "body",
                                parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: existingRequest.rmaCode }
                                ]
                            }
                        ]
                    }
                }]
            });

            // As in the first send: a returned unit saved together with a closed one has its charges told beside the challan.
            const chargeTexts = lastUpdates
                .filter((update) => chargesToTellCustomer(update.status, update.details) > 0)
                .map((update) => {
                    const product = existingRequest.servicedProducts.find((p) => p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(update.details.item)));
                    return product ? customerItemUpdateLine(product.productName, update.details.item, update.status, update.details) : null;
                })
                .filter((text): text is string => text !== null);
            if (chargeTexts.length > 0) {
                await sendWhatsAppMessage({
                    recipient_mobile_number: contactDetails.phone,
                    messages: [{
                        kind: "template",
                        template: {
                            name: "service_request_item_update",
                            language: "en",
                            components: [
                                { type: "header", parameters: [ { type: "text", text: firmDetails.name } ] },
                                {
                                    type: "body",
                                    parameters: [
                                        { type: "text", text: contactDetails.name },
                                        { type: "text", text: existingRequest.rmaCode },
                                        { type: "text", text: chargeTexts.join(", ") }
                                    ]
                                }
                            ]
                        }
                    }]
                });
            }

        // 4. Batch Status Update (Non-Terminal)
        } else if (isBatchItemUpdate) {
            const statusTexts = lastUpdates.map(update => {
                const serialNumber = update.details.item;
                const productForItem = existingRequest.servicedProducts.find(p => p.items.some(i => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)));
                if (productForItem) return customerItemUpdateLine(productForItem.productName, serialNumber, update.status, update.details);
                return null;
            }).filter((text): text is string => text !== null);

            if (statusTexts.length > 0) {
                const combinedStatusText = statusTexts.join(', ');
                await sendWhatsAppMessage({
                    recipient_mobile_number: contactDetails.phone,
                    messages: [{
                        kind: "template",
                        template: {
                            name: "service_request_item_update",
                            language: "en",
                            components: [
                                { type: "header", parameters: [ { type: "text", text: firmDetails.name } ] },
                                {
                                    type: "body",
                                    parameters: [
                                        { type: "text", text: contactDetails.name },
                                        { type: "text", text: existingRequest.rmaCode },
                                        { type: "text", text: combinedStatusText }
                                    ]
                                }
                            ]
                        }
                    }]
                });
            } else {
                throw new Error("Could not construct batch item update message details.");
            }

        // 5. Single Status Update (Non-Terminal)
        } else if (firstOfLastUpdates.details.item && firstOfLastUpdates.status !== 'in_for_service' && firstOfLastUpdates.status !== 'informationUpdated') {
            const serialNumber = firstOfLastUpdates.details.item;
            const productForItem = existingRequest.servicedProducts.find(p => p.items.some(i => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)));

            if (productForItem) {
                const statusText = customerItemUpdateLine(productForItem.productName, serialNumber, firstOfLastUpdates.status, firstOfLastUpdates.details);

                await sendWhatsAppMessage({
                    recipient_mobile_number: contactDetails.phone,
                    messages: [{
                        kind: "template",
                        template: {
                            name: "service_request_item_update",
                            language: "en",
                            components: [
                                { type: "header", parameters: [ { type: "text", text: firmDetails.name } ] },
                                {
                                    type: "body",
                                    parameters: [
                                        { type: "text", text: contactDetails.name },
                                        { type: "text", text: existingRequest.rmaCode },
                                        { type: "text", text: statusText }
                                    ]
                                }
                            ]
                        }
                    }]
                });
            } else {
                throw new Error("Could not find product details for the latest item update.");
            }
        } else {
            throw new Error(`Cannot determine appropriate notification to resend for the last update action (status: ${firstOfLastUpdates.status}).`);
        }
        return true;
    } catch (notificationError) {
        console.error(`Failed to resend WhatsApp notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
        if (notificationError instanceof Error) {
            throw notificationError;
        }
        throw new Error("Failed to send WhatsApp notification due to an unexpected error.");
    }
}

export async function recordServiceRequestPayment(
    serviceId: string,
    firmId: string,
    userId: string,
    data: {
        amount: number;
        paymentMode: PaymentMode;
        paymentReference?: string;
        notes?: string;
    }
) {
    const { db } = await connectToDatabase();
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Payment amount must be greater than zero.");
    }
    const allowedModes: PaymentMode[] = [
        "cash",
        "upi",
        "card",
        "bank_transfer",
        "cheque",
        "other",
    ];
    if (!allowedModes.includes(data.paymentMode)) {
        throw new Error("Invalid payment mode.");
    }

    const collection = db.collection<ServiceRequest>("serviceRequests");
    const request = await collection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId),
    });
    if (!request) throw new Error("Service request not found or access denied.");

    const payment: ServicePayment = {
        _id: new ObjectId(),
        amount,
        paymentMode: data.paymentMode,
        paymentReference: data.paymentReference?.trim() || undefined,
        notes: data.notes?.trim() || undefined,
        collectedAt: new Date(),
        collectedByUserId: new ObjectId(userId),
    };

    await collection.updateOne(
        { _id: request._id },
        {
            $push: { payments: payment },
            $set: { updatedAt: new Date() },
        }
    );

    const updated = await collection.findOne({ _id: request._id });
    const breakdown = getCollectibleBreakdown(updated);

    // The delivery challan prints what was received and the balance, so it is drawn again. The payment stands either way.
    // An older RMA can have a challan and no unit that is still final: its challan is left as it was issued.
    const hasFinalUnit = updated?.servicedProducts.some((product) => product.items.some((item) => OTP_TERMINAL_STATUSES.includes(item.status)));
    if (updated?.finalChallanUrl && hasFinalUnit) {
        try {
            await regenerateDeliveryChallanForTerminalItems(serviceId, firmId);
        } catch (error) {
            console.error(`Could not refresh the delivery challan of ${request.rmaCode} after a payment:`, error);
        }
    }
    return { payment, breakdown };
}

/**
 * Names the staff member who took each payment (`collectedByName`), for the payment history of a service request.
 * A payment whose collector no longer exists is left without a name.
 */
async function attachPaymentCollectors<T extends { payments: any[] }>(db: Db, requests: T[]): Promise<T[]> {
    const ids = [...new Set(requests.flatMap((request) => request.payments.map((payment) => String(payment?.collectedByUserId ?? ""))))].filter((id) => ObjectId.isValid(id));
    if (ids.length === 0) return requests;
    const users = await db.collection("users").find({ _id: { $in: ids.map((id) => new ObjectId(id)) } }).project({ name: 1 }).toArray();
    const names = new Map(users.filter((user) => user.name).map((user) => [String(user._id), String(user.name)]));
    return requests.map((request) => ({
        ...request,
        payments: request.payments.map((payment) => {
            const collectedByName = names.get(String(payment?.collectedByUserId ?? ""));
            return collectedByName ? { ...payment, collectedByName } : payment;
        }),
    }));
}

/**
 * Totals of the payments taken on service requests. The website no longer shows it, and neither does the current
 * mobile app; it is kept for phones that still have an older app version. Remove it with its route once they are gone.
 */
export async function getServiceChargeCollectionsReport(
    firmId: string,
    options: { from?: string; to?: string } = {}
) {
    const { db } = await connectToDatabase();
    const fromDate = options.from ? new Date(options.from) : null;
    const toDate = options.to ? new Date(options.to) : null;
    if (toDate) toDate.setHours(23, 59, 59, 999);

    const requests = await db
        .collection<ServiceRequest>("serviceRequests")
        .find({
            firmId: new ObjectId(firmId),
            "payments.0": { $exists: true },
        })
        .project({
            rmaCode: 1,
            contactId: 1,
            payments: 1,
            statusUpdates: 1,
            servicedProducts: 1,
            overallServiceCharge: 1,
            status: 1,
        })
        .toArray();

    const contactIds = [
        ...new Set(requests.map((r) => r.contactId?.toString()).filter(Boolean)),
    ].map((id) => new ObjectId(id));
    const contacts = await db
        .collection("contacts")
        .find({ _id: { $in: contactIds } })
        .project({ name: 1, phone: 1 })
        .toArray();
    const contactMap = new Map(
        contacts.map((c) => [c._id.toString(), c])
    );

    const userIds = [
        ...new Set(
            requests.flatMap((r) =>
                (r.payments || []).map((p: { collectedByUserId: { toString: () => any; }; }) => p.collectedByUserId?.toString())
            ).filter(Boolean)
        ),
    ].map((id) => new ObjectId(id!));
    const users = await db
        .collection("users")
        .find({ _id: { $in: userIds } })
        .project({ name: 1 })
        .toArray();
    const userMap = new Map(users.map((u) => [u._id.toString(), u.name]));

    const rows: any[] = [];
    let totalCollected = 0;
    const byCustomer = new Map<
        string,
        { customerName: string; phone: string; total: number; payments: number }
    >();
    const byMode: Record<string, number> = {};

    for (const request of requests) {
        const contact = contactMap.get(request.contactId?.toString() || "");
        const customerName = contact?.name || "Unknown";
        const phone = contact?.phone || "-";
        const breakdown = getCollectibleBreakdown(request);

        for (const payment of request.payments || []) {
            const collectedAt = new Date(payment.collectedAt);
            if (fromDate && collectedAt < fromDate) continue;
            if (toDate && collectedAt > toDate) continue;

            totalCollected += Number(payment.amount) || 0;
            byMode[payment.paymentMode] =
                (byMode[payment.paymentMode] || 0) + (Number(payment.amount) || 0);

            const key = request.contactId?.toString() || customerName;
            const existing = byCustomer.get(key) || {
                customerName,
                phone,
                total: 0,
                payments: 0,
            };
            existing.total += Number(payment.amount) || 0;
            existing.payments += 1;
            byCustomer.set(key, existing);

            rows.push({
                rmaCode: request.rmaCode,
                customerName,
                phone,
                amount: payment.amount,
                paymentMode: payment.paymentMode,
                paymentReference: payment.paymentReference || "",
                notes: payment.notes || "",
                collectedAt: payment.collectedAt,
                collectedBy: userMap.get(payment.collectedByUserId?.toString() || "") || "Unknown",
                amountDue: breakdown.amountDue,
                balanceDue: breakdown.balanceDue,
            });
        }
    }

    rows.sort(
        (a, b) =>
            new Date(b.collectedAt).getTime() - new Date(a.collectedAt).getTime()
    );

    return {
        totalCollected,
        paymentCount: rows.length,
        byPaymentMode: byMode,
        byCustomer: Array.from(byCustomer.values()).sort(
            (a, b) => b.total - a.total
        ),
        payments: rows,
    };
}

export function attachCollectibleBreakdown<T extends Record<string, any>>(
    request: T
): T & { collectible: ReturnType<typeof getCollectibleBreakdown>; payments: any[] } {
    return {
        ...request,
        collectible: getCollectibleBreakdown(request),
        payments: request.payments || [],
    };
}