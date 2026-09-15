// app/api/firm-admin/replacement-stock/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { addReplacementStockItems, getAllReplacementStockForFirm, getAvailableReplacementStock } from "@/lib/services/replacementStock.service";
import { DecodedToken } from "@/lib/models/user.model";

// GET handler to fetch replacement stock items
const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { searchParams } = new URL(request.url);
        const productId = searchParams.get('productId');
        const status = searchParams.get('status');

        let stockItems;
        if (status === 'available') {
            stockItems = await getAvailableReplacementStock(token.firmId, productId || undefined);
        } else {
             // Default to fetching all items for the main stock view
             stockItems = await getAllReplacementStockForFirm(token.firmId);
        }


        return NextResponse.json(stockItems);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch replacement stock:", err);
        return NextResponse.json({ error: "Failed to fetch replacement stock.", details: errorMessage }, { status: 500 });
    }
};

// POST handler to add new replacement stock items
const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { productId, serialNumbers } = await request.json();

        if (!productId || !serialNumbers || !Array.isArray(serialNumbers)) {
            return NextResponse.json({ error: "Product ID and an array of serial numbers are required." }, { status: 400 });
        }

        const count = await addReplacementStockItems(token.firmId, token.id, productId, serialNumbers);

        return NextResponse.json({ message: `${count} replacement stock item(s) added successfully.` }, { status: 201 });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to add replacement stock:", err);
         if (errorMessage.startsWith("Serial number(s) already exist")) {
             return NextResponse.json({ error: errorMessage }, { status: 409 }); // Conflict
         }
         if (errorMessage.startsWith("Product not found") || errorMessage.startsWith("Valid serial numbers must be provided") || errorMessage.startsWith("At least one serial number is required")) {
             return NextResponse.json({ error: errorMessage }, { status: 400 }); // Bad Request
         }
        return NextResponse.json({ error: "Failed to add replacement stock.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], ['stock', 'service-requests']);
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'stock');