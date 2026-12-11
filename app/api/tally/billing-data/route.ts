// app/api/tally/billing-data/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { allowedTallyCollections, connectToTallyDatabase, listTallyCollectionNames, TallyNotConfiguredError, tallySetupNeededBody } from "@/lib/tally-mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { DecodedToken } from "@/lib/models/user.model";
import { Firm } from "@/lib/models/firm.model";
import { ObjectId } from "mongodb";

// Helper function to escape regex special characters
function escapeRegExp(string: string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
            return NextResponse.json({ error: "This firm does not have access to any Tally billing data." }, { status: 403 });
        }

        // 2. Connect to the Tally database ("all" on a single-firm install means every collection in it)
        const { db: tallyDb } = await connectToTallyDatabase();
        const accessibleCollections = allowed === "all" ? await listTallyCollectionNames(tallyDb) : allowed;
        if (accessibleCollections.length === 0) {
            return NextResponse.json({ error: "This firm does not have access to any Tally billing data." }, { status: 403 });
        }

        // 3. Build a dynamic aggregation pipeline to search across multiple collections
        const initialCollectionName = accessibleCollections[0];
        const otherCollectionNames = accessibleCollections.slice(1);
        
        const aggregationPipeline: any[] = [];

        // Build $unionWith stages for other collections
        otherCollectionNames.forEach(collName => {
            aggregationPipeline.push({ $unionWith: { coll: collName } });
        });

        // 4. Add search and projection stages
        const escapedQuery = escapeRegExp(query);
        const searchQuery = { $regex: escapedQuery, $options: 'i' };

        aggregationPipeline.push(
            {
                $match: {
                    $or: [
                        { "items.serial_numbers": searchQuery },
                        { "party_name": searchQuery },
                        { "voucher_number": searchQuery },
                        { "reference": searchQuery }
                    ]
                }
            },
            { $sort: { "date": -1 } }, // Sort by date descending
            { $limit: 100 }, // Limit results for performance
            {
                $project: {
                    _id: { $toString: '$_id' },
                    voucher_number: 1,
                    date: 1,
                    party_name: 1,
                    reference: 1,
                    items: {
                        $filter: {
                            input: "$items",
                            as: "item",
                            cond: {
                                $or: [
                                    { $in: [searchQuery, "$$item.serial_numbers"] },
                                    { $regexMatch: { input: "$$item.name", regex: escapedQuery, options: 'i' } }
                                ]
                            }
                        }
                    },
                    // Used to show which firm's data this is
                    source_collection: initialCollectionName 
                }
            },
             // A final filter to only include documents that still have matching items after projection
            {
                $match: {
                    "items.0": { $exists: true } 
                }
            }
        );

        // For the $unionWith stage, we need to adjust the pipeline slightly
        // We will run the query on the *first* collection and union the others.
        
        const initialPipeline: any[] = [
            {
                $match: {
                    $or: [
                        { "items.serial_numbers": searchQuery },
                        { "party_name": searchQuery },
                        { "voucher_number": searchQuery },
                        { "reference": searchQuery }
                    ]
                }
            },
            {
                $project: {
                    _id: 1,
                    voucher_number: 1,
                    date: 1,
                    party_name: 1,
                    reference: 1,
                    items: 1,
                    source_collection: initialCollectionName // Add source collection field
                }
            }
        ];
        
        // Create the $unionWith stages
        const unionStages = otherCollectionNames.map(collName => {
            return { 
                $unionWith: { 
                    coll: collName, 
                    pipeline: [ 
                         {
                            $match: {
                                $or: [
                                    { "items.serial_numbers": searchQuery },
                                    { "party_name": searchQuery },
                                    { "voucher_number": searchQuery },
                                    { "reference": searchQuery }
                                ]
                            }
                        },
                        {
                            $project: {
                                _id: 1,
                                voucher_number: 1,
                                date: 1,
                                party_name: 1,
                                reference: 1,
                                items: 1,
                                source_collection: collName // Add source collection field
                            }
                        }
                    ] 
                } 
            };
        });

        // Final pipeline
        const finalPipeline: any[] = [
            ...initialPipeline,
            ...unionStages,
            { $sort: { "date": -1 } },
            { $limit: 100 },
             {
                $project: {
                    _id: { $toString: '$_id' },
                    voucher_number: 1,
                    date: 1,
                    party_name: 1,
                    reference: 1,
                    source_collection: 1,
                    items: { // Filter items to only show relevant ones
                        $filter: {
                            input: "$items",
                            as: "item",
                            cond: {
                                // Check if any serial number in the item's array matches the query
                                $reduce: {
                                    input: "$$item.serial_numbers",
                                    initialValue: false,
                                    in: {
                                        $or: [
                                            "$$value",
                                            { $regexMatch: { input: "$$this", regex: escapedQuery, options: 'i' } }
                                        ]
                                    }
                                }
                            }
                        }
                    }
                }
            },
            // Final filter to ensure we only return entries that have matched serial numbers
             {
                $match: {
                    "items.0": { $exists: true } 
                }
            }
        ];

        const initialCollection = tallyDb.collection(initialCollectionName);
        const results = await initialCollection.aggregate(finalPipeline).toArray();

        return NextResponse.json(results);

    } catch (err) {
        if (err instanceof TallyNotConfiguredError) return NextResponse.json(tallySetupNeededBody(err), { status: 503 });
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch Tally billing data:", err);
        return NextResponse.json({ error: "Failed to fetch Tally billing data.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'tally-billing');