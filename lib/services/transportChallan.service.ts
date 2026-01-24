import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { TransportChallan } from "@/lib/models/transportChallan.model";
import { ServiceRequest } from "@/lib/models/serviceRequest.model";

export async function getServiceStock(firmId: string) {
    const { db } = await connectToDatabase();

    const stockItems = await db.collection<ServiceRequest>("serviceRequests").aggregate([
        {
            $match: {
                firmId: new ObjectId(firmId),
                // FIX: Removed "status: { $ne: 'closed' }"
                // Instead, we filter for documents that HAVE at least one item with the statuses we need.
                // This allows 'closed' requests to appear if they contain a 'same_day_replacement' item.
                "servicedProducts.items.status": { 
                    $in: ["in_for_service", "in_house_repair", "closed", "same_day_replacement"] 
                }
            }
        },
        { $unwind: "$servicedProducts" },
        { $unwind: "$servicedProducts.items" },
        {
            $match: {
                // Filter the specific items after unwinding
                "servicedProducts.items.status": { 
                    $in: ["in_for_service", "in_house_repair", "closed", "same_day_replacement"] 
                }
            }
        },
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
                inWarranty: "$servicedProducts.items.inWarranty"
            }
        }
    ]).toArray();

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