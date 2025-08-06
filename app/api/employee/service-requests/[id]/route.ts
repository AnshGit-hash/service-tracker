import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// Interface for what a status update log entry should contain
interface StatusUpdate {
    _id: ObjectId;
    status: string;
    updatedAt: Date;
    updatedByUserId: ObjectId;
    details: Record<string, any>;
}

interface ServicedProductInDB {
    productId: ObjectId;
    quantity: number;
    inWarranty: boolean;
}

interface ServicedProductFromClient {
    productId: string;
    quantity: number;
    inWarranty: boolean;
}

// Helper to verify the user's token and role
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) { return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) }; }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee'&& decodedToken.role !== 'dealer')) { return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) }; }
    if (!decodedToken.firmId || !decodedToken.id) { return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing from your profile." }, { status: 403 }) }; }
    return { decodedToken, error: null };
}

// GET handler remains unchanged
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
            { $lookup: { from: 'users', localField: 'requesterInfo.dealerId', foreignField: '_id', as: 'dealerDetails' } },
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
                    servicedProducts: {
                        $push: {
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
                                name: '$dealerDetails.name', phone: '$dealerDetails.phone',
                                address: '$dealerDetails.address', email: '$dealerDetails.email',
                            },
                            else: {
                                name: { $ifNull: ['$doc.requesterInfo.name', '$doc.customerName'] },
                                phone: { $ifNull: ['$doc.requesterInfo.phone', '$doc.customerPhone'] },
                                address: { $ifNull: ['$doc.requesterInfo.address', '$doc.customerAddress'] },
                                email: { $ifNull: ['$doc.requesterInfo.email', null] }
                            }
                        }
                    },
                    servicedProducts: 1,
                    problemDescription: '$doc.problemDescription',
                    billReferenceNo: '$doc.billReferenceNo',
                    estimatedCost: '$doc.estimatedCost',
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
        let newLogEntry: StatusUpdate | null = null;
        if (body.rmaSlipUrl) {
            updateOperation.$set.rmaSlipUrl = body.rmaSlipUrl;
        }
       else if (body.status) {
            updateOperation.$set.status = body.status;
            if (body.status === 'backFromService' && body.details?.finalEstimate) {
                updateOperation.$set.finalCost = Number(body.details.finalEstimate);
            }
            newLogEntry = {
                _id: new ObjectId(),
                status: body.status,
                updatedAt: new Date(),
                updatedByUserId: new ObjectId(userId as string),
                details: { ...body.details, from: existingRequest.status, to: body.status },
            };
        } else {
            const { requesterType, requesterInfo, servicedProducts, problemDescription, billReferenceNo, estimatedCost } = body;
            const changes: Record<string, any> = {};

            if (requesterType && requesterType !== existingRequest.requesterType) { changes.requesterType = { from: existingRequest.requesterType, to: requesterType }; }
            if (requesterType === 'customer') {
                if (requesterInfo.name !== existingRequest.requesterInfo?.name) { changes.requesterName = { from: existingRequest.requesterInfo?.name || 'N/A', to: requesterInfo.name }; }
                if (requesterInfo.phone !== existingRequest.requesterInfo?.phone) { changes.requesterPhone = { from: existingRequest.requesterInfo?.phone || 'N/A', to: requesterInfo.phone }; }
                if (requesterInfo.address !== existingRequest.requesterInfo?.address) { changes.requesterAddress = { from: existingRequest.requesterInfo?.address || 'N/A', to: requesterInfo.address }; }
                if (requesterInfo.email !== existingRequest.requesterInfo?.email) { changes.requesterEmail = { from: existingRequest.requesterInfo?.email || 'N/A', to: requesterInfo.email }; }
            } else {
                if (requesterInfo.dealerId !== existingRequest.requesterInfo?.dealerId?.toString()) { changes.dealer = { from: existingRequest.requesterInfo?.dealerId?.toString() || 'N/A', to: requesterInfo.dealerId }; }
            }
            if (problemDescription && problemDescription !== existingRequest.problemDescription) { changes.problemDescription = { from: existingRequest.problemDescription, to: problemDescription }; }
            if (billReferenceNo !== undefined && billReferenceNo !== existingRequest.billReferenceNo) { changes.billReferenceNo = { from: existingRequest.billReferenceNo || 'None', to: billReferenceNo || 'None' }; }
            
            const newEstimatedCost = estimatedCost ? Number(estimatedCost) : null;
            if (newEstimatedCost !== existingRequest.estimatedCost) { changes.estimatedCost = { from: existingRequest.estimatedCost || 0, to: newEstimatedCost || 0 }; }

            const productChanges: string[] = [];
            const oldProducts: ServicedProductInDB[] = existingRequest.servicedProducts || [];
            const newProducts: ServicedProductFromClient[] = servicedProducts || [];
            const allProductIds = [...new Set([...oldProducts.map(p => p.productId.toString()), ...newProducts.map(p => p.productId)])];
            
            if (allProductIds.length > 0) {
                const productDetails = await db.collection('products').find({ _id: { $in: allProductIds.map(id => new ObjectId(id)) } }).toArray();
                const productNamesMap = new Map(productDetails.map(p => [p._id.toString(), p.name]));
                const oldProductsMap = new Map(oldProducts.map(p => [p.productId.toString(), p]));
                const newProductsMap = new Map(newProducts.map(p => [p.productId, p]));

                for (const [productId, newProduct] of newProductsMap.entries()) {
                    const oldProduct = oldProductsMap.get(productId);
                    const productName = productNamesMap.get(productId) || `Product ID ${productId}`;
                    if (oldProduct) {
                        if (newProduct.quantity !== oldProduct.quantity) { productChanges.push(`'${productName}' quantity changed from ${oldProduct.quantity} to ${newProduct.quantity}.`); }
                        if (newProduct.inWarranty !== oldProduct.inWarranty) { productChanges.push(`'${productName}' warranty changed from ${oldProduct.inWarranty ? 'In Warranty' : 'Out of Warranty'} to ${newProduct.inWarranty ? 'In Warranty' : 'Out of Warranty'}.`); }
                    } else {
                        productChanges.push(`Product '${productName}' was added.`);
                    }
                }
                for (const [productId] of oldProductsMap.entries()) {
                    if (!newProductsMap.has(productId)) {
                        const productName = productNamesMap.get(productId) || `Product ID ${productId}`;
                        productChanges.push(`Product '${productName}' was removed.`);
                    }
                }
            }
            if (productChanges.length > 0) {
                changes.servicedProducts = productChanges;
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
                requesterInfo: requesterType === 'dealer' ? { dealerId: new ObjectId(requesterInfo.dealerId) } : requesterInfo,
                servicedProducts: servicedProducts.map((p: any) => ({
                    ...p,
                    productId: new ObjectId(p.productId),
                    quantity: p.quantity,
                    serialNumbers: p.serialNumbers,
                    purchaseDate: p.purchaseDate ? new Date(p.purchaseDate) : null,
                    inWarranty: p.inWarranty,
                })),
                problemDescription,
                billReferenceNo,
                estimatedCost: newEstimatedCost,
            };
        }

        if (newLogEntry) {
            updateOperation.$push = { statusUpdates: newLogEntry };
        }
        
        if (Object.keys(updateOperation.$set).length > 0 || newLogEntry) {
            updateOperation.$set.updatedAt = new Date();
            await serviceRequestCollection.updateOne({ _id: new ObjectId(id as string) }, updateOperation);
        }

        // --- START OF RESTORED LOGIC ---
        // **RESTORED**: Learn from the input and update the company's common details
        if (body.status && Object.keys(body.details).length > 0 && existingRequest.servicedProducts.length > 0) {
            // Find the first product to identify the company
            const firstProductId = existingRequest.servicedProducts[0].productId;
            const product = await db.collection('products').findOne({ _id: firstProductId });

            if (product && product.companyId) {
                const companyUpdate: any = {};
                for (const [key, value] of Object.entries(body.details)) {
                    // Only save new, non-empty string values
                    if (typeof value === 'string' && value.trim() !== '') {
                        const fieldPath = `commonStatusDetails.${body.status}.${key}`;
                        companyUpdate[fieldPath] = value;
                    }
                }
                if (Object.keys(companyUpdate).length > 0) {
                    await db.collection('companies').updateOne(
                        { _id: product.companyId },
                        { $addToSet: companyUpdate } // Use $addToSet to avoid duplicate entries
                    );
                }
            }
        }
        // --- END OF RESTORED LOGIC ---

        return NextResponse.json({ message: "Update successful" });

    } catch (err) {
        console.error("Failed to update service request:", err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
}
