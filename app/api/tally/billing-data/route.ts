// app/api/tally/billing-data/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { allowedTallyCollections, connectToTallyDatabase, listTallyCollectionNames, TallyNotConfiguredError, tallySetupNeededBody } from "@/lib/tally-mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { DecodedToken } from "@/lib/models/user.model";
import { Firm } from "@/lib/models/firm.model";
import { ObjectId, type Document } from "mongodb";

// Helper function to escape regex special characters
function escapeRegExp(string: string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const NO_ACCESS = "This firm does not have access to any Tally billing data.";

/**
 * The bills of one collection that match the search: by a serial number (a line typed under an item), the party, the voucher
 * number or the reference. A bill cancelled in Tally, or deleted there since it was synced, is left out (the Tally Connector
 * sets both; bills from the old importer have neither field).
 */
function matchStages(collection: string, searchQuery: { $regex: string; $options: string }) {
    return [
        {
            $match: {
                cancelled: { $ne: true },
                deleted_in_tally: { $ne: true },
                $or: [
                    { "items.serial_numbers": searchQuery },
                    { party_name: searchQuery },
                    { voucher_number: searchQuery },
                    { reference: searchQuery },
                ],
            },
        },
        { $project: { _id: 1, voucher_number: 1, date: 1, party_name: 1, reference: 1, items: 1, source_collection: collection } },
    ];
}

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "User is not associated with a firm." }, { status: 403 });
        }

        const { searchParams } = new URL(request.url);
        const query = searchParams.get('q');

        if (!query || query.trim().length < 3) {
            return NextResponse.json({ error: "A search query of at least 3 characters is required." }, { status: 400 });
        }

        // 1. Get the firm's allowed Tally collections from the main database
        const { db: mainDb } = await connectToDatabase();
        const firm = await mainDb.collection<Firm>('firms').findOne({ _id: new ObjectId(token.firmId) });

        const allowed = firm ? await allowedTallyCollections(firm) : [];
        if (allowed !== "all" && allowed.length === 0) {
            return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
        }

        // 2. Connect to the Tally database ("all" on a single-firm install means every collection in it)
        const { db: tallyDb } = await connectToTallyDatabase();
        const accessibleCollections = allowed === "all" ? await listTallyCollectionNames(tallyDb) : allowed;
        if (accessibleCollections.length === 0) {
            return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
        }

        // 3. Search the first collection and union the others, each with its own name as the source
        const [initialCollectionName, ...otherCollectionNames] = accessibleCollections;
        const escapedQuery = escapeRegExp(query.trim());
        const searchQuery = { $regex: escapedQuery, $options: 'i' };
        const serialMatches = {
            $filter: {
                input: { $ifNull: ["$items", []] },
                as: "item",
                cond: {
                    $anyElementTrue: {
                        $map: {
                            input: { $ifNull: ["$$item.serial_numbers", []] },
                            as: "serial",
                            in: { $regexMatch: { input: { $toString: "$$serial" }, regex: escapedQuery, options: 'i' } },
                        },
                    },
                },
            },
        };

        const pipeline: Document[] = [
            ...matchStages(initialCollectionName, searchQuery),
            ...otherCollectionNames.map((collName) => ({ $unionWith: { coll: collName, pipeline: matchStages(collName, searchQuery) } })),
            { $sort: { date: -1 } },
            { $limit: 100 },
            { $addFields: { matchingItems: serialMatches } },
            {
                $project: {
                    _id: { $toString: '$_id' },
                    voucher_number: 1,
                    date: 1,
                    party_name: 1,
                    reference: 1,
                    source_collection: 1,
                    // Found by a serial number: only the items that carry it. Found by the party, the voucher number or the
                    // reference: every item of the bill.
                    items: { $cond: [{ $gt: [{ $size: "$matchingItems" }, 0] }, "$matchingItems", { $ifNull: ["$items", []] }] },
                },
            },
        ];

        const results = await tallyDb.collection(initialCollectionName).aggregate(pipeline).toArray();

        return NextResponse.json(results);

    } catch (err) {
        if (err instanceof TallyNotConfiguredError) return NextResponse.json(tallySetupNeededBody(err), { status: 503 });
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch Tally billing data:", err);
        return NextResponse.json({ error: "Failed to fetch Tally billing data.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'tally-billing');
