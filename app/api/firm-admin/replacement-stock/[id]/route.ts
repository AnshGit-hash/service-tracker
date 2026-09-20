// app/api/firm-admin/replacement-stock/[id]/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { deleteReplacementStockItem } from "@/lib/services/replacementStock.service";
import { DecodedToken } from "@/lib/models/user.model";

// DELETE handler to remove a replacement stock item
const deleteHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { id } = params; // This is the stockItemId

        if (!id) {
            return NextResponse.json({ error: "Replacement stock item ID is required." }, { status: 400 });
        }

        await deleteReplacementStockItem(id, token.firmId);

        return NextResponse.json({ message: "Replacement stock item deleted successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to delete replacement stock item:", err);
        if (errorMessage.includes("not found") || errorMessage.includes("access denied")) {
            return NextResponse.json({ error: errorMessage }, { status: 404 });
        }
         if (errorMessage.includes("Cannot delete a stock item that has already been used")) {
             return NextResponse.json({ error: errorMessage }, { status: 400 });
         }
        return NextResponse.json({ error: "Failed to delete replacement stock item.", details: errorMessage }, { status: 500 });
    }
};

export const DELETE = withAuth(deleteHandler, ['firmAdmin', 'employee'], 'stock');