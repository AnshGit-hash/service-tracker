import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

async function verifyFirmAdmin(request: NextRequest) {
  const tokenCookie = request.cookies.get("token");
  if (!tokenCookie) {
    return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
  }

  const token = tokenCookie.value;
  const decodedToken = await verifyJwtToken(token);

  if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee' && decodedToken.role !== 'dealer' && decodedToken.role !== 'employee')) {
    return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) };
  }

  if (!decodedToken.firmId) {
    return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 }) };
  }

  return { decodedToken, error: null };
}

export async function GET(request: NextRequest) {
  const { decodedToken, error } = await verifyFirmAdmin(request);
  if (error) {
    return error;
  }

  const firmId = decodedToken.firmId;

  try {
    const { db } = await connectToDatabase();

    const products = await db.collection('products').aggregate([
      {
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
        $unwind: { path: "$companyDetails", preserveNullAndEmptyArrays: true }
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
          warranty: 1,
          // --- CHANGE: Include serviceCharge in the projection ---
          serviceCharge: { $ifNull: ['$serviceCharge', 0] },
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

export async function POST(request: NextRequest) {
  const { decodedToken, error } = await verifyFirmAdmin(request);
  if (error) {
    return error;
  }

  const firmId = decodedToken.firmId;

  try {
    // --- CHANGE: Destructure serviceCharge from the request body ---
    const { name, modelNo, category, companyId, warranty, serviceCharge } = await request.json();

    if (!name || !modelNo || !category || !companyId) {
      return NextResponse.json({ error: "Name, model, category, and company are required." }, { status: 400 });
    }

    const { db } = await connectToDatabase();

    const company = await db.collection('companies').findOne({ _id: new ObjectId(companyId as string) });
    if (!company) {
      return NextResponse.json({ error: "The selected company does not exist." }, { status: 404 });
    }

    const newProduct = {
      name,
      modelNo,
      category,
      warranty,
      // --- CHANGE: Add serviceCharge to the new product document ---
      serviceCharge: Number(serviceCharge) || 0,
      companyId: new ObjectId(companyId as string),
      firmId: new ObjectId(firmId as string),
      createdAt: new Date(),
    };

    const productResult = await db.collection('products').insertOne(newProduct);
    const newProductId = productResult.insertedId;

    const createdProduct = {
      id: newProductId.toString(),
      ...newProduct,
      model: newProduct.modelNo,
      companyName: company.name,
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