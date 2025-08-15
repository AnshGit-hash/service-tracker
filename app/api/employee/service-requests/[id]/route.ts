import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// --- Interfaces ---
interface ServicedItem { serialNumber: string; problemDescription: string; purchaseDate: Date | null; inWarranty: boolean; }
interface ServicedProductFromClient { productId: string; productName: string; model: string; companyId: string; companyName: string; quantity: number; items: { serialNumber: string; problemDescription: string; purchaseDate: string; inWarranty: boolean; }[]; }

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
        const result = await db.collection('serviceRequests').findOne(
            { _id: new ObjectId(id), firmId: new ObjectId(firmId as string) }
        );

        if (!result) {
            return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 });
        }
        return NextResponse.json(result);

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
            const { contactId, servicedProducts, billReferenceNo } = body;
            const changes: Record<string, any> = {};

            // Since requesterInfo is no longer on the service request, we don't log its changes here.
            // That is handled by the PUT /api/firm-admin/contacts route.
            
            const productChanges: string[] = [];
            const oldProductsJSON = JSON.stringify(existingRequest.servicedProducts);
            const newProductsJSON = JSON.stringify(servicedProducts);
            
            if(oldProductsJSON !== newProductsJSON){
                productChanges.push(`Serviced product details were updated.`);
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
                contactId: new ObjectId(contactId),
                billReferenceNo,
                servicedProducts: servicedProducts.map((p: ServicedProductFromClient) => ({
                    productId: new ObjectId(p.productId),
                    productName: p.productName,
                    model: p.model,
                    companyId: new ObjectId(p.companyId),
                    companyName: p.companyName,
                    quantity: p.quantity,
                    items: p.items.map(item => ({
                        serialNumber: item.serialNumber,
                        problemDescription: item.problemDescription,
                        purchaseDate: item.purchaseDate ? new Date(item.purchaseDate) : null,
                        inWarranty: item.inWarranty,
                    })),
                })),
            };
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