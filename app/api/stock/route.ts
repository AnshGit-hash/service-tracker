// Create a new file: app/api/stock/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { DecodedToken } from "@/lib/models/user.model";
import { ServiceStatus } from "@/lib/models/serviceRequest.model";

// Define the statuses for each stock category
const IN_STOCK_STATUSES: ServiceStatus[] = ['in_for_service', 'in_house_repair', 'back_from_service'];
const SENT_FOR_SERVICE_STATUSES: ServiceStatus[] = ['gone_for_service'];

interface StockItem {
    _id: string; // Service Request ID
    rmaCode: string;
    productId: string;
    productName: string;
    model: string;
    serialNumber: string;
    status: ServiceStatus;
    requesterName: string;
    lastStatusUpdateDate: Date | null;
}

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }

        const { db } = await connectToDatabase();
        const serviceRequestCollection = db.collection('serviceRequests');

        const pipeline = [
            // Match requests for the current firm
            { $match: { firmId: new ObjectId(token.firmId) } },
            // Unwind the servicedProducts array
            { $unwind: "$servicedProducts" },
            // Unwind the items array within servicedProducts
            { $unwind: "$servicedProducts.items" },
            // Filter items based on relevant statuses
            {
                $match: {
                    "servicedProducts.items.status": { $in: [...IN_STOCK_STATUSES, ...SENT_FOR_SERVICE_STATUSES] }
                }
            },
            // Lookup contact details
            {
                $lookup: {
                    from: "contacts",
                    localField: "contactId",
                    foreignField: "_id",
                    as: "requesterInfo"
                }
            },
            // Unwind requesterInfo (preserve if contact is somehow missing)
            { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
            // Find the latest status update for the specific item
             {
                 $addFields: {
                    lastItemStatusUpdate: {
                        $arrayElemAt: [
                            {
                                $filter: {
                                    input: "$statusUpdates",
                                    as: "update",
                                    cond: {
                                        $and: [
                                            { $eq: ["$$update.details.item", "$servicedProducts.items.serialNumber"] },
                                            { $eq: ["$$update.status", "$servicedProducts.items.status"] } // Match the item's current status
                                        ]
                                    }
                                }
                            },
                            -1 // Get the last matching update
                        ]
                    }
                 }
             },
            // Project the desired fields for the stock item
            {
                $project: {
                    _id: { $toString: "$_id" }, // Service Request ID
                    rmaCode: 1,
                    productId: { $toString: "$servicedProducts.productId" },
                    productName: "$servicedProducts.productName",
                    model: "$servicedProducts.modelNo",
                    serialNumber: "$servicedProducts.items.serialNumber",
                    status: "$servicedProducts.items.status",
                    requesterName: { $ifNull: ["$requesterInfo.name", "N/A"] },
                    lastStatusUpdateDate: { $ifNull: ["$lastItemStatusUpdate.updatedAt", "$updatedAt"] } // Fallback to request update time
                }
            }
        ];

        const stockItems = await serviceRequestCollection.aggregate(pipeline).toArray() as StockItem[];

        // Separate items into categories
        const inStockItems = stockItems.filter(item => IN_STOCK_STATUSES.includes(item.status));
        const sentForServiceItems = stockItems.filter(item => SENT_FOR_SERVICE_STATUSES.includes(item.status));

        return NextResponse.json({ inStockItems, sentForServiceItems });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch stock data:", err);
        return NextResponse.json({ error: "Failed to fetch stock data.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'stock');