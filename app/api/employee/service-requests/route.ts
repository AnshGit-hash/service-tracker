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

// Handles GET requests to fetch all service requests for a firm.
export async function GET(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;

    try {
        const { db } = await connectToDatabase();

        const requests = await db.collection('serviceRequests').aggregate([
            { $match: { firmId: new ObjectId(firmId as string) } },
            { $sort: { createdAt: -1 } },
            // Joins for various details
            { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
            { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
            { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'updaterDetails' } },
            { $unwind: { path: "$updaterDetails", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.editedByUserId', foreignField: '_id', as: 'editorDetails' } },
            { $unwind: { path: "$editorDetails", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'dealers', localField: 'requesterInfo.dealerId', foreignField: '_id', as: 'dealerDetails' } },
            { $unwind: { path: "$dealerDetails", preserveNullAndEmptyArrays: true } },
            { $unwind: { path: "$servicedProducts", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'products', localField: 'servicedProducts.productId', foreignField: '_id', as: 'productInfo' } },
            { $unwind: { path: "$productInfo", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'companies', localField: 'productInfo.companyId', foreignField: '_id', as: 'companyInfo' } },
            { $unwind: { path: "$companyInfo", preserveNullAndEmptyArrays: true } },
            {
                $group: {
                    _id: '$_id',
                    doc: { $first: '$$ROOT' },
                    creatorDetails: { $first: '$creatorDetails' },
                    dealerDetails: { $first: '$dealerDetails' },
                    statusUpdates: {
                        $addToSet: {
                            _id: '$statusUpdates._id', status: '$statusUpdates.status', updatedAt: '$statusUpdates.updatedAt',
                            updatedBy: { $ifNull: ['$updaterDetails.name', 'Unknown'] }, details: '$statusUpdates.details',
                            editedAt: '$statusUpdates.editedAt', editedBy: { $ifNull: ['$editorDetails.name', null] }
                        }
                    },
                    // --- CHANGE 1: Group serviced products with their problem descriptions ---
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
                                    serialNumbers: '$servicedProducts.serialNumbers',
                                    purchaseDate: '$servicedProducts.purchaseDate',
                                    inWarranty: '$servicedProducts.inWarranty',
                                    problemDescriptions: '$servicedProducts.problemDescriptions' // Add this line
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
                    requesterType: { $ifNull: ['$doc.requesterType', 'customer'] },
                    requesterInfo: {
                        $cond: {
                            if: { $eq: [{ $ifNull: ['$doc.requesterType', 'customer'] }, 'dealer'] },
                            then: {
                                dealerId: { $toString: '$doc.requesterInfo.dealerId' },
                                name: '$doc.requesterInfo.name',
                                phone: '$doc.requesterInfo.phone',
                                address: '$doc.requesterInfo.address',
                                email: '$doc.requesterInfo.email',
                            },
                            else: {
                                name: { $ifNull: ['$doc.requesterInfo.name', null] },
                                phone: { $ifNull: ['$doc.requesterInfo.phone', null] },
                                address: { $ifNull: ['$doc.requesterInfo.address', null] },
                                email: { $ifNull: ['$doc.requesterInfo.email', null] }
                            }
                        }
                    },
                    servicedProducts: {
                        $filter: {
                            input: "$servicedProducts",
                            as: "item",
                            cond: { $ne: ["$$item", null] }
                        }
                    },
                    // --- CHANGE 2: Remove the old top-level problemDescription field ---
                    // problemDescription: '$doc.problemDescription', 
                    billReferenceNo: '$doc.billReferenceNo',
                    billImage: '$doc.billImageUrl',
                    status: '$doc.status', // Simplified status projection
                    statusUpdates: {
                        $map: {
                            input: '$statusUpdates', as: 'update', in: {
                                id: { $toString: '$$update._id' }, status: '$$update.status', updatedAt: '$$update.updatedAt',
                                updatedBy: '$$update.updatedBy', details: '$$update.details',
                                editedAt: '$$update.editedAt', editedBy: '$$update.editedBy'
                            }
                        }
                    },
                    createdBy: { $ifNull: ['$creatorDetails.name', 'Unknown'] },
                    createdAt: '$doc.createdAt',
                    updatedAt: '$doc.updatedAt',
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
        // --- CHANGE 3: Remove `problemDescription` from destructuring ---
        const {
            requesterType,
            requesterInfo,
            servicedProducts,
            // problemDescription, // Removed
            billReferenceNo,
            billImageUrl,
        } = body;

        // --- CHANGE 4: Update validation ---
        if (!requesterType || !requesterInfo || !servicedProducts || servicedProducts.length === 0) {
            return NextResponse.json({ error: "Missing required fields for service request." }, { status: 400 });
        }
        // Optional: Add deeper validation for the contents of servicedProducts
        for (const p of servicedProducts) {
            if (!p.productId || !p.problemDescriptions || p.problemDescriptions.length !== p.quantity) {
                return NextResponse.json({ error: "Invalid serviced product data. Each product must have descriptions matching its quantity." }, { status: 400 });
            }
        }

        const { db } = await connectToDatabase();
        const rmaCode = `${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;

        const finalRequesterInfo = { ...requesterInfo };
        if (requesterType === 'dealer' && requesterInfo.dealerId) {
            finalRequesterInfo.dealerId = new ObjectId(requesterInfo.dealerId);
        }

        // --- CHANGE 5: Remove `problemDescription` from the new request object ---
        const newServiceRequest = {
            requesterType,
            requesterInfo: finalRequesterInfo,
            firmId: new ObjectId(firmId as string),
            rmaCode,
            status: 'in_for_service',
            // problemDescription, // Removed
            billReferenceNo: billReferenceNo || null,
            billImage: billImageUrl || null,
            createdByUserId: new ObjectId(userId as string),
            createdAt: new Date(),
            updatedAt: new Date(),
            servicedProducts: servicedProducts.map((p: any) => ({
                ...p, // This will include the `problemDescriptions` array
                productId: new ObjectId(p.productId),
                purchaseDate: p.purchaseDate ? new Date(p.purchaseDate) : null,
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
