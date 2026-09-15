import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createServiceRequest,getServiceRequestsByFirm } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";


const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        
        const serviceRequests = await getServiceRequestsByFirm(token.firmId);
        return NextResponse.json(serviceRequests);

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "Failed to fetch service requests.", details: errorMessage }, { status: 500 });
    }
};
// The GET handler will be added here once its service function is created.
// For now, we focus on the POST (create) functionality.

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const body = await request.json();
        
        const newRequest = await createServiceRequest(body, token.firmId, token.id);
        
        return NextResponse.json({ 
            id: newRequest._id.toString(), 
            rmaCode: newRequest.rmaCode 
        }, { status: 201 });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "Failed to create service request.", details: errorMessage }, { status: 500 });
    }
};
export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'service-requests');
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');
