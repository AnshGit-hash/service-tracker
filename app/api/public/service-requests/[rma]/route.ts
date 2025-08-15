import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";

/**
 * Public GET handler to fetch a single service request by its RMA code.
 * No authentication is required.
 */
export async function GET(request: NextRequest, context: { params: { rma: string } }) {
    const { rma } = context.params;

    if (!rma) {
        return NextResponse.json({ error: "RMA Code is required." }, { status: 400 });
    }

    try {
        const { db } = await connectToDatabase();

        // Use an aggregation pipeline to find the request and join the necessary contact and firm info.
        const requests = await db.collection('serviceRequests').aggregate([
            {
                $match: {
                    rmaCode: rma.toUpperCase() // Search is case-insensitive
                }
            },
            { $limit: 1 }, // Ensure we only get one result
            {
                $lookup: {
                    from: 'contacts',
                    localField: 'contactId',
                    foreignField: '_id',
                    as: 'requesterInfo'
                }
            },
            { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'firms', localField: 'firmId', foreignField: '_id', as: 'firmInfo' } },
            { $unwind: { path: "$firmInfo", preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    id: { $toString: '$_id' },
                    _id: 0,
                    rmaCode: 1,
                    status: 1,
                    createdAt: 1,
                    updatedAt: 1,
                    servicedProducts: {
                        $map: {
                            input: "$servicedProducts",
                            as: "p",
                            in: {
                                productName: "$$p.productName",
                                model: "$$p.model",
                                items: "$$p.items"
                            }
                        }
                    },
                    requesterInfo: {
                        name: "$requesterInfo.name",
                        phone: "$requesterInfo.phone",
                    },
                    firmInfo: {
                        name: "$firmInfo.name",
                        address: "$firmInfo.address",
                        phone: "$firmInfo.phone"
                    }
                }
            }
        ]).toArray();

        if (!requests || requests.length === 0) {
            return NextResponse.json({ error: "Service request not found." }, { status: 404 });
        }
        
        return NextResponse.json(requests[0]);

    } catch (error) {
        console.error("Failed to fetch service request by RMA:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
