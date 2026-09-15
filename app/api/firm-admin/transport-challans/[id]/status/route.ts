import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateTransportChallanStatus } from "@/lib/services/transportChallan.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string }> }) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm info missing" }, { status: 403 });
        const { id } = await context.params;
        const body = await request.json();

        if (!body.status || !['sent', 'closed'].includes(body.status)) {
            return NextResponse.json({ error: "Invalid status" }, { status: 400 });
        }

        if (body.status === "sent") {
            const logistics = body.logistics || {};
            const mode = logistics.mode === "hand_carry" ? "hand_carry" : "courier";
            if (mode === "hand_carry" && !String(logistics.personName || "").trim()) {
                return NextResponse.json(
                    { error: "Person name is required when items are not sent by courier." },
                    { status: 400 }
                );
            }
        }

        await updateTransportChallanStatus(
            id,
            token.firmId,
            body.status,
            token.id,
            body.status === "sent" ? body.logistics : undefined
        );

        return NextResponse.json({ message: "Status updated successfully." });
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'transport-challans');
