import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// ... (Interface definitions and verifyUser function remain the same)
interface StatusUpdate { status: string; updatedAt: Date; updatedByUserId: ObjectId; details: Record<string, any>; }
interface ServiceRequest { _id: ObjectId; firmId: ObjectId; status: string; statusUpdates: StatusUpdate[]; customerName: string; customerPhone: string; customerEmail?: string; customerAddress: string; serialNo?: string; problemDescription: string; billReferenceNo?: string; productId: ObjectId; purchaseDate?: Date; inWarranty: boolean; estimatedCost?: number | null; finalCost?: number | null; }
async function verifyUser(request: NextRequest) {
  const tokenCookie = request.cookies.get("token");
  if (!tokenCookie) { return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) }; }
  const token = tokenCookie.value;
  const decodedToken = await verifyJwtToken(token);
  if (!decodedToken || (decodedToken.role !== 'firmAdmin' && decodedToken.role !== 'employee')) { return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) }; }
  if (!decodedToken.firmId || !decodedToken.id) { return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing from your profile." }, { status: 403 }) }; }
  return { decodedToken, error: null };
}

// ... (GET handler remains the same)
export async function GET(request: NextRequest, context: { params: { id: string } }) {
  const { decodedToken, error } = await verifyUser(request);
  if (error) { return error; }
  const { id } = context.params;
  const firmId = decodedToken.firmId;
  try {
    const { db } = await connectToDatabase();
    const result = await db.collection('serviceRequests').aggregate([
      { $match: { _id: new ObjectId(id as string), firmId: new ObjectId(firmId as string) } },
      { $lookup: { from: 'products', localField: 'productId', foreignField: '_id', as: 'productDetails' } },
      { $lookup: { from: 'companies', localField: 'productDetails.companyId', foreignField: '_id', as: 'companyDetails' } },
      { $unwind: { path: "$productDetails", preserveNullAndEmptyArrays: true } },
      { $unwind: { path: "$companyDetails", preserveNullAndEmptyArrays: true } },
      { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'statusUpdates.userDetails' } },
      { $unwind: { path: "$statusUpdates.userDetails", preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: '$_id',
          doc: { $first: '$$ROOT' },
          statusUpdates: { $push: { status: '$statusUpdates.status', updatedAt: '$statusUpdates.updatedAt', updatedBy: { $ifNull: ['$statusUpdates.userDetails.name', 'Unknown User'] }, details: '$statusUpdates.details' } }
        }
      },
      {
        $project: {
            _id: 0, 
            id: { $toString: '$_id' }, 
            rmaCode: '$doc.rmaCode', 
            customerName: '$doc.customerName', 
            customerPhone: '$doc.customerPhone', 
            customerAddress: '$doc.customerAddress',
            productName: { $ifNull: ['$doc.productDetails.name', 'N/A'] }, 
            productModel: { $ifNull: ['$doc.productDetails.modelNo', 'N/A'] }, 
            companyName: { $ifNull: ['$doc.companyDetails.name', 'N/A'] },
            serialNumber: '$doc.serialNo', 
            purchaseDate: '$doc.purchaseDate', 
            problemDescription: '$doc.problemDescription', 
            inWarranty: '$doc.inWarranty', 
            status: '$doc.status',
            createdAt: '$doc.createdAt', 
            statusUpdates: 1, 
            billImage: { $ifNull: ['$doc.billImage', null] },
            estimatedCost: { $ifNull: ['$doc.estimatedCost', null] },
            finalCost: { $ifNull: ['$doc.finalCost', null] },
            billReferenceNo: { $ifNull: ['$doc.billReferenceNo', null] },
            productId: { $ifNull: [{ $toString: '$doc.productId' }, null] },
            customerEmail: { $ifNull: ['$doc.customerEmail', null] },
        }
      }
    ]).toArray();
    if (result.length === 0) { return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 }); }
    return NextResponse.json(result[0]);
  } catch (err) {
    console.error("Failed to fetch service request details:", err);
    return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
  }
}

/**
 * **UPDATED**: This PUT handler now "learns" from user input and saves it to the company document.
 */
export async function PUT(request: NextRequest, context: { params: { id: string } }) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const { id } = context.params;
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    try {
        const body = await request.json();
        const { db } = await connectToDatabase();
        const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');
        
        const updateOperation: any = { $set: {}, $push: {} };
        let logDetails: Record<string, any> = {};
        let logStatus = "";

        const existingRequest = await serviceRequestCollection.findOne({
            _id: new ObjectId(id as string),
            firmId: new ObjectId(firmId as string)
        });

        if (!existingRequest) {
            return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 });
        }

        if (body.status) {
            logStatus = body.status;
            logDetails = { ...body.details, from: existingRequest.status, to: body.status };
            updateOperation.$set.status = body.status;
            if (body.status === 'backFromService' && body.details?.finalEstimate) {
                updateOperation.$set.finalCost = Number(body.details.finalEstimate);
            }
        } 
        else {
            logStatus = "informationUpdated";
            const { customerName, customerPhone, customerEmail, customerAddress, serialNo, problemDescription, billReferenceNo, productId, purchaseDate, inWarranty, estimatedCost } = body;
            const changes: Record<string, any> = {};
            if (customerName && customerName !== existingRequest.customerName) { updateOperation.$set.customerName = customerName; changes.customerName = { from: existingRequest.customerName, to: customerName }; }
            if (customerPhone && customerPhone !== existingRequest.customerPhone) { updateOperation.$set.customerPhone = customerPhone; changes.customerPhone = { from: existingRequest.customerPhone, to: customerPhone }; }
            if (customerEmail && customerEmail !== existingRequest.customerEmail) { updateOperation.$set.customerEmail = customerEmail; changes.customerEmail = { from: existingRequest.customerEmail, to: customerEmail }; }
            if (customerAddress && customerAddress !== existingRequest.customerAddress) { updateOperation.$set.customerAddress = customerAddress; changes.customerAddress = { from: existingRequest.customerAddress, to: customerAddress }; }
            if (serialNo && serialNo !== existingRequest.serialNo) { updateOperation.$set.serialNo = serialNo; changes.serialNo = { from: existingRequest.serialNo, to: serialNo }; }
            if (problemDescription && problemDescription !== existingRequest.problemDescription) { updateOperation.$set.problemDescription = problemDescription; changes.problemDescription = { from: existingRequest.problemDescription, to: problemDescription }; }
            if (billReferenceNo !== undefined && billReferenceNo !== existingRequest.billReferenceNo) { updateOperation.$set.billReferenceNo = billReferenceNo; changes.billReferenceNo = { from: existingRequest.billReferenceNo, to: billReferenceNo }; }
            if (productId && productId !== existingRequest.productId.toString()) { updateOperation.$set.productId = new ObjectId(productId); changes.productId = { from: existingRequest.productId.toString(), to: productId }; }
            if (purchaseDate && new Date(purchaseDate).toISOString() !== existingRequest.purchaseDate?.toISOString()) { updateOperation.$set.purchaseDate = new Date(purchaseDate); changes.purchaseDate = { from: existingRequest.purchaseDate, to: new Date(purchaseDate) }; }
            if (inWarranty !== undefined && inWarranty !== existingRequest.inWarranty) { updateOperation.$set.inWarranty = inWarranty; changes.inWarranty = { from: existingRequest.inWarranty, to: inWarranty }; }
            if (estimatedCost !== undefined && estimatedCost !== existingRequest.estimatedCost) { updateOperation.$set.estimatedCost = estimatedCost; changes.estimatedCost = { from: existingRequest.estimatedCost, to: estimatedCost }; }
            logDetails = { changes };
        }

        const newLogEntry: StatusUpdate = {
            status: logStatus,
            updatedAt: new Date(),
            updatedByUserId: new ObjectId(userId as string),
            details: logDetails,
        };
        updateOperation.$push.statusUpdates = newLogEntry;

        const result = await serviceRequestCollection.findOneAndUpdate(
            { _id: new ObjectId(id as string) },
            updateOperation,
            { returnDocument: 'after' }
        );

        if (!result) { return NextResponse.json({ error: "Update failed. Please try again." }, { status: 500 }); }
        
        // **NEW**: Learn from the input and update the company's common details
        if (body.status && Object.keys(body.details).length > 0) {
            const product = await db.collection('products').findOne({ _id: existingRequest.productId });
            if (product && product.companyId) {
                const companyUpdate: any = {};
                for (const [key, value] of Object.entries(body.details)) {
                    if (typeof value === 'string' && value.trim() !== '') {
                        // Use dot notation to update nested fields
                        const fieldPath = `commonStatusDetails.${body.status}.${key}`;
                        companyUpdate[fieldPath] = value;
                    }
                }
                if (Object.keys(companyUpdate).length > 0) {
                    await db.collection('companies').updateOne(
                        { _id: product.companyId },
                        // Use $addToSet to add the new value only if it doesn't already exist
                        { $addToSet: companyUpdate }
                    );
                }
            }
        }

        return NextResponse.json(result);

    } catch (err) {
      console.error("Failed to update service request:", err);
      return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
