import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { createDirectStockBill, getDirectStockBillsForFirm } from "@/lib/services/directStockBill.service";

const getHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }

        const bills = await getDirectStockBillsForFirm(token.firmId);
        return NextResponse.json(bills);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch direct stock bills:", err);
        return NextResponse.json({ error: "Failed to fetch direct stock bills.", details: errorMessage }, { status: 500 });
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }

        const body = await request.json();
        const bill = await createDirectStockBill(token.firmId, token.id, token.name || "Unknown User", body);

        return NextResponse.json({
            message: "Service stock billed successfully.",
            billNumber: bill.billNumber,
            invoiceUrl: bill.invoiceUrl
        }, { status: 201 });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to create direct stock bill:", err);

        const validationErrors = [
            "Invalid stock item",
            "Customer name",
            "Please enter",
            "Unit price",
            "Discount",
            "Tax percent",
            "Round off",
            "Selected stock item",
            "Bill date",
            "Stock item was already used"
        ];

        if (validationErrors.some((message) => errorMessage.startsWith(message))) {
            return NextResponse.json({ error: errorMessage }, { status: 400 });
        }

        return NextResponse.json({ error: "Failed to create direct stock bill.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["firmAdmin", "employee"], "stock");
export const POST = withAuth(postHandler, ["firmAdmin", "employee"], "stock");
