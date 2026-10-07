import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getWhatsAppProvider, setWhatsAppProvider } from "@/lib/services/settings.service";

const getHandler = async () => {
    try {
        const provider = await getWhatsAppProvider();
        return NextResponse.json({ provider });
    } catch (err) {
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

const putHandler = async (request: NextRequest) => {
    try {
        const { provider } = await request.json();
        if (provider !== "meta" && provider !== "chatmitra") {
            return NextResponse.json({ error: "provider must be 'meta' or 'chatmitra'." }, { status: 400 });
        }
        await setWhatsAppProvider(provider);
        return NextResponse.json({ provider });
    } catch (err) {
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
export const PUT = withAuth(putHandler, ['masterAdmin']);
