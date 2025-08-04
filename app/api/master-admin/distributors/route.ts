import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Middleware to verify the JWT and check for 'masterAdmin' role.
 */
async function verifyMasterAdmin(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return NextResponse.json({ error: "Authorization token not provided." }, { status: 401 });
    }

    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);

    if (!decodedToken || decodedToken.role !== 'masterAdmin') {
        return NextResponse.json({ error: "Access denied. You must be a master administrator." }, { status: 403 });
    }

    return null;
}


/**
 * GET handler to fetch all distributors.
 */
export async function GET(request: NextRequest) {
    const authError = await verifyMasterAdmin(request);
    if (authError) {
        return authError;
    }

    try {
        const { db } = await connectToDatabase();

        const distributors = await db.collection('users').aggregate([
            { $match: { role: 'distributor' } }, // Changed from firmAdmin to distributor
            {
                $lookup: {
                    from: 'firms',
                    localField: 'firmId',
                    foreignField: '_id',
                    as: 'firmDetails'
                }
            },
            {
                $unwind: {
                    path: "$firmDetails",
                    preserveNullAndEmptyArrays: true
                }
            },
            {
                $project: {
                    _id: { $toString: '$_id' },
                    name: 1,
                    email: 1,
                    phone: 1,
                    role: 1,
                    status: 1,
                    firmId: { $ifNull: [{ $toString: '$firmId' }, null] },
                    firmName: { $ifNull: ['$firmDetails.name', 'N/A'] },
                    createdAt: { $ifNull: ["$createdAt", new Date()] },
                }
            }]
        ).toArray();

        const formattedDistributors = distributors.map(distributor => ({
            id: distributor._id,
            ...distributor,
        }));

        return NextResponse.json(formattedDistributors);
    } catch (error) {
        console.error("Failed to fetch distributors:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

// The POST function has been removed as requested.
