import { type NextRequest, NextResponse } from "next/server";
import { getServiceRequestsByPhone } from "@/lib/services/public.service";

export async function GET(request: NextRequest) {
    const { searchParams } = new URL(request.url);
    const phone = searchParams.get('phone');

    if (!phone) {
        return NextResponse.json({ error: "Phone number is required." }, { status: 400 });
    }

    try {
        const requests = await getServiceRequestsByPhone(phone);
        return NextResponse.json(requests);
    } catch (error) {
        console.error("Failed to fetch service requests by phone:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
