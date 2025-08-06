import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { type NextRequest, NextResponse } from "next/server";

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

export async function GET(request: NextRequest) {
    const authError = await verifyMasterAdmin(request);
    if (authError) {
        return authError;
    }

    try {
        const { db } = await connectToDatabase();

        const firms = await db.collection('firms').aggregate([
            {
                $lookup: {
                    from: 'users',
                    localField: '_id',
                    foreignField: 'firmId',
                    as: 'users'
                }
            },
            // **NEW**: Added a lookup to get the specific admin's details
            {
                $lookup: {
                    from: 'users',
                    localField: 'adminId',
                    foreignField: '_id',
                    as: 'adminInfo'
                }
            },
            {
                $unwind: {
                    path: "$adminInfo",
                    preserveNullAndEmptyArrays: true // Keep firms even if admin is not found
                }
            },
            {
                $addFields: {
                    employeeCount: {
                        $size: {
                            $filter: { input: '$users', as: 'user', cond: { $eq: ['$$user.role', 'employee'] } }
                        }
                    }
                }
            },
            {
                $project: {
                    _id: { $toString: '$_id' },
                    name: 1,
                    address: 1,
                    phone: 1,
                    email: 1,
                    website: 1,
                    type: 1,
                    adminId: { $ifNull: [{ $toString: '$adminId' }, null] },
                    adminName: { $ifNull: ['$adminInfo.name', 'N/A'] }, // **NEW**: Project the admin's name
                    employeeCount: 1,
                    registrationDate: { $ifNull: ["$createdAt", new Date()] },
                    status: { $literal: "active" }
                }
            }
        ]).toArray();

        const formattedFirms = firms.map(firm => ({
            id: firm._id,
            ...firm,
        }));

        return NextResponse.json(formattedFirms);
    } catch (error) {
        console.error("Failed to fetch firms:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
