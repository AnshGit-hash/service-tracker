import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { ServiceRequest, StatusUpdate, ServiceStatus } from "@/lib/models/serviceRequest.model";
import { notifyServiceCentreActivity } from "@/lib/services/notification-events";

/**
 * Finds a service request item by its serial number.
 * @param serialNumber - The serial number of the item to find.
 * @returns The service request containing the item, or null if not found.
 */
export async function findServiceRequestBySerialNumber(serialNumber: string) {
    const { db } = await connectToDatabase();
    const serviceRequests = db.collection<ServiceRequest>('serviceRequests');

    const request = await serviceRequests.findOne({ "servicedProducts.items.serialNumber": serialNumber });

    if (!request) {
        return null;
    }

    // Find the specific item to return its details as well
    let foundItem = null;
    for (const product of request.servicedProducts) {
        const item = product.items.find(i => i.serialNumber === serialNumber);
        if (item) {
            foundItem = item;
            break;
        }
    }
    
    // FIX: Convert the BSON ObjectId to a string before sending to the client
    const { _id, ...restOfRequest } = request;

    return {
        id: _id.toString(),
        ...restOfRequest,
        item: foundItem
    };
}

/**
 * Marks a product as accepted by a service center and adds an initial status update.
 * @param serviceId - The ID of the service request.
 * @param serialNumber - The serial number of the item to accept.
 * @param serviceCenterUserId - The ID of the service center user accepting the product.
 * @returns True if the acceptance was successful.
 */
export async function acceptProductForService(serviceId: string, serialNumber: string, serviceCenterUserId: string) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: 'in_for_service',
        updatedAt: new Date(),
        updatedByUserId: new ObjectId(serviceCenterUserId),
        details: { note: "Product accepted by service center." },
    };

    const result = await serviceRequestCollection.updateOne(
        { 
            _id: new ObjectId(serviceId),
            "servicedProducts.items.serialNumber": serialNumber 
        },
        {
            $set: { 
                "servicedProducts.$[].items.$[elem].acceptedByServiceCenterId": new ObjectId(serviceCenterUserId),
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
        throw new Error("Service request or item not found.");
    }

    const request = await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId) }, { projection: { rmaCode: 1, firmId: 1, createdByUserId: 1, contactId: 1 } });
    if (request) await notifyServiceCentreActivity(request as any, serviceCenterUserId, "Service centre accepted an item", serialNumber);

    return result.modifiedCount > 0;
}


/**
 * Updates the status of a service request item from the service center.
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
        { _id: new ObjectId(serviceId) },
        {
            $push: { serviceCenterStatusUpdates: newLogEntry },
            $set: { updatedAt: new Date() }
        }
    );

    if (result.matchedCount === 0) {
        throw new Error("Service request not found.");
    }

    const request = await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId) }, { projection: { rmaCode: 1, firmId: 1, createdByUserId: 1, contactId: 1 } });
    if (request) {
        const label = newStatus.replace(/_/g, " ");
        await notifyServiceCentreActivity(request as any, userId, `Service centre update: ${label}`, serialNumber);
    }

    return true;
}

/**
 * Fetches all service requests that have items accepted by a specific service center user.
 * @param serviceCenterUserId - The ID of the service center user.
 * @returns A list of service requests relevant to the service center.
 */
export async function getServiceCenterRequests(serviceCenterUserId: string) {
    const { db } = await connectToDatabase();
    const serviceRequestsCollection = db.collection<ServiceRequest>('serviceRequests');
    
    const requests = await serviceRequestsCollection.find({
        "servicedProducts.items.acceptedByServiceCenterId": new ObjectId(serviceCenterUserId)
    }).toArray();

    // Filter the items in each request to only show those accepted by the current service center
    return requests.map(request => {
        const filteredProducts = request.servicedProducts.map(product => {
            const acceptedItems = product.items.filter(item => 
                item.acceptedByServiceCenterId?.toString() === serviceCenterUserId
            );
            return { ...product, items: acceptedItems };
        }).filter(product => product.items.length > 0);
        
        const { _id, ...rest } = request;
        return { id: _id.toString(), ...rest, servicedProducts: filteredProducts };
    });
}