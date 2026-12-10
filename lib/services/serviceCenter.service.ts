import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { ServiceRequest, StatusUpdate, ServiceStatus } from "@/lib/models/serviceRequest.model";
import { notifyServiceCentreActivity } from "@/lib/services/notification-events";
import { phoneMatchFilter } from "@/lib/utils/phone";
import { HttpError } from "@/lib/security/validation";
import { allowedFirmIds, assertFirmAllowed, type FirmAccessCheck } from "@/lib/services/crossTenantAccess";

/** Service centers are free tenants: only the firm's plan matters. It needs service centers on and must not be blocked (writes: not read-only). */
const scCheck = (route: string, write = false): FirmAccessCheck => ({ module: "service-centers", write, route, role: "service-center" });

/** Refuses a write on a request of a firm that does not allow it. Called after the claim check, so a stranger still sees 404. */
async function assertFirmAllowsWrite(db: Database, requestId: ObjectId, route: string): Promise<void> {
    const request = await db.collection("serviceRequests").findOne({ _id: requestId }, { projection: { firmId: 1 } });
    await assertFirmAllowed(request?.firmId, scCheck(route, true));
}

type Database = Awaited<ReturnType<typeof connectToDatabase>>["db"];

/**
 * The address-book rows (new `service_contacts` and legacy `contacts`) that stand for this service-center user.
 * There is no stored link between a login and these rows, so, as in notifyChallanSent (notification-events.ts)
 * and getIncomingChallans, the join is by phone number.
 */
export async function serviceCenterContactIds(db: Database, userId: string): Promise<ObjectId[]> {
    const user = await db.collection("users").findOne({ _id: new ObjectId(userId) }, { projection: { phone: 1 } });
    if (!user?.phone) return [];
    const [contactMatches, legacyMatches] = await Promise.all([
        db.collection("service_contacts").find(phoneMatchFilter(user.phone), { projection: { _id: 1 } }).toArray(),
        db.collection("contacts").find({ $and: [phoneMatchFilter(user.phone), { type: "service_center" }] }, { projection: { _id: 1 } }).toArray(),
    ]);
    return [...contactMatches, ...legacyMatches].map((c) => c._id);
}

function parseRequestId(serviceId: string): ObjectId {
    if (!ObjectId.isValid(serviceId)) throw new HttpError("Service request not found.", 404);
    return new ObjectId(serviceId);
}

/**
 * Does this service center have a claim on [serialNumber] of RMA [requestId]? Yes when a challan addressed to it
 * carries that item, or when it has already accepted the item. Nothing else: the RMA belongs to another firm's customer.
 */
async function canAccessItem(db: Database, userId: string, requestId: ObjectId, serialNumber: string): Promise<boolean> {
    const accepted = await db.collection("serviceRequests").findOne(
        {
            _id: requestId,
            servicedProducts: { $elemMatch: { items: { $elemMatch: { serialNumber, acceptedByServiceCenterId: new ObjectId(userId) } } } },
        },
        { projection: { _id: 1 } }
    );
    if (accepted) return true;

    const contactIds = await serviceCenterContactIds(db, userId);
    if (contactIds.length === 0) return false;
    const challan = await db.collection("transportChallans").findOne(
        { serviceCenterId: { $in: contactIds }, items: { $elemMatch: { serviceRequestId: requestId, serialNumber } } },
        { projection: { _id: 1 } }
    );
    return challan !== null;
}

type ServiceCenterItem = {
    serialNumber: string;
    problemDescription?: string;
    status?: string;
    inWarranty?: boolean;
    purchaseDate?: Date | null;
    acceptedByServiceCenterId?: ObjectId | null;
};

/** The item as a service center may see it: what is wrong with the unit, not what the customer is being charged. */
function publicItem(item: ServiceCenterItem) {
    return {
        serialNumber: item.serialNumber,
        problemDescription: item.problemDescription ?? "",
        status: item.status,
        inWarranty: item.inWarranty,
        purchaseDate: item.purchaseDate ?? null,
        acceptedByServiceCenterId: item.acceptedByServiceCenterId ? item.acceptedByServiceCenterId.toString() : null,
    };
}

/**
 * The RMA as a service center may see it. An allow-list, never the raw document: no firm, customer, payment,
 * internal note or OTP fields, and only the items this service center has a claim on.
 */
function publicRequest(request: ServiceRequest, userId: string, keepItem: (item: ServiceCenterItem) => boolean) {
    const servicedProducts = request.servicedProducts
        .map((product: any) => ({
            productName: product.productName,
            model: product.model ?? product.modelNo,
            modelNo: product.modelNo ?? product.model,
            items: (product.items as ServiceCenterItem[]).filter(keepItem).map(publicItem),
        }))
        .filter((product) => product.items.length > 0);

    return {
        id: request._id.toString(),
        rmaCode: request.rmaCode,
        status: request.status,
        createdAt: request.createdAt,
        updatedAt: request.updatedAt,
        servicedProducts,
        serviceCenterStatusUpdates: (request.serviceCenterStatusUpdates ?? [])
            .filter((update) => update.updatedByUserId?.toString() === userId)
            .map((update) => ({ id: update._id.toString(), status: update.status, updatedAt: update.updatedAt, details: update.details })),
    };
}

/**
 * Finds the RMA item with this serial number among the items sent to (or already accepted by) this service center.
 * @returns The service request (limited view) with the matching `item`, or null if none of its items match.
 */
export async function findServiceRequestBySerialNumber(serialNumber: string, userId: string) {
    const { db } = await connectToDatabase();
    const serviceRequests = db.collection<ServiceRequest>('serviceRequests');
    const contactIds = await serviceCenterContactIds(db, userId);

    const challans = contactIds.length
        ? await db
              .collection("transportChallans")
              .find({ serviceCenterId: { $in: contactIds }, "items.serialNumber": serialNumber }, { projection: { items: 1 } })
              .toArray()
        : [];
    const sentIds = challans.flatMap((c) => (c.items as any[]).filter((i) => i.serialNumber === serialNumber && i.serviceRequestId).map((i) => i.serviceRequestId as ObjectId));

    const request = await serviceRequests
        .find({
            $or: [
                { _id: { $in: sentIds } },
                { servicedProducts: { $elemMatch: { items: { $elemMatch: { serialNumber, acceptedByServiceCenterId: new ObjectId(userId) } } } } },
            ],
            "servicedProducts.items.serialNumber": serialNumber,
        })
        .sort({ createdAt: -1 })
        .limit(1)
        .next();
    if (!request) return null;
    if (!(await allowedFirmIds([request.firmId], scCheck("service-center/find-by-serial"))).has(String(request.firmId))) return null;

    const view = publicRequest(request, userId, (item) => item.serialNumber === serialNumber);
    return { ...view, item: view.servicedProducts[0]?.items[0] ?? null };
}

/**
 * Marks a product as accepted by a service center and adds an initial status update.
 * Only for an item on a challan addressed to this center that no other center has taken.
 * @param serviceId - The ID of the service request.
 * @param serialNumber - The serial number of the item to accept.
 * @param serviceCenterUserId - The ID of the service center user accepting the product.
 * @returns True if the acceptance was successful.
 */
export async function acceptProductForService(serviceId: string, serialNumber: string, serviceCenterUserId: string) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');
    const requestId = parseRequestId(serviceId);
    const me = new ObjectId(serviceCenterUserId);

    if (!(await canAccessItem(db, serviceCenterUserId, requestId, serialNumber))) {
        throw new HttpError("Service request or item not found.", 404);
    }
    await assertFirmAllowsWrite(db, requestId, "service-center/accept");

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: 'in_for_service',
        updatedAt: new Date(),
        updatedByUserId: me,
        details: { note: "Product accepted by service center." },
    };

    const result = await serviceRequestCollection.updateOne(
        {
            _id: requestId,
            servicedProducts: {
                $elemMatch: {
                    items: {
                        $elemMatch: {
                            serialNumber,
                            $or: [{ acceptedByServiceCenterId: { $exists: false } }, { acceptedByServiceCenterId: null }, { acceptedByServiceCenterId: me }],
                        },
                    },
                },
            },
        },
        {
            $set: {
                "servicedProducts.$[].items.$[elem].acceptedByServiceCenterId": me,
                updatedAt: new Date()
            },
            $push: {
                serviceCenterStatusUpdates: newLogEntry
            }
        },
        {
            arrayFilters: [{ "elem.serialNumber": serialNumber }]
        }
    );

    if (result.matchedCount === 0) {
        throw new HttpError("This item has already been accepted by another service center.", 409);
    }

    const request = await serviceRequestCollection.findOne({ _id: requestId }, { projection: { rmaCode: 1, firmId: 1, createdByUserId: 1, contactId: 1 } });
    if (request) await notifyServiceCentreActivity(request as any, serviceCenterUserId, "Service centre accepted an item", serialNumber);

    return result.modifiedCount > 0;
}


/**
 * Updates the status of a service request item from the service center.
 * Only for an item sent to, or accepted by, this service center.
 * @param serviceId - The ID of the service request.
 * @param serialNumber - The serial number of the item to update.
 * @param userId - The ID of the service center user performing the update.
 * @param newStatus - The new status for the item.
 * @param details - Additional details for the status update.
 * @returns True if the update was successful.
 */
export async function updateServiceCenterItemStatus(
    serviceId: string,
    serialNumber: string,
    userId: string,
    newStatus: ServiceStatus,
    details: Record<string, any>
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');
    const requestId = parseRequestId(serviceId);

    if (!(await canAccessItem(db, userId, requestId, serialNumber))) {
        throw new HttpError("Service request or item not found.", 404);
    }
    await assertFirmAllowsWrite(db, requestId, "service-center/status");

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: newStatus,
        updatedAt: new Date(),
        updatedByUserId: new ObjectId(userId),
        details: {
            ...details,
            item: serialNumber,
            to: newStatus
        },
    };

    const result = await serviceRequestCollection.updateOne(
        { _id: requestId },
        {
            $push: { serviceCenterStatusUpdates: newLogEntry },
            $set: { updatedAt: new Date() }
        }
    );

    if (result.matchedCount === 0) {
        throw new HttpError("Service request not found.", 404);
    }

    const request = await serviceRequestCollection.findOne({ _id: requestId }, { projection: { rmaCode: 1, firmId: 1, createdByUserId: 1, contactId: 1 } });
    if (request) {
        const label = newStatus.replace(/_/g, " ");
        await notifyServiceCentreActivity(request as any, userId, `Service centre update: ${label}`, serialNumber);
    }

    return true;
}

/**
 * Fetches transport challans dispatched to this service-center user.
 *
 * There's no direct link between a `service-center` user account and the
 * `service_contacts`/legacy `contacts` entries firm admins pick as challan
 * recipients — those are just address-book rows, never tied to a login. So,
 * same as notifyChallanSent (notification-events.ts), the join is by phone
 * number: find every contact entry (across any firm) that shares this
 * user's phone, then find challans addressed to any of those contact ids.
 * Read-only — the service center views what was sent, it doesn't mark
 * anything received (that stays a firm-side action).
 */
export async function getIncomingChallans(serviceCenterUserId: string) {
    const { db } = await connectToDatabase();

    const contactIds = await serviceCenterContactIds(db, serviceCenterUserId);
    if (contactIds.length === 0) return [];

    const challans = await db.collection('transportChallans').aggregate([
        { $match: { serviceCenterId: { $in: contactIds } } },
        { $sort: { createdAt: -1 } },
        {
            $lookup: {
                from: 'firms',
                localField: 'firmId',
                foreignField: '_id',
                as: 'firm',
            }
        },
        { $unwind: { path: '$firm', preserveNullAndEmptyArrays: true } },
        {
            $project: {
                _id: 1,
                firmId: 1,
                challanNumber: 1,
                firmName: { $ifNull: ['$firm.name', 'N/A'] },
                items: 1,
                notes: 1,
                weight: 1,
                status: 1,
                dispatchDetails: 1,
                pdfUrl: 1,
                createdAt: 1,
            }
        }
    ]).toArray();

    const allowed = await allowedFirmIds(challans.map((c) => c.firmId), scCheck("service-center/challans"));
    return challans
        .filter((c) => !c.firmId || allowed.has(String(c.firmId)))
        .map(({ firmId: _firmId, ...c }) => ({ ...c, id: c._id.toString(), _id: undefined }));
}

/**
 * Fetches all service requests that have items accepted by a specific service center user.
 * @param serviceCenterUserId - The ID of the service center user.
 * @returns A list of service requests relevant to the service center (limited view, only its own items).
 */
export async function getServiceCenterRequests(serviceCenterUserId: string) {
    const { db } = await connectToDatabase();
    const serviceRequestsCollection = db.collection<ServiceRequest>('serviceRequests');
    const me = new ObjectId(serviceCenterUserId);

    const requests = await serviceRequestsCollection.find({
        "servicedProducts.items.acceptedByServiceCenterId": me
    }).toArray();

    const allowed = await allowedFirmIds(requests.map((request) => request.firmId), scCheck("service-center/requests"));
    return requests.filter((request) => !request.firmId || allowed.has(String(request.firmId))).map(request =>
        publicRequest(request, serviceCenterUserId, (item) => item.acceptedByServiceCenterId?.toString() === serviceCenterUserId)
    );
}
