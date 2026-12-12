// app/api/master-admin/tally-collections/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToTallyDatabase, TallyNotConfiguredError, tallySetupNeededBody } from "@/lib/tally-mongodb"; // Import the new connector
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { db } = await connectToTallyDatabase();
        
        const collections = await db.listCollections().toArray();
        
        const collectionNames = collections
            .map(c => c.name)
            .filter(name => !name.startsWith('system.')); // Filter out system collections

        return NextResponse.json(collectionNames);

    } catch (err) {
        if (err instanceof TallyNotConfiguredError) return NextResponse.json(tallySetupNeededBody(err), { status: 503 });
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch Tally collections:", err);
        return NextResponse.json({ error: "Failed to fetch Tally collections.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);