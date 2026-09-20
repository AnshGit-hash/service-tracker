import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { receiveTransportChallanItems } from "@/lib/services/transportChallan.service";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm info missing" }, { status: 403 });

        const body = await request.json();
        const { items, logistics } = body;

        if (!items || !Array.isArray(items) || items.length === 0) {
            return NextResponse.json({ error: "No items provided for receiving." }, { status: 400 });
        }

        const mode = logistics?.mode === "hand_carry" ? "hand_carry" : "courier";
        if (mode === "hand_carry" && !String(logistics?.personName || "").trim()) {
            return NextResponse.json(
                { error: "Person name is required when items are not returned by courier." },
                { status: 400 }
            );
        }

        await receiveTransportChallanItems(
            token.firmId,
            token.id,
            items,
            logistics || { mode: "courier", totalCourierCharge: 0 }
        );

        return NextResponse.json({ message: "Items received successfully." });
    } catch (err: any) {
        console.error("Error receiving challan items:", err);
        return NextResponse.json({ error: err.message || "Internal Server Error" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'transport-challans');
