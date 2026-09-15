import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import {
    deleteDirectStockBill,
    getDirectStockBillById,
    updateDirectStockBill,
} from "@/lib/services/directStockBill.service";

const getHandler = async (
    _request: NextRequest,
    token: DecodedToken,
    context: { params: Promise<{ id: string }> }
) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }

        const { id } = await context.params;
        const bill = await getDirectStockBillById(id, token.firmId);
        if (!bill) {
            return NextResponse.json({ error: "Bill not found." }, { status: 404 });
        }

        return NextResponse.json(bill);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const putHandler = async (
    request: NextRequest,
    token: DecodedToken,
    context: { params: Promise<{ id: string }> }
) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }

        const { id } = await context.params;
        const body = await request.json();
        const bill = await updateDirectStockBill(id, token.firmId, body);

        return NextResponse.json({
            message: "Bill updated and invoice regenerated successfully.",
            bill,
        });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to update direct stock bill:", err);

        const validationErrors = [
            "Invalid bill id",
            "Customer name",
            "Please enter",
            "Unit price",
            "Discount",
            "Tax percent",
            "Round off",
            "Bill date",
            "Bill not found",
        ];

        if (validationErrors.some((message) => errorMessage.startsWith(message))) {
            return NextResponse.json({ error: errorMessage }, { status: 400 });
        }

        return NextResponse.json({ error: "Failed to update direct stock bill.", details: errorMessage }, { status: 500 });
    }
};

const deleteHandler = async (
    _request: NextRequest,
    token: DecodedToken,
    context: { params: Promise<{ id: string }> }
) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }

        const { id } = await context.params;
        await deleteDirectStockBill(id, token.firmId);

        return NextResponse.json({ message: "Bill deleted and stock item restored to available." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to delete direct stock bill:", err);

        if (errorMessage.includes("not found") || errorMessage.includes("Invalid bill id")) {
            return NextResponse.json({ error: errorMessage }, { status: 404 });
        }

        return NextResponse.json({ error: "Failed to delete direct stock bill.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["firmAdmin", "employee"], "stock");
export const PUT = withAuth(putHandler, ["firmAdmin", "employee"], "stock");
export const DELETE = withAuth(deleteHandler, ["firmAdmin", "employee"], "stock");
