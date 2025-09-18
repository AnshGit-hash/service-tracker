import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { acceptProductForService } from "@/lib/services/serviceCenter.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string, serialNumber: string } }) => {
    try {
        if (!token.id) {
            return NextResponse.json({ error: "User information is missing." }, { status: 403 });
        }
        const { id, serialNumber } = params;

        await acceptProductForService(id, serialNumber, token.id);

        return NextResponse.json({ message: "Product accepted successfully." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['service-center']);