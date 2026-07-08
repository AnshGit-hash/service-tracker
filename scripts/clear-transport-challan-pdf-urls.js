/**
 * Clears pdfUrl on transport challans so the portal shows "Regenerate PDF".
 *
 * Usage:
 *   node scripts/clear-transport-challan-pdf-urls.js              # dry-run (default)
 *   node scripts/clear-transport-challan-pdf-urls.js --execute    # apply changes
 *   node scripts/clear-transport-challan-pdf-urls.js --execute --firmId=<mongoObjectId>
 *
 * Loads MONGODB_URI / MONGODB_DB from .env.local or .env.
 */

const path = require("path");
const { MongoClient, ObjectId } = require("mongodb");

// Prefer .env.local (Next.js), fall back to .env
require("dotenv").config({ path: path.resolve(process.cwd(), ".env.local") });
require("dotenv").config({ path: path.resolve(process.cwd(), ".env") });

const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB;

function parseArgs(argv) {
  const flags = { execute: false, firmId: null };
  for (const arg of argv.slice(2)) {
    if (arg === "--execute") flags.execute = true;
    else if (arg.startsWith("--firmId=")) flags.firmId = arg.slice("--firmId=".length).trim();
  }
  return flags;
}

async function main() {
  const { execute, firmId } = parseArgs(process.argv);

  if (!MONGODB_URI || !MONGODB_DB) {
    console.error("Missing MONGODB_URI or MONGODB_DB. Set them in .env.local or .env.");
    process.exit(1);
  }

  if (firmId && !ObjectId.isValid(firmId)) {
    console.error(`Invalid --firmId: ${firmId}`);
    process.exit(1);
  }

  const filter = {
    pdfUrl: { $exists: true, $nin: [null, ""] },
  };
  if (firmId) {
    filter.firmId = new ObjectId(firmId);
  }

  const client = new MongoClient(MONGODB_URI);

  try {
    await client.connect();
    const db = client.db(MONGODB_DB);
    const collection = db.collection("transportChallans");

    const matching = await collection.countDocuments(filter);
    const sample = await collection
      .find(filter, { projection: { challanNumber: 1, firmId: 1, pdfUrl: 1, createdAt: 1 } })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();

    console.log("=== Clear transport challan pdfUrl ===");
    console.log(`Database: ${MONGODB_DB}`);
    console.log(`Filter firmId: ${firmId || "(all firms)"}`);
    console.log(`Mode: ${execute ? "EXECUTE (will write)" : "DRY-RUN (no writes)"}`);
    console.log(`Challans with pdfUrl to clear: ${matching}`);

    if (sample.length > 0) {
      console.log("\nSample (up to 10):");
      for (const row of sample) {
        console.log(
          `  - ${row.challanNumber || "(no number)"} | _id=${row._id} | firmId=${row.firmId} | pdfUrl=${row.pdfUrl}`
        );
      }
    }

    if (!execute) {
      console.log("\nDry-run only. Re-run with --execute to set pdfUrl to null.");
      return;
    }

    if (matching === 0) {
      console.log("\nNothing to update.");
      return;
    }

    const result = await collection.updateMany(filter, {
      $set: {
        pdfUrl: null,
        updatedAt: new Date(),
      },
    });

    console.log(`\nUpdated ${result.modifiedCount} document(s) (matched ${result.matchedCount}).`);
    console.log("Portal will now show the Regenerate PDF action for these challans.");
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error("Script failed:", err);
  process.exit(1);
});
