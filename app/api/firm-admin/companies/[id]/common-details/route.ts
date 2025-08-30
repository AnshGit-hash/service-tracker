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

        const { status, details: newDetails } = await request.json();
        if (!status || !newDetails) {
            return NextResponse.json({ error: "Status and details are required." }, { status: 400 });
        }
        
        const { db } = await connectToDatabase();

        const company = await db.collection("companies").findOne(
            { _id: new ObjectId(id) },
            { projection: { commonStatusDetails: 1 } }
        );

        if (!company) {
            return NextResponse.json({ error: "Company not found." }, { status: 404 });
        }

        // Start with a copy of the existing details object, or an empty one.
        const commonDetails = company.commonStatusDetails || {};
        
        // Ensure the object for the current status exists.
        if (!commonDetails[status]) {
            commonDetails[status] = {};
        }

        // Iterate over the new details received from the client.
        for (const key in newDetails) {
            if (Object.prototype.hasOwnProperty.call(newDetails, key)) {
                const newValue = newDetails[key];
                const existingValue = commonDetails[status][key];

                let combinedValues: any[];

                // Start with the existing values, ensuring it's an array
                if (existingValue === undefined) {
                    combinedValues = [];
                } else if (Array.isArray(existingValue)) {
                    combinedValues = [...existingValue];
                } else {
                    combinedValues = [existingValue];
                }

                // Add the new value to our collection
                combinedValues.push(newValue);

                // Use a Set to create a new array with only unique values.
                // This correctly handles all cases and prevents duplicates.
                const finalUniqueArray = [...new Set(combinedValues)];

                // Assign the unique array back to our details object.
                commonDetails[status][key] = finalUniqueArray;
            }
        }

        // Overwrite the entire commonStatusDetails object in the database with the modified version.
        await db.collection("companies").updateOne(
            { _id: new ObjectId(id) },
            { $set: { commonStatusDetails: commonDetails } }
        );

        return NextResponse.json({ message: "Common details updated successfully." }, { status: 200 });

    } catch (err) {
        console.error("Failed to update common details:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
