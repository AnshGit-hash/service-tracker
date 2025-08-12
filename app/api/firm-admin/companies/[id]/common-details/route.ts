import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// Middleware to verify the user is an employee or admin of the firm
async function verifyUser(request: NextRequest) {
  const tokenCookie = request.cookies.get("token");
  if (!tokenCookie) {
    return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
  }
  const token = tokenCookie.value;
  const decodedToken = await verifyJwtToken(token);
  if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee' && decodedToken.role !== 'dealer')) {
    return { decodedToken: null, error: NextResponse.json({ error: "Access denied." }, { status: 403 }) };
  }
  return { decodedToken, error: null };
}

/**
 * GET handler to fetch the common status details for a specific company.
 */
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await verifyUser(request);
  if (error) {
    return error;
  }

  try {
    // FIX: Destructure 'id' from 'params' inside the try block
    // to ensure it's accessed within the async context as Next.js expects.
    const { id } = params; 

    if (!id || !ObjectId.isValid(id)) {
        return NextResponse.json({ error: "Invalid company ID provided." }, { status: 400 });
    }

    const { db } = await connectToDatabase();

    const company = await db.collection("companies").findOne(
      { _id: new ObjectId(id) },
      { projection: { commonStatusDetails: 1 } } // Only fetch the details field
    );

    if (!company) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }

    return NextResponse.json(company.commonStatusDetails || {});
  } catch (err) {
    console.error("Failed to fetch common details:", err);
    return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
  }
}
