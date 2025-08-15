import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";

/**
 * Public GET handler to fetch service requests by phone number.
 * No authentication is required for this endpoint.
 */
export async function GET(request: NextRequest) {
    const { searchParams } = new URL(request.url);
    const phone = searchParams.get('phone');

    if (!phone) {
        return NextResponse.json({ error: "Phone number is required." }, { status: 400 });
    }

    try {
        const { db } = await connectToDatabase();

        // Step 1: Find the contact(s) with the given phone number.
        // A phone number could exist across multiple firms, so we find all matches.
        const contacts = await db.collection('contacts').find({ phone: phone }).toArray();

        if (!contacts || contacts.length === 0) {
            return NextResponse.json([], { status: 200 }); // No contact found, so no requests.
        }

        // Step 2: Extract the IDs of all found contacts.
        const contactIds = contacts.map(c => c._id);

        // Step 3: Find all service requests that belong to any of those contacts.
        // Use an aggregation pipeline to join the necessary data back together.
        const requests = await db.collection('serviceRequests').aggregate([
            {
                $match: {
                    contactId: { $in: contactIds }
                }
            },
            { $sort: { createdAt: -1 } },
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
            return NextResponse.json([], { status: 200 });
        }
        
        return NextResponse.json(requests);

    } catch (error) {
        console.error("Failed to fetch service requests by phone:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
