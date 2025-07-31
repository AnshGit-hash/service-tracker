import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Middleware to verify the JWT from a cookie and extract firm admin details.
 * @param {NextRequest} request - The incoming Next.js request.
 * @returns {Promise<{decodedToken: any | null, error: NextResponse | null}>}
 */
async function verifyFirmAdmin(request: NextRequest) {
  const tokenCookie = request.cookies.get("token");
  if (!tokenCookie) {
    return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
  }

  const token = tokenCookie.value;
  const decodedToken = await verifyJwtToken(token);

  if (!decodedToken || (decodedToken.role !== 'firmAdmin' && decodedToken.role !== 'employee')) {
    return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) };
  }
  
  if (!decodedToken.firmId) {
      return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 }) };
  }


  return { decodedToken, error: null }; // Successful authorization
}


/**
 * GET handler to fetch all products for the logged-in firm admin's firm.
 */
export async function GET(request: NextRequest) {
  const { decodedToken, error } = await verifyFirmAdmin(request);
  if (error) {
    return error;
  }
  
  // The verifyFirmAdmin function ensures firmId exists, so we can access it directly.
  const firmId = decodedToken.firmId;

  try {
    const { db } = await connectToDatabase();

    const products = await db.collection('products').aggregate([
      {
        // FIX: Cast firmId to string to satisfy ObjectId constructor
        $match: { firmId: new ObjectId(firmId as string) }
      },
      {
        $lookup: {
          from: 'companies',
          localField: 'companyId',
          foreignField: '_id',
          as: 'companyDetails'
        }
      },
      {
          $lookup: {
              from: 'estimates',
              localField: '_id',
              foreignField: 'productId',
              as: 'estimateDetails'
          }
      },
      {
        $unwind: { path: "$companyDetails", preserveNullAndEmptyArrays: true }
      },
      {
          $unwind: { path: "$estimateDetails", preserveNullAndEmptyArrays: true }
      },
      {
        $project: {
          _id: { $toString: '$_id' },
          name: 1,
          modelNo: 1,
          category: 1,
          companyId: { $ifNull: [{ $toString: '$companyId' }, null] },
          companyName: { $ifNull: ['$companyDetails.name', 'N/A'] },
          firmId: { $toString: '$firmId' },
          serviceCharge: { $ifNull: ['$estimateDetails.serviceCharge', 0] },
          warranty: 12 // This is a placeholder, adjust as needed
        }
      }
    ]).toArray();

    const formattedProducts = products.map(product => ({
      id: product._id,
      model: product.modelNo,
      ...product,
    }));

    return NextResponse.json(formattedProducts);
  } catch (err) {
    console.error("Failed to fetch products:", err);
    return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
  }
}

/**
 * POST handler to create a new product for the logged-in firm admin's firm.
 */
export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyFirmAdmin(request);
    if (error) {
      return error;
    }

    // The verifyFirmAdmin function ensures firmId exists.
    const firmId = decodedToken.firmId;

    try {
      const { name, modelNo, category, companyId, serviceCharge, warranty } = await request.json();
  
      if (!name || !modelNo || !category || !companyId) {
        return NextResponse.json({ error: "Name, model, category, and company are required." }, { status: 400 });
      }
  
      const { db } = await connectToDatabase();
  
      // FIX: Cast companyId to string before creating ObjectId
      const company = await db.collection('companies').findOne({ _id: new ObjectId(companyId as string) });
      if (!company) {
        return NextResponse.json({ error: "The selected company does not exist." }, { status: 404 });
      }
  
      const newProduct = {
        name,
        modelNo,
        category,
        warranty,
        // FIX: Cast IDs to string before creating ObjectId
        companyId: new ObjectId(companyId as string),
        firmId: new ObjectId(firmId as string),
        createdAt: new Date(),
      };
  
      const productResult = await db.collection('products').insertOne(newProduct);
      const newProductId = productResult.insertedId;

      // Also create an estimate for this product
      const newEstimate = {
        productId: newProductId,
        serviceCharge: serviceCharge || 0,
        description: 'Standard service charge.', // Default description
      };
      await db.collection('estimates').insertOne(newEstimate);
  
      const createdProduct = {
        id: newProductId.toString(),
        ...newProduct,
        model: newProduct.modelNo,
        companyName: company.name,
        serviceCharge: newEstimate.serviceCharge,
        warrantyPeriod: 12
      };
  
      return NextResponse.json(createdProduct, { status: 201 });
  
    } catch (err) {
      console.error("Failed to create product:", err);
      if (typeof err === 'object' && err !== null && 'code' in err && (err as any).code === 11000) {
        return NextResponse.json({ error: "A product with this name or model already exists for your firm." }, { status: 409 });
      }
      return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
  }
