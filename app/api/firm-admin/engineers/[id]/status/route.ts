import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        const { db } = await connectToDatabase();

        if (!body.status || !['active', 'inactive'].includes(body.status)) {
            return NextResponse.json({ error: "Invalid status provided." }, { status: 400 });
        }

        const result = await db.collection('users').updateOne(
            { 
                _id: new ObjectId(params.id), 
                firmId: new ObjectId(token.firmId as string),
                role: 'engineer'
            },
            {
                $set: {
                    status: body.status,
                    updatedAt: new Date()
                }
            }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Engineer not found." }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: `Engineer marked as ${body.status}.` });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin']);