// lib/services/serviceRequest.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId, type Db } from "mongodb";
import { HttpError, optionalString, requireObjectId, requireString } from "@/lib/security/validation";
import { generateOtp, otpMatches } from "@/lib/security/otp";
import { type ServiceRequest, type ServiceStatus, type StatusUpdate, type ServicedProduct, type ServicedItem, type PendingOtp, type ServicePayment } from "@/lib/models/serviceRequest.model";
import { generateRmaSlip, generateDeliveryChallan, regeneratePdfsForRequest, deletePdfByUrl } from "@/lib/pdf-utils";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";
import { markReplacementStockAsUsed } from "./replacementStock.service";
import { deletePreServiceRequest } from "./preServiceRequest.service";
import { getCollectibleBreakdown, type PaymentMode } from "@/lib/utils/service-charges";
import { normalizeSerial } from "@/lib/utils";
import { reserveMonthlyServiceRequest } from "@/lib/entitlements/limits";
import { canSendFirmWhatsApp, requireModuleForAction } from "@/lib/entitlements/firm-checks";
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
import { TERMINAL_STATUSES } from "@/lib/utils/service-status-rules";

const OTP_TERMINAL_STATUSES = TERMINAL_STATUSES;

/**
 * When staff closes with resolution "replaced", the defective (old) unit must stay
 * challan-eligible so it can be sent to the service center. Map that close to
 * `same_day_replacement` while keeping replacement/payment details intact.
 */
function resolveEffectiveItemStatus(
    requestedStatus: ServiceStatus,
    details: Record<string, any>
): ServiceStatus {
    if (
        requestedStatus === "closed" &&
        (details?.resolution === "replaced" ||
            (Array.isArray(details?.replacements) && details.replacements.length > 0))
    ) {
        return "same_day_replacement";
    }
    return requestedStatus;
}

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

    const otpSerials = pendingOtp.serialNumbers.slice().sort();
    const providedSerials = serialNumbers.slice().sort();

    if (JSON.stringify(otpSerials) !== JSON.stringify(providedSerials)) {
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

export async function updateServiceRequestItemStatus(
    serviceId: string,
    serialNumber: string,
    firmId: string,
    userId: string,
    newStatus: ServiceStatus,
    details: Record<string, any>,
    otp?: string,
    notifyCustomer: boolean = true
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) throw new HttpError("Service request not found or access denied.", 404);

    if (OTP_TERMINAL_STATUSES.includes(newStatus)) {
        await verifyOtpForRequest(db, existingRequest, otp, [serialNumber]);
    }

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    if (!firmDetails) throw new Error("Firm details not found.");

    if (details.replacementStockId) {
        await requireModuleForAction(firmId, 'stock', 'rma-replacement-stock');
        try {
            const stockItem = await markReplacementStockAsUsed(
                details.replacementStockId,
                firmId,
                serviceId,
                serialNumber
            );
            if (!stockItem) throw new Error("Selected replacement stock item could not be used or was not found.");
            details.replacements = [{ oldSerial: serialNumber, newSerial: stockItem.serialNumber }];
        } catch (stockError: any) {
            throw new Error(`Failed to use replacement stock: ${stockError.message}`);
        }
    }

    let itemUpdated = false;
    const updateTime = new Date();
    const effectiveStatus = resolveEffectiveItemStatus(newStatus, details);
    if (effectiveStatus === "same_day_replacement" && newStatus === "closed") {
        details.awaitingServiceCenterReturn = true;
        details.customerHandedOver = true;
        details.closedAsReplaced = true;
    }

    const updatedServicedProducts = existingRequest.servicedProducts.map(product => {
        const updatedItems = product.items.map(item => {
            if (normalizeSerial(item.serialNumber) === normalizeSerial(serialNumber)) {
                itemUpdated = true;
               const updatedItem = { ...item, status: effectiveStatus };
                // Keep item.serialNumber as the defective unit (old serial) that goes to SC.
                // Customer unit lives in details.replacements[].newSerial.
                if (OTP_TERMINAL_STATUSES.includes(effectiveStatus)) {
                    updatedItem.closedAt = updateTime;
                }
                return updatedItem;
            }
            return item;
        });
        return { ...product, items: updatedItems };
    });

    if (!itemUpdated) throw new HttpError("Item with the specified serial number not found in this service request.", 404);

    const overallStatus = calculateOverallStatus(updatedServicedProducts);

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: effectiveStatus,
        updatedAt: updateTime,
        updatedByUserId: new ObjectId(userId),
        details: {
            ...details,
            item: serialNumber,
            from: existingRequest.servicedProducts.flatMap(p => p.items).find(i => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber))?.status,
            to: effectiveStatus,
            requestedStatus: newStatus,
        },
    };

    const updateOperation: any = {
        $set: {
            status: overallStatus,
            servicedProducts: updatedServicedProducts,
            updatedAt: updateTime
        },
        $push: { statusUpdates: newLogEntry }
    };

    if (OTP_TERMINAL_STATUSES.includes(effectiveStatus) || OTP_TERMINAL_STATUSES.includes(newStatus)) {
        updateOperation.$set.pendingOtp = null;
    }

    // Auto-record payment if staff entered amount while closing
    const collectedNow = Number(details.amountCollectedNow);
    if (Number.isFinite(collectedNow) && collectedNow > 0) {
        const payment: ServicePayment = {
            _id: new ObjectId(),
            amount: collectedNow,
            paymentMode: (details.paymentMode || "cash") as any,
            paymentReference: details.paymentReference || undefined,
            notes: details.chargeNotes || details.handoverNotes || "Collected on close",
            collectedAt: updateTime,
            collectedByUserId: new ObjectId(userId),
        };
        updateOperation.$push = {
            ...updateOperation.$push,
            payments: payment,
        };
    }

    const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

    if (OTP_TERMINAL_STATUSES.includes(effectiveStatus) || OTP_TERMINAL_STATUSES.includes(newStatus)) {
        const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });

        if (firmDetails && contactDetails && userDetails) {
            const allTerminalItems = updatedServicedProducts.flatMap(p => p.items).filter(i => OTP_TERMINAL_STATUSES.includes(i.status)).map(i => i.serialNumber);
            const challanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, { ...existingRequest, status: overallStatus, statusUpdates: [...existingRequest.statusUpdates, newLogEntry] }, userDetails.name, allTerminalItems);
            updateOperation.$set.finalChallanUrl = challanUrl;

            if (notifyCustomer && (await canSendFirmWhatsApp(firmDetails._id, 'service-requests', firmDetails.enableWhatsApp)) && challanUrl && contactDetails.phone) {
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
    } else {
        if (notifyCustomer && (await canSendFirmWhatsApp(firmDetails._id, 'service-requests', firmDetails.enableWhatsApp)) && contactDetails && contactDetails.phone) {
            const productForItem = updatedServicedProducts.find(p => p.items.some(i => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)));

            if (productForItem) {
                const statusLabel = newStatus.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
                const statusText = `- ${productForItem.productName} (${serialNumber}): ${statusLabel}`;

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
                                            { type: "text", text: statusText }
                                        ]
                                    }
                                ]
                            }
                        }]
                    });
                } catch (notificationError) {
                    console.error(`Failed to send item status update notification for RMA ${existingRequest.rmaCode}, Item ${serialNumber}. Error:`, notificationError);
                }
            }
        }
    }

    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);
    await linkRmaReplacements(existingRequest, updatedServicedProducts, newLogEntry, firmId, userId);

    const productName = updatedServicedProducts.find((p) => p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)))?.productName;
    await notifyRmaStatusChange(existingRequest, userId, effectiveStatus, {
        detail: [productName, serialNumber].filter(Boolean).join(" · "),
        notifyCustomer,
    });
    return true;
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
                    { projection: { rmaCode: 1, contactId: 1, servicedProducts: 1 } }
                );
                if (!request) continue;
                const contact = await db.collection("contacts").findOne({ _id: request.contactId }, { projection: { name: 1, phone: 1 } });
                if (!contact?.phone) continue;

                const lines = [...serials]
                    .map((serial) => {
                        const product = request.servicedProducts.find((p) => p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(serial)));
                        return product ? `- ${product.productName} (${serial}): Back From Service` : null;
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
    updates: { serialNumber: string, newStatus: ServiceStatus, details: Record<string, any> }[],
    otp?: string,
    notifyCustomer: boolean = true
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) throw new HttpError("Service request not found or access denied.", 404);

    const hasTerminalUpdate = updates.some(upd => OTP_TERMINAL_STATUSES.includes(upd.newStatus));
    if (hasTerminalUpdate) {
        const terminalSerialNumbers = updates
            .filter(upd => OTP_TERMINAL_STATUSES.includes(upd.newStatus))
            .map(upd => upd.serialNumber);
        await verifyOtpForRequest(db, existingRequest, otp, terminalSerialNumbers);
    }

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    if (!firmDetails) throw new Error("Firm details not found.");

    const newLogEntries: StatusUpdate[] = [];
    let updatedServicedProducts = existingRequest.servicedProducts;
    let anyTerminal = false;
    const updateTime = new Date();

    for (const update of updates) {
        const { serialNumber, newStatus, details } = update;
        let itemUpdated = false;

        if (details.replacementStockId) {
            await requireModuleForAction(firmId, 'stock', 'rma-replacement-stock');
            try {
                const stockItem = await markReplacementStockAsUsed(
                    details.replacementStockId,
                    firmId,
                    serviceId,
                    serialNumber
                );
                if (!stockItem) throw new Error(`Selected stock item for ${serialNumber} could not be used.`);
                details.replacements = [{ oldSerial: serialNumber, newSerial: stockItem.serialNumber }];
            } catch (stockError: any) {
                throw new Error(`Failed to use replacement stock for ${serialNumber}: ${stockError.message}`);
            }
        }

        const effectiveStatusForItem = resolveEffectiveItemStatus(newStatus, details);

        updatedServicedProducts = updatedServicedProducts.map(product => {
            const updatedItems = product.items.map(item => {
                if (normalizeSerial(item.serialNumber) === normalizeSerial(serialNumber)) {
                    itemUpdated = true;
                    const fromStatus = item.status;
                    const effectiveStatus = effectiveStatusForItem;
                    if (effectiveStatus === "same_day_replacement" && newStatus === "closed") {
                        details.awaitingServiceCenterReturn = true;
                        details.customerHandedOver = true;
                        details.closedAsReplaced = true;
                    }
                    newLogEntries.push({
                        _id: new ObjectId(),
                        status: effectiveStatus,
                        updatedAt: updateTime,
                        updatedByUserId: new ObjectId(userId),
                        details: {
                            ...details,
                            item: serialNumber,
                            from: fromStatus,
                            to: effectiveStatus,
                            requestedStatus: newStatus,
                        },
                    });
                    
                    const updatedItem = { ...item, status: effectiveStatus };
                    if (OTP_TERMINAL_STATUSES.includes(effectiveStatus)) {
                        updatedItem.closedAt = updateTime;
                    }
                    return updatedItem;
                }
                return item;
            });
            return { ...product, items: updatedItems };
        });

        if (!itemUpdated) throw new HttpError(`Item with serial number ${serialNumber} not found.`, 404);
        if (OTP_TERMINAL_STATUSES.includes(newStatus) || OTP_TERMINAL_STATUSES.includes(resolveEffectiveItemStatus(newStatus, details))) {
            anyTerminal = true;
        }
    }

    const overallStatus = calculateOverallStatus(updatedServicedProducts);

    const updateOperation: any = {
        $set: {
            status: overallStatus,
            servicedProducts: updatedServicedProducts,
            updatedAt: updateTime
        },
        $push: { statusUpdates: { $each: newLogEntries } }
    };

    if (hasTerminalUpdate) {
        updateOperation.$set.pendingOtp = null;
    }

    const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

    if (anyTerminal) {
        const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });

        if (firmDetails && contactDetails && userDetails) {
            const allTerminalItems = updatedServicedProducts.flatMap(p => p.items).filter(i => OTP_TERMINAL_STATUSES.includes(i.status)).map(i => i.serialNumber);
            const challanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, { ...existingRequest, servicedProducts: updatedServicedProducts, statusUpdates: [...existingRequest.statusUpdates, ...newLogEntries] }, userDetails.name, allTerminalItems);
            updateOperation.$set.finalChallanUrl = challanUrl;

            if (notifyCustomer && (await canSendFirmWhatsApp(firmDetails._id, 'service-requests', firmDetails.enableWhatsApp)) && challanUrl && contactDetails.phone) {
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
                    console.error(`Failed to send batch delivery notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
                }
            }
        }
    }

    if (notifyCustomer && !anyTerminal && (await canSendFirmWhatsApp(firmDetails._id, 'service-requests', firmDetails.enableWhatsApp)) && contactDetails && contactDetails.phone) {
        const statusTexts = updates.map(update => {
            const { serialNumber, newStatus } = update;
            const productForItem = updatedServicedProducts.find(p => p.items.some(i => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)));

            if (productForItem) {
                const statusLabel = newStatus.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
                return `- ${productForItem.productName} (${serialNumber}): ${statusLabel}`;
            }
            return null;
        }).filter((text): text is string => text !== null);

        if (statusTexts.length > 0) {
            const combinedStatusText = statusTexts.join(', ');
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
                                        { type: "text", text: combinedStatusText }
                                    ]
                                }
                            ]
                        }
                    }]
                });
            } catch (error) {
                console.error(`Failed to send batch WhatsApp notification for RMA ${existingRequest.rmaCode}:`, error);
            }
        }
    }

    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);
    for (const entry of newLogEntries) await linkRmaReplacements(existingRequest, updatedServicedProducts, entry, firmId, userId);

    const serialsByStatus = new Map<string, string[]>();
    for (const u of updates) {
        const status = resolveEffectiveItemStatus(u.newStatus, u.details ?? {});
        serialsByStatus.set(status, [...(serialsByStatus.get(status) ?? []), u.serialNumber]);
    }
    for (const [status, serials] of serialsByStatus) {
        await notifyRmaStatusChange(existingRequest, userId, status, {
            detail: serials.length === 1 ? serials[0] : `${serials.length} items`,
            notifyCustomer,
        });
    }
    return true;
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
    return requests.map((req) => attachCollectibleBreakdown(req));
}

export async function getServiceRequestById(serviceId: string, firmId: string): Promise<any | null> {
    const { db } = await connectToDatabase();
    const matchStage = { $match: { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) } };
    const pipeline = buildFullServiceRequestPipeline(matchStage);
    const requests = await db.collection('serviceRequests').aggregate(pipeline).toArray();
    return requests.length > 0 ? requests[0] : null;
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
            const item: ServicedItem = {
                // Progress fields (status, closedAt, acceptedByServiceCenterId, ...) come only from the stored item.
                ...(stored ?? { status: "in_for_service" as ServiceStatus }),
                serialNumber,
                problemDescription: text(rawItem.problemDescription, "Problem description", 1000),
                purchaseDate: renamed && keepClosed ? stored!.purchaseDate ?? (rawItem.purchaseDate ? new Date(rawItem.purchaseDate) : null) : rawItem.purchaseDate ? new Date(rawItem.purchaseDate) : null,
                inWarranty: keepClosed ? stored!.inWarranty : Boolean(rawItem.inWarranty),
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

export async function updateServiceRequestInfo(
    serviceId: string, firmId: string, userId: string, updateData: any
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) throw new HttpError("Service request not found or access denied.", 404);

    const { billReferenceNo, overallServiceCharge } = updateData;
    const contactObjectId = requireObjectId(updateData.contactId, "contactId");
    const anchorMode = await getAnchorMode(firmId);
    const typedDates = new Map<ServicedItem, unknown>();
    const matches = new Map<ServicedItem, ServicedItem>();
    const servicedProducts = await sanitizeEditedProducts(db, firmId, existingRequest, updateData.servicedProducts, anchorMode, typedDates, matches);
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
            if (details.item && serialRenameMap.has(String(details.item))) {
                details.item = serialRenameMap.get(String(details.item));
            }
            if (Array.isArray(details.replacements)) {
                details.replacements = details.replacements.map((r: any) => ({
                    ...r,
                    oldSerial: serialRenameMap.get(String(r.oldSerial)) || r.oldSerial,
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
            statusUpdates: [...statusUpdates, newLogEntry, ...renameLogs],
            rmaSlipUrl: newRmaSlipUrl,
            updatedAt: updateTime,
        },
    };

    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);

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

export async function editStatusUpdateDetails(
    serviceId: string,
    statusUpdateId: string,
    firmId: string,
    userId: string,
    newDetails: Record<string, any>
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId),
        "statusUpdates._id": new ObjectId(statusUpdateId),
    });
    if (!request) {
        throw new Error("Service request or status update not found.");
    }

    const statusUpdate = request.statusUpdates.find(
        (u) => u._id?.toString() === statusUpdateId
    );
    const previousDetails = statusUpdate?.details || {};
    const previousItemSerial = String(previousDetails.item || "");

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
    if (nextOldSerial && previousItemSerial && nextOldSerial !== previousItemSerial) {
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
            servicedProducts,
            updatedAt: new Date(),
        },
    };

    // Also rewrite the status update status itself if it was closed-as-replaced
    if (
        statusUpdate?.status === "closed" &&
        (newDetails.resolution === "replaced" || replacements.length > 0)
    ) {
        updateOperation.$set["statusUpdates.$.status"] = "same_day_replacement";
    }

    const result = await serviceRequestCollection.updateOne(
        {
            _id: new ObjectId(serviceId),
            firmId: new ObjectId(firmId),
            "statusUpdates._id": new ObjectId(statusUpdateId)
        },
        updateOperation
    );

    if (result.matchedCount === 0) {
        throw new Error("Service request or status update not found.");
    }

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

export async function regeneratePdfs(serviceId: string, firmId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) });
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

    const request = await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) });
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

    return {
        ...attachCollectibleBreakdown(requests[0]),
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

    const sortedUpdates = [...existingRequest.statusUpdates].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    let lastUpdates = [];

    if (targetStatus) {
        const specificUpdate = sortedUpdates.find(u => u.status === targetStatus);
        if (!specificUpdate) {
            throw new Error(`Status '${targetStatus}' has not been reached for this request.`);
        }
        lastUpdates = sortedUpdates.filter(u => u.updatedAt.getTime() === specificUpdate.updatedAt.getTime());
    } else {
        const lastUpdateTime = existingRequest.updatedAt;
        lastUpdates = existingRequest.statusUpdates.filter(
            upd => upd.updatedAt.getTime() === lastUpdateTime.getTime()
        );

        if (lastUpdates.length === 0) {
            if (sortedUpdates.length > 0) {
                lastUpdates.push(sortedUpdates[0]);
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

        // 4. Batch Status Update (Non-Terminal)
        } else if (isBatchItemUpdate) {
            const statusTexts = lastUpdates.map(update => {
                const serialNumber = update.details.item;
                const productForItem = existingRequest.servicedProducts.find(p => p.items.some(i => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)));
                if (productForItem) {
                    const statusLabel = update.status.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());
                    return `- ${productForItem.productName} (${serialNumber}): ${statusLabel}`;
                }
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
                const statusLabel = firstOfLastUpdates.status.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());
                const statusText = `- ${productForItem.productName} (${serialNumber}): ${statusLabel}`;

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
    return { payment, breakdown };
}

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
): T & { collectible: ReturnType<typeof getCollectibleBreakdown> } {
    return {
        ...request,
        collectible: getCollectibleBreakdown(request),
        payments: request.payments || [],
    };
}