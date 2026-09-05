import { type NextRequest, NextResponse } from "next/server";
import { getServiceRequestByRma } from "@/lib/services/public.service";

export async function GET(request: NextRequest, { params }: { params: Promise<{ rma: string }> }) {
    try {
        const { rma } = await params;
        if (!rma) {
            return NextResponse.json({ error: "RMA Code is required." }, { status: 400 });
        }
        
        const serviceRequest = await getServiceRequestByRma(rma);
        
        if (!serviceRequest) {
            return NextResponse.json({ error: "Service request not found." }, { status: 404 });
        }
        
        return NextResponse.json(serviceRequest);
    } catch (error) {
        console.error("Failed to fetch service request by RMA:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

