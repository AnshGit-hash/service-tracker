import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { OnSiteRequest } from "@/lib/models/onSiteRequest.model";
import { notifyOnSiteCreation } from "@/lib/whatsapp-utils";

export const GET = withAuth(async (request, token) => {
    try {
        const { db } = await connectToDatabase();
        let query: any = {};

        if (token.role === 'firmAdmin' || token.role === 'employee') {
            query.firmId = new ObjectId(token.firmId as string);
        } else if (token.role === 'engineer') {
            query.firmId = new ObjectId(token.firmId as string);
            query.assignedEngineerId = new ObjectId(token.id as string);
        } else {
            return NextResponse.json({ error: "Unauthorized access" }, { status: 403 });
        }

        const requests = await db.collection<OnSiteRequest>('onSiteRequests')
            .find(query)
            .sort({ createdAt: -1 })
            .toArray();

        return NextResponse.json(requests);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee', 'engineer']);

export const POST = withAuth(async (request, token) => {
    try {
        const body = await request.json();
        const { db } = await connectToDatabase();

        const year = new Date().getFullYear();
        const count = await db.collection('onSiteRequests').countDocuments({ firmId: new ObjectId(token.firmId as string) });
        const ticketId = `OS-${year}-${String(count + 1).padStart(4, '0')}`;

        const newRequest: Omit<OnSiteRequest, '_id'> = {
            firmId: new ObjectId(token.firmId as string),
            ticketId,
            customerDetails: {
                name: body.customerDetails.name,
                phone: body.customerDetails.phone,
                address: body.customerDetails.address,
            },
            productDetails: {
                name: body.productDetails.name,
                model: body.productDetails.model || "",
                problemDescription: body.productDetails.problemDescription,
            },
            assignedEngineerId: null,
            status: 'open',
            closureDetails: {},
            logs: [{
                status: 'open',
                updatedAt: new Date(),
                updatedByUserId: new ObjectId(token.id as string),
                notes: "Request created."
            }],
            createdAt: new Date(),
            updatedAt: new Date(),
            createdByUserId: new ObjectId(token.id as string),
        };

        const result = await db.collection('onSiteRequests').insertOne(newRequest);

        await notifyOnSiteCreation(
            newRequest.customerDetails.phone,
            newRequest.customerDetails.name,
            newRequest.ticketId
        );

        return NextResponse.json({ success: true, id: result.insertedId, ticketId });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee']);