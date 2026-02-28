import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { notifyEngineerAssigned } from "@/lib/whatsapp-utils";
import { OnSiteRequest } from "@/lib/models/onSiteRequest.model";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        const { db } = await connectToDatabase();

        if (!body.engineerId) {
            return NextResponse.json({ error: "Engineer ID is required." }, { status: 400 });
        }

        const engineer = await db.collection('users').findOne({ 
            _id: new ObjectId(body.engineerId),
            role: 'engineer',
            firmId: new ObjectId(token.firmId as string)
        });

        if (!engineer) {
            return NextResponse.json({ error: "Invalid engineer selected." }, { status: 404 });
        }

        const onSiteRequest = await db.collection<OnSiteRequest>('onSiteRequests').findOne({ 
            _id: new ObjectId(params.id),
            firmId: new ObjectId(token.firmId as string)
        });

        if (!onSiteRequest) {
            return NextResponse.json({ error: "Request not found." }, { status: 404 });
        }

        await db.collection<OnSiteRequest>('onSiteRequests').updateOne(
            { _id: new ObjectId(params.id) },
            {
                $set: {
                    assignedEngineerId: new ObjectId(body.engineerId),
                    status: 'assigned',
                    updatedAt: new Date()
                },
                $push: {
                    logs: {
                        status: 'assigned',
                        updatedAt: new Date(),
                        updatedByUserId: new ObjectId(token.id as string),
                        notes: `Assigned to engineer ${engineer.name}.`
                    }
                }
            }
        );

        await notifyEngineerAssigned(
            onSiteRequest.customerDetails.phone,
            onSiteRequest.customerDetails.name,
            engineer.name,
            engineer.phone,
            onSiteRequest.ticketId
        );

        return NextResponse.json({ success: true, message: "Engineer assigned successfully." });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee']);