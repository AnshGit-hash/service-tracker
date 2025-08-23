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
    // You might want to restrict this POST endpoint to just 'distributor' or admins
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
        const { id } = params;
        if (!id || !ObjectId.isValid(id)) {
            return NextResponse.json({ error: "Invalid company ID provided." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const company = await db.collection("companies").findOne(
            { _id: new ObjectId(id) },
            { projection: { commonStatusDetails: 1 } }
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

/**
 * ✅ POST handler to update or add common status details for a company.
 */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
    const { error } = await verifyUser(request);
    if (error) {
        return error;
    }

    try {
        const { id } = params;
        if (!id || !ObjectId.isValid(id)) {
            return NextResponse.json({ error: "Invalid company ID provided." }, { status: 400 });
        }

        // 1. Get the data from the request body
        const { status, details } = await request.json();
        if (!status || !details) {
            return NextResponse.json({ error: "Status and details are required." }, { status: 400 });
        }
        
        const { db } = await connectToDatabase();

        // 2. Create the update query using dot notation for nested objects
        const updateQuery = {
            $set: {
                [`commonStatusDetails.${status}`]: details
            }
        };

        // 3. Update the document in the database
        const result = await db.collection("companies").updateOne(
            { _id: new ObjectId(id) },
            updateQuery
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Company not found." }, { status: 404 });
        }

        // 4. Return a success response
        return NextResponse.json({ message: "Common details updated successfully." }, { status: 200 });

    } catch (err) {
        console.error("Failed to update common details:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}