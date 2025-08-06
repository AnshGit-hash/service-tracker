import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee'&& decodedToken.role !== 'dealer')) {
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
            { $sort: { createdAt: -1 } },
            { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
            { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
            { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'updaterDetails' } },
            { $unwind: { path: "$updaterDetails", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.editedByUserId', foreignField: '_id', as: 'editorDetails' } },
            { $unwind: { path: "$editorDetails", preserveNullAndEmptyArrays: true } },
            // **MODIFIED**: This now correctly joins with the 'dealers' collection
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
                                    serviceCharge: '$productInfo.serviceCharge',
                                    quantity: '$servicedProducts.quantity',
                                    serialNumbers: '$servicedProducts.serialNumbers',
                                    purchaseDate: '$servicedProducts.purchaseDate',
                                    inWarranty: '$servicedProducts.inWarranty',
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
                            // **MODIFIED**: Now reads the full dealer info directly from the request document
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
                    problemDescription: '$doc.problemDescription',
                    billReferenceNo: '$doc.billReferenceNo',
                    billImage: '$doc.billImageUrl',
                    rmaSlipUrl: '$doc.rmaSlipUrl',
                    customerReference: '$doc.customerReference',
                    status: {
                       $switch: {
                          branches: [
                                      { case: { $eq: ['$doc.status', 'in_for_service'] }, then: 'in_for_service' },
                                      { case: { $eq: ['$doc.status', 'gone_for_service'] }, then: 'gone_for_service' },
                                      { case: { $eq: ['$doc.status', 'in_house_repair'] }, then: 'in_house_repair' },
                                      { case: { $eq: ['$doc.status', 'same_day_replacement'] }, then: 'same_day_replacement' },
                                      { case: { $eq: ['$doc.status', 'back_from_service'] }, then: 'back_from_service' },
                                      { case: { $eq: ['$doc.status', 'rejected_for_service'] }, then: 'rejected_for_service' }
                                  ],
                                  default: '$doc.status'
                              }
                          },
                    statusUpdates: {
                        $map: {
                            input: '$statusUpdates', as: 'update', in: {
                                id: { $toString: '$$update._id' }, status: '$$update.status', updatedAt: '$$update.updatedAt',
                                updatedBy: '$$update.updatedBy', details: '$$update.details',
                                editedAt: '$$update.editedAt', editedBy: '$$update.editedBy'
                            }
                        }
                    },
                    estimatedCost: '$doc.estimatedCost',
                    finalCost: '$doc.finalCost',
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

export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    try {
        const body = await request.json();
        const {
            requesterType,
            requesterInfo,
            customerReference,
            servicedProducts,
            problemDescription,
            billReferenceNo,
            billImageUrl,
            estimatedCost
            // Note: rmaSlipUrl is now handled by the PUT request, so it's not needed here.
        } = body;

        if (!requesterType || !requesterInfo || !servicedProducts || servicedProducts.length === 0 || !problemDescription) {
            return NextResponse.json({ error: "Missing required fields for service request." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const rmaCode = `RMA-${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;

        const finalRequesterInfo = { ...requesterInfo };
        if (requesterType === 'dealer' && requesterInfo.dealerId) {
            finalRequesterInfo.dealerId = new ObjectId(requesterInfo.dealerId);
        }

        const newServiceRequest = {
            requesterType,
            requesterInfo: finalRequesterInfo,
            customerReference: customerReference || null,
            firmId: new ObjectId(firmId as string),
            rmaCode,
            status: 'in_for_service',
            problemDescription,
            billReferenceNo: billReferenceNo || null,
            billImage: billImageUrl || null,
            rmaSlipUrl: null, // Initial value is null
            estimatedCost: estimatedCost || null,
            finalCost: null,
            createdByUserId: new ObjectId(userId as string),
            createdAt: new Date(),
            updatedAt: new Date(),
            servicedProducts: servicedProducts.map((p: any) => ({
                ...p,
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