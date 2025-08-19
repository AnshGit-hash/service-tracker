import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// Verifies the user's JWT token and role.
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee' && decodedToken.role !== 'dealer')) {
        return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) };
    }
    if (!decodedToken.firmId || !decodedToken.id) {
        return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing from your profile." }, { status: 403 }) };
    }
    return { decodedToken, error: null };
}
export async function GET(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;

    try {
        const { db } = await connectToDatabase();
        const requests = await db.collection('serviceRequests').aggregate([
            { $match: { firmId: new ObjectId(firmId as string) } },
            { $sort: { updatedAt: -1 } },
            { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
            { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
            { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
            // --- Reverted to the original, more detailed aggregation pipeline ---
            { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'updaterDetails' } },
            { $unwind: { path: "$updaterDetails", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.editedByUserId', foreignField: '_id', as: 'editorDetails' } },
            { $unwind: { path: "$editorDetails", preserveNullAndEmptyArrays: true } },
            { $unwind: { path: "$servicedProducts", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'products', localField: 'servicedProducts.productId', foreignField: '_id', as: 'productInfo' } },
            { $unwind: { path: "$productInfo", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'companies', localField: 'productInfo.companyId', foreignField: '_id', as: 'companyInfo' } },
            { $unwind: { path: "$companyInfo", preserveNullAndEmptyArrays: true } },
            {
                $group: {
                    _id: '$_id',
                    doc: { $first: '$$ROOT' },
                    requesterInfo: { $first: '$requesterInfo' },
                    creatorDetails: { $first: '$creatorDetails' },
                    statusUpdates: {
                        $addToSet: {
                            _id: '$statusUpdates._id',
                            status: '$statusUpdates.status',
                            updatedAt: '$statusUpdates.updatedAt',
                            updatedBy: { $ifNull: ['$updaterDetails.name', 'Unknown'] },
                            details: '$statusUpdates.details',
                            editedAt: '$statusUpdates.editedAt',
                            editedBy: { $ifNull: ['$editorDetails.name', null] }
                        }
                    },
                    servicedProducts: {
                        $addToSet: {
                            $cond: {
                                if: { $eq: [{ $type: "$servicedProducts" }, "missing"] },
                                then: null,
                                else: {
                                    productId: { $toString: '$servicedProducts.productId' },
                                    productName: '$productInfo.name',
                                    model: '$productInfo.modelNo',
                                    companyId: { $toString: '$companyInfo._id' },
                                    companyName: '$companyInfo.name',
                                    quantity: '$servicedProducts.quantity',
                                    items: '$servicedProducts.items'
                                }
                            }
                        }
                    }
                }
            },
            {
                $project: {
                    _id: 0,
                    id: { $toString: '$_id' },
                    rmaCode: '$doc.rmaCode',
                    requesterInfo: 1,
                    servicedProducts: {
                        $filter: {
                            input: "$servicedProducts",
                            as: "item",
                            cond: { $ne: ["$$item", null] }
                        }
                    },
                    billReferenceNo: '$doc.billReferenceNo',
                    billImage: '$doc.billImageUrl',
                    status: '$doc.status',
                    statusUpdates: {
                        $map: {
                            input: '$statusUpdates', as: 'update', in: {
                                id: { $toString: '$$update._id' },
                                status: '$$update.status',
                                updatedAt: '$$update.updatedAt',
                                updatedBy: '$$update.updatedBy',
                                details: '$$update.details',
                                editedAt: '$$update.editedAt',
                                editedBy: '$$update.editedBy'
                            }
                        }
                    },
                    createdBy: { $ifNull: ['$creatorDetails.name', 'Unknown'] },
                    createdAt: '$doc.createdAt',
                    updatedAt: '$doc.updatedAt',
                    overallServiceCharge: { $ifNull: ['$doc.overallServiceCharge', 0] },
                }
            }
        ]).toArray();

        return NextResponse.json(requests);

    } catch (err) {
        console.error("Failed to fetch service requests:", err);
        return NextResponse.json({ error: "An internal server error occurred while fetching requests." }, { status: 500 });
    }
}


// Handles POST requests to create a new service request.
export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    try {
        const body = await request.json();
        // --- CHANGE: Destructure the new overallServiceCharge ---
        const { contactId, servicedProducts, billReferenceNo, billImageUrl, overallServiceCharge } = body;

        if (!contactId || !servicedProducts || servicedProducts.length === 0) {
            return NextResponse.json({ error: "Missing required fields (contactId, servicedProducts)." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const rmaCode = `${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;

        const newServiceRequest = {
            firmId: new ObjectId(firmId as string),
            contactId: new ObjectId(contactId),
            rmaCode,
            status: 'in_for_service',
            billReferenceNo: billReferenceNo || null,
            billImageUrl: billImageUrl || null,
            // --- CHANGE: Save the new overallServiceCharge ---
            overallServiceCharge: Number(overallServiceCharge) || 0,
            createdByUserId: new ObjectId(userId as string),
            createdAt: new Date(),
            updatedAt: new Date(),
            servicedProducts: servicedProducts.map((p: any) => ({
                productId: new ObjectId(p.productId),
                productName: p.productName,
                model: p.model,
                companyId: new ObjectId(p.companyId),
                companyName: p.companyName,
                quantity: p.quantity,
                items: p.items.map((item: any) => ({
                    serialNumber: item.serialNumber,
                    problemDescription: item.problemDescription,
                    purchaseDate: item.purchaseDate ? new Date(item.purchaseDate) : null,
                    inWarranty: item.inWarranty,
                    serviceCharge: !item.inWarranty ? (p.baseServiceCharge || 0) : 0,
                })),
            })),
            statusUpdates: [{
                _id: new ObjectId(),
                status: 'in_for_service',
                updatedAt: new Date(),
                updatedByUserId: new ObjectId(userId as string),
                details: { notes: 'Service request created.' }
            }],
        };

        const result = await db.collection('serviceRequests').insertOne(newServiceRequest);
        const createdRequest = { id: result.insertedId.toString(), rmaCode: newServiceRequest.rmaCode };
        return NextResponse.json(createdRequest, { status: 201 });

    } catch (err) {
        console.error("Failed to create service request:", err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
}