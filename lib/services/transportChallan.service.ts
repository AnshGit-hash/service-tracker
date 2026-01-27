import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { TransportChallan } from "@/lib/models/transportChallan.model";
import { ServiceRequest } from "@/lib/models/serviceRequest.model";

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
            quantity: 1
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