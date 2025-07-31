import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// ... (verifyUser function remains the same)
async function verifyUser(request: NextRequest) {
  const tokenCookie = request.cookies.get("token");
  if (!tokenCookie) {
    return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
  }
  const token = tokenCookie.value;
  const decodedToken = await verifyJwtToken(token);
  if (!decodedToken || (decodedToken.role !== 'firmAdmin' && decodedToken.role !== 'employee')) {
    return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) };
  }
  if (!decodedToken.firmId || !decodedToken.id) {
      return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing from your profile." }, { status: 403 }) };
  }
  return { decodedToken, error: null };
}

// GET handler to fetch all service requests for the logged-in user's firm.
export async function GET(request: NextRequest) {
  const { decodedToken, error } = await verifyUser(request);
  if (error) {
    return error;
  }
  
  const firmId = decodedToken.firmId;

  try {
    const { db } = await connectToDatabase();

    const requests = await db.collection('serviceRequests').aggregate([
      { $match: { firmId: new ObjectId(firmId as string) } },
      { $sort: { createdAt: -1 } },
      { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
      { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: 'products', localField: 'productId', foreignField: '_id', as: 'productDetails' } },
      { $unwind: { path: "$productDetails", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: 'companies', localField: 'productDetails.companyId', foreignField: '_id', as: 'companyDetails' } },
      { $unwind: { path: "$companyDetails", preserveNullAndEmptyArrays: true } },
      { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'statusUpdates.userDetails' } },
      { $unwind: { path: "$statusUpdates.userDetails", preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: '$_id',
          doc: { $first: '$$ROOT' },
          creatorDetails: { $first: '$creatorDetails' },
          productDetails: { $first: '$productDetails' },
          companyDetails: { $first: '$companyDetails' },
          statusUpdates: { 
            $push: {
              status: '$statusUpdates.status',
              updatedAt: '$statusUpdates.updatedAt',
              updatedBy: { $ifNull: ['$statusUpdates.userDetails.name', 'Unknown User'] },
              details: '$statusUpdates.details'
            }
          }
        }
      },
      {
        $project: {
          _id: 0,
          id: { $toString: '$_id' },
          rmaCode: '$doc.rmaCode',
          customerName: '$doc.customerName',
          phone: '$doc.customerPhone',
          address: '$doc.customerAddress',
          customerEmail: { $ifNull: ['$doc.customerEmail', null] },
          productName: { $ifNull: ['$productDetails.name', 'N/A'] },
          productModel: { $ifNull: ['$productDetails.modelNo', 'N/A'] },
          companyName: { $ifNull: ['$companyDetails.name', 'N/A'] },
          serialNumber: '$doc.serialNo',
          purchaseDate: '$doc.purchaseDate',
          problem: { $ifNull: ['$doc.problemDescription', 'No description provided.'] }, 
          warrantyStatus: { $cond: { if: '$doc.inWarranty', then: 'in_warranty', else: 'out_of_warranty' } },
          status: {
            $switch: {
              branches: [
                { case: { $eq: ['$doc.status', 'inForService'] }, then: 'in_for_service' },
                { case: { $eq: ['$doc.status', 'goneForService'] }, then: 'gone_for_service' },
                { case: { $eq: ['$doc.status', 'inHouseRepair'] }, then: 'in_house_repair' },
                { case: { $eq: ['$doc.status', 'sameDayReplacement'] }, then: 'same_day_replacement' },
                { case: { $eq: ['$doc.status', 'backFromService'] }, then: 'back_from_service' },
                { case: { $eq: ['$doc.status', 'rejectedForService'] }, then: 'rejected_for_service' }
              ],
              default: '$doc.status'
            }
          },
          createdAt: '$doc.createdAt',
          updatedAt: { $arrayElemAt: ['$statusUpdates.updatedAt', -1] }, 
          createdBy: { $ifNull: ['$creatorDetails.name', 'Unknown'] },
          firmId: { $toString: '$doc.firmId' },
          billImage: { $ifNull: ['$doc.billImage', null] },
          statusUpdates: '$statusUpdates',
          estimatedCost: { $ifNull: ['$doc.estimatedCost', null] },
          finalCost: { $ifNull: ['$doc.finalCost', null] },
          billReferenceNo: { $ifNull: ['$doc.billReferenceNo', null] },
          // **FIXED HERE**: Added the missing fields required by the Edit Modal
          productId: { $ifNull: [{ $toString: '$doc.productId' }, null] },
          companyId: { $ifNull: [{ $toString: '$productDetails.companyId' }, null] },
          inWarranty: '$doc.inWarranty',
        }
      }
    ]).toArray();

    return NextResponse.json(requests);

  } catch (err) {
    console.error("Failed to fetch service requests:", err);
    return NextResponse.json({ error: "An internal server error occurred while fetching requests." }, { status: 500 });
  }
}

/**
 * POST handler to create new service requests.
 */
export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;
    try {
        const body = await request.json();
        // **UPDATED**: Destructure the new billImageUrl field
        const { customerName, customerPhone, customerAddress, productId, serialNo, purchaseDate, problemDescription, inWarranty, billImageUrl, customerEmail, estimatedCost } = body;
        if (!customerName || !customerPhone || !productId || !problemDescription) {
            return NextResponse.json({ error: "Customer details, product, and problem description are required." }, { status: 400 });
        }
        const { db } = await connectToDatabase();
        const rmaCode = `RMA-${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;
        const newServiceRequest = {
            customerName, 
            customerPhone, 
            customerEmail: customerEmail || '', 
            customerAddress,
            firmId: new ObjectId(firmId as string),
            productId: new ObjectId(productId as string),
            serialNo: serialNo || '',
            purchaseDate: purchaseDate ? new Date(purchaseDate) : null,
            problemDescription, 
            inWarranty: !!inWarranty, 
            rmaCode, 
            status: 'inForService',
            // **UPDATED**: Save the image URL to the 'billImage' field
            billImage: billImageUrl || null,
            createdByUserId: new ObjectId(userId as string),
            estimatedCost: estimatedCost || null,
            finalCost: null,
            statusUpdates: [{
                    status: 'inForService',
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(userId as string),
                    details: { notes: 'Service request created.' }
            }],
            createdAt: new Date()
        };
        const result = await db.collection('serviceRequests').insertOne(newServiceRequest);
        const createdRequest = { id: result.insertedId.toString(), rmaCode: newServiceRequest.rmaCode };
        return NextResponse.json(createdRequest, { status: 201 });
    } catch (err) {
      console.error("Failed to create service request:", err);
      return NextResponse.json({ error: "An internal server error occurred while creating the request." }, { status: 500 });
    }
}
