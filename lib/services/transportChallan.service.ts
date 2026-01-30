// lib/services/transportChallan.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { TransportChallan, TransportChallanItemReceiveDetails } from "@/lib/models/transportChallan.model";
import { ServiceRequest, ServiceStatus } from "@/lib/models/serviceRequest.model";
import { updateServiceRequestItemStatus } from "./serviceRequest.service";

// UPDATED: Accepts 'search' parameter for server-side filtering
export async function getServiceStock(firmId: string, search: string = "") {
    const { db } = await connectToDatabase();

    const allowedStatuses = ["in_for_service", "same_day_replacement"];

    const pipeline: any[] = [
        {
            $match: {
                firmId: new ObjectId(firmId),
                // Pre-filter: Only look at docs that HAVE relevant items to speed up processing
                "servicedProducts.items.status": {
                    $in: allowedStatuses
                }
            }
        },
        { $unwind: "$servicedProducts" },
        { $unwind: "$servicedProducts.items" },
        {
            $match: {
                // Filter the specific items after unwinding.
                // STRICTLY limiting to 'in_for_service' and 'same_day_replacement'
                "servicedProducts.items.status": {
                    $in: allowedStatuses
                }
            }
        }
    ];

    // --- Apply Search Filter (Backend Side) ---
    if (search.trim()) {
        const regex = new RegExp(search.trim(), 'i'); // Case-insensitive
        pipeline.push({
            $match: {
                // STRICT SEARCH: Only checks Serial Number and RMA Code. 
                $or: [
                    { "servicedProducts.items.serialNumber": regex },
                    { "rmaCode": regex }
                ]
            }
        });
    }

    // Continue with projection and sorting
    pipeline.push(
        {
            $project: {
                _id: 0,
                serviceRequestId: "$_id",
                rmaCode: "$rmaCode",
                productId: "$servicedProducts.productId",
                productName: "$servicedProducts.productName",
                modelNo: "$servicedProducts.modelNo",
                companyName: "$servicedProducts.companyName",
                serialNumber: "$servicedProducts.items.serialNumber",
                problemDescription: "$servicedProducts.items.problemDescription",
                status: "$servicedProducts.items.status",
                inWarranty: "$servicedProducts.items.inWarranty",
                createdAt: "$createdAt"
            }
        },
        // Sort by Creation Date (Newest First)
        {
            $sort: { createdAt: -1 }
        }
    );

    const stockItems = await db.collection<ServiceRequest>("serviceRequests").aggregate(pipeline).toArray();

    return stockItems;
}

export async function createTransportChallan(data: any, firmId: string, userId: string) {
    const { db } = await connectToDatabase();

    const { serviceCenterId, serviceCenterName, items, notes } = data;

    if (!serviceCenterId || !items || items.length === 0) {
        throw new Error("Service Center and at least one item are required.");
    }

    const count = await db.collection("transportChallans").countDocuments({ firmId: new ObjectId(firmId) });
    const challanNumber = `TC-${new Date().getFullYear()}-${(count + 1).toString().padStart(4, '0')}`;

    const newChallan: Omit<TransportChallan, "_id"> = {
        firmId: new ObjectId(firmId),
        challanNumber,
        serviceCenterId: new ObjectId(serviceCenterId),
        serviceCenterName,
        items: items.map((item: any) => ({
            serviceRequestId: new ObjectId(item.serviceRequestId),
            rmaCode: item.rmaCode,
            serialNumber: item.serialNumber,
            productName: item.productName,
            modelNo: item.modelNo,
            problemDescription: item.problemDescription,
            quantity: 1,
            // UPDATED: Save the starting status so we know if it was a replacement later
            startingStatus: item.status
        })),
        notes: notes || "",
        status: 'open',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUserId: new ObjectId(userId)
    };

    const result = await db.collection("transportChallans").insertOne(newChallan as any);
    return { ...newChallan, _id: result.insertedId };
}

export async function getTransportChallans(firmId: string) {
    const { db } = await connectToDatabase();
    return await db.collection("transportChallans")
        .find({ firmId: new ObjectId(firmId) })
        .sort({ createdAt: -1 })
        .toArray();
}

export async function updateTransportChallan(id: string, firmId: string, data: any) {
    const { db } = await connectToDatabase();
    const { items, serviceCenterId, serviceCenterName, notes } = data;

    const updateDoc: any = { updatedAt: new Date() };

    if (items) updateDoc.items = items.map((item: any) => ({ ...item, serviceRequestId: new ObjectId(item.serviceRequestId) }));
    if (serviceCenterId) updateDoc.serviceCenterId = new ObjectId(serviceCenterId);
    if (serviceCenterName) updateDoc.serviceCenterName = serviceCenterName;
    if (notes !== undefined) updateDoc.notes = notes;

    const result = await db.collection("transportChallans").updateOne(
        { _id: new ObjectId(id), firmId: new ObjectId(firmId) },
        { $set: updateDoc }
    );

    if (result.matchedCount === 0) throw new Error("Challan not found.");
    return true;
}

export async function deleteTransportChallan(id: string, firmId: string) {
    const { db } = await connectToDatabase();
    const result = await db.collection("transportChallans").deleteOne({
        _id: new ObjectId(id),
        firmId: new ObjectId(firmId)
    });

    if (result.deletedCount === 0) throw new Error("Challan not found.");
    return true;
}

export async function updateTransportChallanStatus(id: string, firmId: string, status: 'sent' | 'closed') {
    const { db } = await connectToDatabase();
    const result = await db.collection("transportChallans").updateOne(
        { _id: new ObjectId(id), firmId: new ObjectId(firmId) },
        { $set: { status, updatedAt: new Date() } }
    );
    if (result.matchedCount === 0) throw new Error("Challan not found.");
    return true;
}

// --- NEW FUNCTION: Handling "Receive" Actions ---
export async function receiveTransportChallanItems(
    firmId: string,
    userId: string,
    receivedItems: {
        originChallanId: string;
        serialNumber: string;
        action: 'repaired' | 'replaced' | 'returned_unrepaired';
        repairCost: string; // From UI as string, convert to number
        newSerialNumber: string;
        remarks: string;
    }[]
) {
    const { db } = await connectToDatabase();
    const receivedAt = new Date();

    // Group items by Challan ID to minimize DB queries
    const itemsByChallan: Record<string, typeof receivedItems> = {};
    for (const item of receivedItems) {
        if (!itemsByChallan[item.originChallanId]) itemsByChallan[item.originChallanId] = [];
        itemsByChallan[item.originChallanId].push(item);
    }

    for (const challanId of Object.keys(itemsByChallan)) {
        const items = itemsByChallan[challanId];
        const challanOid = new ObjectId(challanId);

        // 1. Fetch Challan to verify existence and get serviceRequestIds
        const challan = await db.collection<TransportChallan>("transportChallans").findOne({
            _id: challanOid,
            firmId: new ObjectId(firmId)
        });

        if (!challan) continue; // Skip if invalid

        for (const item of items) {
            // Find the item in the challan doc to get its serviceRequestId
            const originalItem = challan.items.find(i => i.serialNumber === item.serialNumber);
            if (!originalItem) continue;

            const receiveDetails: TransportChallanItemReceiveDetails = {
                action: item.action,
                repairCost: parseFloat(item.repairCost) || 0,
                newSerialNumber: item.newSerialNumber || "",
                remarks: item.remarks || "",
                receivedAt,
                receivedByUserId: new ObjectId(userId)
            };

            // 2. Update Transport Challan: Mark as received and save details
            await db.collection("transportChallans").updateOne(
                { _id: challanOid, "items.serialNumber": item.serialNumber },
                {
                    $set: {
                        "items.$.received": true,
                        "items.$.receiveDetails": receiveDetails
                    }
                }
            );

            // 3. Handle Service Request Updates (Conditional Logic)
            const serviceRequestId = originalItem.serviceRequestId;

            // Fetch the Service Request to check current status
            const serviceRequest = await db.collection<ServiceRequest>("serviceRequests").findOne({
                _id: serviceRequestId
            });

            if (!serviceRequest) continue;

            const product = serviceRequest.servicedProducts.find(p => p.items.some(i => i.serialNumber === item.serialNumber));
            const serviceItem = product?.items.find(i => i.serialNumber === item.serialNumber);

            if (!serviceItem) continue;

            // --- THE CORE LOGIC ---
            // Check if it was originally a replacement (using history or startingStatus if available)
            // or if the current status is still same_day_replacement (unlikely if marked sent, but possible).

            const wasReplacement = serviceRequest.statusUpdates.some(u =>
                u.details?.item === item.serialNumber && u.status === 'same_day_replacement'
            ) || serviceItem.status === 'same_day_replacement';

            if (wasReplacement) {
                // CASE A: Replacement Stock.
                // DO NOT update Service Request Status (keep it as is or closed).
                // DO NOT send notification.
                // The record is already saved in Transport Challan via step #2.
                console.log(`Item ${item.serialNumber} was Replacement Stock. Receive handled silently.`);
            } else {
                // CASE B: Customer Repair.
                // Update Status -> 'back_from_service'
                // Send Notification -> TRUE

                await updateServiceRequestItemStatus(
                    serviceRequestId.toString(),
                    item.serialNumber,
                    firmId,
                    userId,
                    'back_from_service',
                    {
                        notes: `Received from Service Center via Challan ${challan.challanNumber}`,
                        repairCost: receiveDetails.repairCost,
                        serviceCenterAction: item.action
                    },
                    undefined,
                    true // notifyCustomer: TRUE
                );
            }
        }

        // 4. Update Challan Overall Status (Optional: check if all items received)
        const updatedChallan = await db.collection<TransportChallan>("transportChallans").findOne({ _id: challanOid });
        if (updatedChallan) {
            const allReceived = updatedChallan.items.every(i => i.received);
            const anyReceived = updatedChallan.items.some(i => i.received);
            const newStatus = allReceived ? 'fully_received' : (anyReceived ? 'partially_received' : updatedChallan.status);

            if (newStatus !== updatedChallan.status) {
                await db.collection("transportChallans").updateOne(
                    { _id: challanOid },
                    { $set: { status: newStatus } }
                );
            }
        }
    }

    return true;
}