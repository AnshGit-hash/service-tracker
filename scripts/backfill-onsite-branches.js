/**
 * One-off set-up for on-site service centers (branches). Safe to re-run.
 *
 *  1. Creates the indexes the new collections use (onSiteBranches, branchParts, branchUnits,
 *     branchStockMovements, branchTransfers, plus branchId lookups on onSiteRequests and users).
 *     The app also creates them lazily; running this up front avoids a slow first request.
 *  2. Sets `fulfilledBy` on tickets that were closed BEFORE service centers existed, so the
 *     "center -> engineer" grouping has the engineer for old work too. Those tickets belong to
 *     the firm itself, so branchId/branchName stay null. A ticket that already has fulfilledBy
 *     is never touched.
 *
 * Existing tickets, users and replacement stock are otherwise left exactly as they are:
 * everything created before service centers stays at firm level (branchId null).
 *
 * Usage:
 *   node scripts/backfill-onsite-branches.js              # dry-run (reports, writes nothing)
 *   node scripts/backfill-onsite-branches.js --execute    # apply
 *   node scripts/backfill-onsite-branches.js --execute --firmId=<oid>
 */

const path = require("path");
const { MongoClient, ObjectId } = require("mongodb");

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

async function ensureIndexes(db) {
  await db.collection("onSiteBranches").createIndex({ firmId: 1, status: 1 });
  await db.collection("branchParts").createIndex({ branchId: 1, nameKey: 1 }, { unique: true });
  await db.collection("branchUnits").createIndex({ firmId: 1, serialNumber: 1 });
  await db.collection("branchUnits").createIndex({ branchId: 1, status: 1 });
  await db.collection("branchStockMovements").createIndex({ branchId: 1, createdAt: -1 });
  await db.collection("branchTransfers").createIndex({ firmId: 1, branchId: 1, createdAt: -1 });
  await db.collection("branchTransfers").createIndex({ firmId: 1, transferNo: 1 }, { unique: true });
  await db.collection("onSiteRequests").createIndex({ firmId: 1, branchId: 1, status: 1 });
  await db.collection("users").createIndex({ firmId: 1, branchId: 1, role: 1 });
}

function closedAtOf(request) {
  const logs = Array.isArray(request.logs) ? request.logs : [];
  for (let i = logs.length - 1; i >= 0; i--) {
    if (logs[i].status === "closed" && logs[i].updatedAt) return logs[i].updatedAt;
  }
  return request.updatedAt || request.createdAt || new Date();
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

  const client = new MongoClient(MONGODB_URI);
  try {
    await client.connect();
    const db = client.db(MONGODB_DB);
    const requests = db.collection("onSiteRequests");

    const match = { status: "closed", fulfilledBy: { $exists: false } };
    if (firmId) match.firmId = new ObjectId(firmId);

    const closed = await requests
      .find(match, { projection: { assignedEngineerId: 1, assignmentDetails: 1, branchId: 1, logs: 1, updatedAt: 1, createdAt: 1 } })
      .toArray();

    const engineerIds = [...new Set(closed.map((r) => r.assignedEngineerId && String(r.assignedEngineerId)).filter(Boolean))].map((id) => new ObjectId(id));
    const engineers = engineerIds.length
      ? await db.collection("users").find({ _id: { $in: engineerIds } }, { projection: { name: 1, phone: 1 } }).toArray()
      : [];
    const engineerById = new Map(engineers.map((e) => [String(e._id), e]));

    const branchIds = [...new Set(closed.map((r) => r.branchId && String(r.branchId)).filter(Boolean))].map((id) => new ObjectId(id));
    const branches = branchIds.length
      ? await db.collection("onSiteBranches").find({ _id: { $in: branchIds } }, { projection: { name: 1 } }).toArray()
      : [];
    const branchById = new Map(branches.map((b) => [String(b._id), b]));

    let withEngineer = 0;
    let withoutEngineer = 0;
    const ops = [];
    for (const r of closed) {
      const engineer = r.assignedEngineerId ? engineerById.get(String(r.assignedEngineerId)) : null;
      const branch = r.branchId ? branchById.get(String(r.branchId)) : null;
      const engineerName = engineer?.name ?? r.assignmentDetails?.engineerName ?? null;
      if (engineerName) withEngineer++;
      else withoutEngineer++;
      ops.push({
        updateOne: {
          filter: { _id: r._id, fulfilledBy: { $exists: false } },
          update: {
            $set: {
              fulfilledBy: {
                branchId: r.branchId ?? null,
                branchName: branch?.name ?? null,
                engineerId: r.assignedEngineerId ?? null,
                engineerName,
                engineerPhone: engineer?.phone ?? r.assignmentDetails?.engineerPhone ?? null,
                closedAt: closedAtOf(r),
              },
            },
          },
        },
      });
    }

    console.log(`${execute ? "EXECUTE" : "DRY-RUN"}${firmId ? ` (firm ${firmId})` : " (all firms)"}`);
    console.log(`Closed tickets without fulfilledBy: ${closed.length} (engineer known: ${withEngineer}, unknown: ${withoutEngineer})`);

    if (!execute) {
      console.log("Dry-run: nothing was written. Re-run with --execute to create the indexes and back-fill fulfilledBy.");
      return;
    }

    await ensureIndexes(db);
    console.log("Indexes ensured.");
    if (ops.length) {
      const res = await requests.bulkWrite(ops, { ordered: false });
      console.log(`fulfilledBy set on ${res.modifiedCount} ticket(s).`);
    }
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
