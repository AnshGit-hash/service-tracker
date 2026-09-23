// app/api/firm-admin/reports/daily/route.ts

import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { DecodedToken } from "@/lib/models/user.model";
import { ObjectId } from "mongodb";
import { ServiceRequest, ServicedProduct } from "@/lib/models/serviceRequest.model";

// Define the shape of the report data as expected by the Flutter app
interface NewRequestSummary {
    rmaCode: string;
    customerName: string;
    productsSummary: string;
}

interface TodayStatusUpdate {
    rmaCode: string;
    serialNumber: string;
    productName: string;
    newStatus: string;
    updatedBy: string;
}

/**
 * Finds the product name for a given serial number within a request's products.
 */
function findProductNameForSerial(products: ServicedProduct[], serialNumber: string): string {
    for (const product of products) {
        const found = product.items.some(item => item.serialNumber === serialNumber);
        if (found) {
            return product.productName;
        }
    }
    return "Unknown Product";
}

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }

        const { db } = await connectToDatabase();
        const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');
        const firmObjectId = new ObjectId(token.firmId);

        // --- 1. Define "Today" ---
        // Get the start of today in the server's local timezone
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);

        // Get the end of today in the server's local timezone
        const endOfDay = new Date();
        endOfDay.setHours(23, 59, 59, 999);

        // --- 2. Fetch New Requests Created Today ---
        const newRequestsPipeline = [
            {
                $match: {
                    firmId: firmObjectId,
                    createdAt: { $gte: startOfDay, $lte: endOfDay }
                }
            },
            { $sort: { createdAt: -1 } },
            {
                $lookup: {
                    from: 'contacts',
                    localField: 'contactId',
                    foreignField: '_id',
                    as: 'contactInfo'
                }
            },
            { $unwind: { path: "$contactInfo", preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    rmaCode: 1,
                    customerName: { $ifNull: ["$contactInfo.name", "Unknown"] },
                    firstProduct: { $arrayElemAt: ["$servicedProducts", 0] },
                    productCount: { $size: "$servicedProducts" }
                }
            }
        ];

        const newRequestsDocs = await serviceRequestCollection.aggregate(newRequestsPipeline).toArray();
        
        const newRequests: NewRequestSummary[] = newRequestsDocs.map(doc => {
            let productsSummary = doc.firstProduct ? doc.firstProduct.productName : "No Products";
            if (doc.productCount > 1) {
                productsSummary += ` (+${doc.productCount - 1} more)`;
            }
            return {
                rmaCode: doc.rmaCode,
                customerName: doc.customerName,
                productsSummary: productsSummary
            };
        });

        // --- 3. Fetch Status Updates from Today ---
        const updatesPipeline = [
            {
                $match: {
                    firmId: firmObjectId,
                    "statusUpdates.updatedAt": { $gte: startOfDay, $lte: endOfDay }
                }
            },
            { $unwind: "$statusUpdates" },
            {
                $match: {
                    "statusUpdates.updatedAt": { $gte: startOfDay, $lte: endOfDay },
                    "statusUpdates.details.item": { $exists: true } // Only include item-specific updates
                }
            },
            { $sort: { "statusUpdates.updatedAt": -1 } },
            {
                $lookup: {
                    from: 'users',
                    localField: 'statusUpdates.updatedByUserId',
                    foreignField: '_id',
                    as: 'updaterInfo'
                }
            },
            { $unwind: { path: "$updaterInfo", preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    rmaCode: 1,
                    serialNumber: "$statusUpdates.details.item",
                    newStatus: "$statusUpdates.status",
                    updatedBy: { $ifNull: ["$updaterInfo.name", "Unknown"] },
                    servicedProducts: 1 // Pass products array for post-processing
                }
            }
        ];

        const updatesDocs = await serviceRequestCollection.aggregate(updatesPipeline).toArray();

        const todaysUpdates: TodayStatusUpdate[] = updatesDocs.map(doc => {
            const productName = findProductNameForSerial(doc.servicedProducts, doc.serialNumber);
            return {
                rmaCode: doc.rmaCode,
                serialNumber: doc.serialNumber,
                productName: productName,
                newStatus: doc.newStatus,
                updatedBy: doc.updatedBy
            };
        });

        // --- 4. Return Combined Report ---
        return NextResponse.json({ newRequests, todaysUpdates });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch daily report:", err);
        return NextResponse.json({ error: "Failed to fetch daily report.", details: errorMessage }, { status: 500 });
    }
};

// No employee-facing UI surfaces this report (only firm-admin-dashboard.tsx does),
// and it exposes firm-wide revenue — restrict to firmAdmin rather than adding a new
// employee module-permission key for a feature employees were never meant to see.
export const GET = withAuth(getHandler, ['firmAdmin']);