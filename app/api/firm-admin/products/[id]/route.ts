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
  if (!decodedToken || decodedToken.role !== 'firmAdmin') {
    return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator." }, { status: 403 }) };
  }
  if (!decodedToken.firmId) {
    return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 }) };
  }
  return { decodedToken, error: null };
}

/**
 * PUT handler to update a product's details.
 */
export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  const { decodedToken, error } = await verifyFirmAdmin(request);
  if (error) {
    return error;
  }

  const { id } = params;
  const firmId = decodedToken.firmId;

  try {
    const { name, modelNo, category, serviceCharge, warranty } = await request.json();

    if (!name || !modelNo || !category) {
      return NextResponse.json({ error: "Product name, model, and category are required." }, { status: 400 });
    }

    const { db } = await connectToDatabase();

    // Update the product document
    const productResult = await db.collection("products").updateOne(
      { _id: new ObjectId(id), firmId: new ObjectId(firmId as string) },
      {
        $set: { name, modelNo, category, warranty: warranty || 12 },
      }
    );

    if (productResult.matchedCount === 0) {
      return NextResponse.json({ error: "Product not found or access denied." }, { status: 404 });
    }

    // Update the associated estimate document
    await db.collection("estimates").updateOne(
      { productId: new ObjectId(id) },
      {
        $set: { serviceCharge: serviceCharge || 0 },
      },
      { upsert: true } // Create an estimate if one doesn't exist
    );

    return NextResponse.json({ message: "Product updated successfully." }, { status: 200 });
  } catch (error) {
    console.error("Failed to update product:", error);
    return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
  }
}
