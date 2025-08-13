import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// --- INTERFACES ---
interface ServicedProductInDB {
    productId: ObjectId;
    productName: string;
    model: string;
    companyId: ObjectId;
    companyName: string;
    quantity: number;
    serialNumbers: string[];
    purchaseDate: Date | null;
    inWarranty: boolean;
    problemDescriptions: string[];
}

interface ServicedProductFromClient {
    productId: string;
    productName: string;
    model: string;
    companyId: string;
    companyName: string;
    quantity: number;
    serialNumbers: string[];
    purchaseDate: string;
    inWarranty: boolean;
    problemDescriptions: string[];
}

// Helper to verify the user's token and role.
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) { return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) }; }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee' && decodedToken.role !== 'dealer')) { return { decodedToken: null, error: NextResponse.json({ error: "Access denied." }, { status: 403 }) }; }
    if (!decodedToken.firmId || !decodedToken.id) { return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing." }, { status: 403 }) }; }
    return { decodedToken, error: null };
}

// GET handler to fetch a single service request for editing.
export async function GET(request: NextRequest, context: { params: { id: string } }) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const { id } = context.params;
    const firmId = decodedToken.firmId;

    try {
        const { db } = await connectToDatabase();
        const result = await db.collection('serviceRequests').aggregate([
            { $match: { _id: new ObjectId(id), firmId: new ObjectId(firmId as string) } },
            { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
            { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
            { $unwind: { path: "$servicedProducts", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'products', localField: 'servicedProducts.productId', foreignField: '_id', as: 'productInfo' } },
            { $unwind: { path: "$productInfo", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'companies', localField: 'productInfo.companyId', foreignField: '_id', as: 'companyInfo' } },
            { $unwind: { path: "$companyInfo", preserveNullAndEmptyArrays: true } },
            {
                $group: {
                    _id: '$_id',
                    doc: { $first: '$$ROOT' },
                    servicedProducts: {
                        $push: {
                            productId: { $toString: '$servicedProducts.productId' },
                            productName: '$productInfo.name',
                            model: '$productInfo.modelNo',
                            companyId: { $toString: '$companyInfo._id' },
                            companyName: '$companyInfo.name',
                            quantity: '$servicedProducts.quantity',
                            serialNumbers: '$servicedProducts.serialNumbers',
                            purchaseDate: '$servicedProducts.purchaseDate',
                            inWarranty: '$servicedProducts.inWarranty',
                            problemDescriptions: '$servicedProducts.problemDescriptions',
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
                    requesterInfo: '$doc.requesterInfo',
                    servicedProducts: 1,
                    billReferenceNo: '$doc.billReferenceNo',
                }
            }
        ]).toArray();

        if (result.length === 0) {
            return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 });
        }
        return NextResponse.json(result[0]);

    } catch (err) {
        console.error("Failed to fetch service request:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

// PUT handler to update an existing service request.
export async function PUT(request: NextRequest, context: { params: { id: string } }) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const { id } = context.params;
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    try {
        const body = await request.json();
        const { db } = await connectToDatabase();
        const serviceRequestCollection = db.collection('serviceRequests');

        const existingRequest = await serviceRequestCollection.findOne({
            _id: new ObjectId(id as string),
            firmId: new ObjectId(firmId as string)
        });

        if (!existingRequest) {
            return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 });
        }

        const updateOperation: any = { $set: {} };
        let newLogEntry: any = null;

        if (body.status) {
            updateOperation.$set.status = body.status;
            newLogEntry = {
                _id: new ObjectId(),
                status: body.status,
                updatedAt: new Date(),
                updatedByUserId: new ObjectId(userId as string),
                details: { ...body.details, from: existingRequest.status, to: body.status },
            };
        } else {
            const { requesterType, requesterInfo, servicedProducts, billReferenceNo } = body;
            const changes: Record<string, any> = {};

            // **IMPROVED LOGGING**: Detailed change tracking for requester info
            const checkChange = (key: string, from: any, to: any, name: string) => {
                if (from !== to) {
                    changes[key] = { name, from: from || 'N/A', to: to || 'N/A' };
                }
            };
            checkChange('requesterType', existingRequest.requesterType, requesterType, 'Requester Type');
            checkChange('requesterName', existingRequest.requesterInfo?.name, requesterInfo.name, 'Name');
            checkChange('requesterPhone', existingRequest.requesterInfo?.phone, requesterInfo.phone, 'Phone');
            checkChange('requesterAddress', existingRequest.requesterInfo?.address, requesterInfo.address, 'Address');
            checkChange('requesterEmail', existingRequest.requesterInfo?.email, requesterInfo.email, 'Email');
            checkChange('dealerId', existingRequest.requesterInfo?.dealerId?.toString(), requesterInfo.dealerId, 'Dealer');
            checkChange('billReferenceNo', existingRequest.billReferenceNo, billReferenceNo, 'Bill Reference No.');

            // **IMPROVED LOGGING**: Detailed change tracking for serviced products
            const productChanges: string[] = [];
            const oldProducts: ServicedProductInDB[] = existingRequest.servicedProducts || [];
            const newProducts: ServicedProductFromClient[] = servicedProducts || [];
            const oldProductsMap = new Map(oldProducts.map(p => [p.productId.toString(), p]));
            const newProductsMap = new Map(newProducts.map(p => [p.productId, p]));

            for (const [productId, newProd] of newProductsMap.entries()) {
                const oldProd = oldProductsMap.get(productId);
                if (!oldProd) {
                    productChanges.push(`Added Product: ${newProd.productName} (${newProd.model}).`);
                    continue;
                }
                if (newProd.quantity !== oldProd.quantity) { productChanges.push(`${newProd.productName}: Quantity changed from ${oldProd.quantity} to ${newProd.quantity}.`); }
                if (newProd.inWarranty !== oldProd.inWarranty) { productChanges.push(`${newProd.productName}: Warranty status changed to ${newProd.inWarranty ? 'In Warranty' : 'Out of Warranty'}.`); }
                if (JSON.stringify(newProd.serialNumbers) !== JSON.stringify(oldProd.serialNumbers)) { productChanges.push(`${newProd.productName}: Serial numbers were updated.`); }
                if (JSON.stringify(newProd.problemDescriptions) !== JSON.stringify(oldProd.problemDescriptions)) { productChanges.push(`${newProd.productName}: Problem descriptions were updated.`); }
            }
            for (const [productId, oldProd] of oldProductsMap.entries()) {
                if (!newProductsMap.has(productId)) {
                    productChanges.push(`Removed Product: ${oldProd.productName} (${oldProd.model}).`);
                }
            }
            if (productChanges.length > 0) {
                changes.servicedProducts = { name: 'Serviced Products', changes: productChanges };
            }

            if (Object.keys(changes).length > 0) {
                newLogEntry = {
                    _id: new ObjectId(),
                    status: "informationUpdated",
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(userId as string),
                    details: { changes },
                };
            }

            updateOperation.$set = {
                requesterType,
                requesterInfo: { ...requesterInfo, dealerId: requesterInfo.dealerId ? new ObjectId(requesterInfo.dealerId) : null },
                billReferenceNo,
                servicedProducts: servicedProducts.map((p: ServicedProductFromClient) => ({
                    productId: new ObjectId(p.productId),
                    productName: p.productName,
                    model: p.model,
                    companyId: new ObjectId(p.companyId),
                    companyName: p.companyName,
                    quantity: p.quantity,
                    serialNumbers: p.serialNumbers,
                    purchaseDate: p.purchaseDate ? new Date(p.purchaseDate) : null,
                    inWarranty: p.inWarranty,
                    problemDescriptions: p.problemDescriptions,
                })),
            };
            updateOperation.$unset = { problemDescription: "" };
        }

        if (newLogEntry) {
            updateOperation.$push = { statusUpdates: newLogEntry };
        }

        if (Object.keys(updateOperation.$set).length > 0 || newLogEntry) {
            updateOperation.$set.updatedAt = new Date();
            await serviceRequestCollection.updateOne({ _id: new ObjectId(id as string) }, updateOperation);
        }

        if (body.status && Object.keys(body.details).length > 0 && existingRequest.servicedProducts.length > 0) {
            const firstProductId = existingRequest.servicedProducts[0].productId;
            const product = await db.collection('products').findOne({ _id: firstProductId });
            if (product && product.companyId) {
                const companyUpdate: any = {};
                for (const [key, value] of Object.entries(body.details)) {
                    if (typeof value === 'string' && value.trim() !== '') {
                        const fieldPath = `commonStatusDetails.${body.status}.${key}`;
                        companyUpdate[fieldPath] = value;
                    }
                }
                if (Object.keys(companyUpdate).length > 0) {
                    await db.collection('companies').updateOne({ _id: product.companyId }, { $set: companyUpdate });
                }
            }
        }

        return NextResponse.json({ message: "Update successful" });

    } catch (err) {
        console.error("Failed to update service request:", err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
}
