/**
 * Fixes duplicate transport challan numbers and clears pdfUrl so PDFs can be regenerated safely.
 *
 * Strategy:
 * - Keep the earliest createdAt row for each (firmId, challanNumber)
 * - Renumber later duplicates to TC-{year}-{nextSeq} starting AFTER the firm's current max
 * - Clear pdfUrl on renumbered rows (and optionally all remaining duplicates' peers)
 * - Seeds counters collection so new creates continue past the new max
 * - Attempts to create unique index { firmId, challanNumber }
 *
 * Usage:
 *   node scripts/fix-duplicate-transport-challans.js              # dry-run
 *   node scripts/fix-duplicate-transport-challans.js --execute    # apply
 *   node scripts/fix-duplicate-transport-challans.js --execute --firmId=<oid>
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

function parseSeq(challanNumber) {
  const parts = String(challanNumber || "").split("-");
  const seq = parseInt(parts[2], 10);
  return Number.isNaN(seq) ? 0 : seq;
}

function parseYear(challanNumber) {
  const parts = String(challanNumber || "").split("-");
  const year = parseInt(parts[1], 10);
  return Number.isNaN(year) ? new Date().getFullYear() : year;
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
    const collection = db.collection("transportChallans");
    const counters = db.collection("counters");

    const match = {};
    if (firmId) match.firmId = new ObjectId(firmId);

    const all = await collection
      .find(match, {
        projection: {
          firmId: 1,
          challanNumber: 1,
          serviceCenterName: 1,
          createdAt: 1,
          pdfUrl: 1,
          status: 1,
        },
      })
      .sort({ createdAt: 1 })
      .toArray();

    // Group by firmId + challanNumber
    const groups = new Map();
    for (const row of all) {
      const key = `${String(row.firmId)}::${row.challanNumber}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }

    const duplicateGroups = [...groups.entries()].filter(([, rows]) => rows.length > 1);

    // Max sequence per firm+year from ALL rows (before renumber)
    const maxByFirmYear = new Map();
    for (const row of all) {
      const year = parseYear(row.challanNumber);
      const seq = parseSeq(row.challanNumber);
      const key = `${String(row.firmId)}::${year}`;
      maxByFirmYear.set(key, Math.max(maxByFirmYear.get(key) || 0, seq));
    }

    const renames = [];
    for (const [, rows] of duplicateGroups) {
      // Already sorted by createdAt ascending from query; keep first, renumber rest
      const [keep, ...dupes] = rows.sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );

      for (const dupe of dupes) {
        const year = parseYear(dupe.challanNumber);
        const firmKey = `${String(dupe.firmId)}::${year}`;
        const nextSeq = (maxByFirmYear.get(firmKey) || 0) + 1;
        maxByFirmYear.set(firmKey, nextSeq);
        const newNumber = `TC-${year}-${String(nextSeq).padStart(4, "0")}`;
        renames.push({
          _id: dupe._id,
          firmId: dupe.firmId,
          oldNumber: dupe.challanNumber,
          newNumber,
          keepId: keep._id,
          keepCreatedAt: keep.createdAt,
          serviceCenterName: dupe.serviceCenterName,
          createdAt: dupe.createdAt,
        });
      }
    }

    console.log("=== Fix duplicate transport challan numbers ===");
    console.log(`Database: ${MONGODB_DB}`);
    console.log(`Filter firmId: ${firmId || "(all firms)"}`);
    console.log(`Mode: ${execute ? "EXECUTE (will write)" : "DRY-RUN (no writes)"}`);
    console.log(`Total challans scanned: ${all.length}`);
    console.log(`Duplicate groups: ${duplicateGroups.length}`);
    console.log(`Rows to renumber: ${renames.length}`);

    if (renames.length > 0) {
      console.log("\nPlanned renames:");
      for (const r of renames) {
        console.log(
          `  ${r.oldNumber} -> ${r.newNumber} | _id=${r._id} | ${r.serviceCenterName || ""} | kept peer=${r.keepId}`
        );
      }
    } else {
      console.log("\nNo duplicate challan numbers found.");
    }

    if (!execute) {
      console.log("\nDry-run only. Re-run with --execute to apply renames and clear pdfUrl.");
      return;
    }

    let modified = 0;
    const keepIds = new Set(renames.map((r) => String(r.keepId)));

    for (const r of renames) {
      const result = await collection.updateOne(
        { _id: r._id },
        {
          $set: {
            challanNumber: r.newNumber,
            pdfUrl: null,
            updatedAt: new Date(),
            _previousChallanNumber: r.oldNumber,
          },
        }
      );
      modified += result.modifiedCount;
    }

    // Also clear pdfUrl on the kept peers — they still point at the shared/wrong MinIO object.
    let clearedKeeps = 0;
    for (const id of keepIds) {
      const result = await collection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { pdfUrl: null, updatedAt: new Date() } }
      );
      clearedKeeps += result.modifiedCount;
    }
    console.log(`Cleared pdfUrl on ${clearedKeeps} kept peer(s) from duplicate groups.`);

    // Seed counters for every firm/year we touched (or all scanned) so future creates continue past max
    const firmsYears = new Set();
    for (const row of all) {
      firmsYears.add(`${String(row.firmId)}::${parseYear(row.challanNumber)}`);
    }
    for (const r of renames) {
      firmsYears.add(`${String(r.firmId)}::${parseYear(r.newNumber)}`);
    }

    for (const key of firmsYears) {
      const [fId, yearStr] = key.split("::");
      const year = Number(yearStr);
      const seq = maxByFirmYear.get(key) || 0;
      const counterId = `transport-challan:${fId}:${year}`;
      await counters.updateOne(
        { _id: counterId },
        {
          $max: { sequenceValue: seq },
          $setOnInsert: { createdAt: new Date() },
          $set: { updatedAt: new Date() },
        },
        { upsert: true }
      );
      console.log(`Counter ${counterId} floored/set to >= ${seq}`);
    }

    // Unique index — optional; can hang on locked Mongo, so bound with a timeout.
    console.log("\nCreating unique index (max wait 30s)...");
    try {
      await Promise.race([
        collection.createIndex(
          { firmId: 1, challanNumber: 1 },
          { unique: true, name: "uniq_firmId_challanNumber", background: true }
        ),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("createIndex timed out after 30s")), 30000)
        ),
      ]);
      console.log("Unique index uniq_firmId_challanNumber ensured.");
    } catch (err) {
      console.warn("Skipped/failed unique index (safe to create later in Mongo):", err.message);
    }

    console.log(`\nRenumbered ${modified} document(s).`);
    console.log("Open affected challans in the portal and click Regenerate PDF.");
  } finally {
    await client.close().catch(() => {});
  }

  // Force exit — Mongo driver can keep the event loop alive after close().
  process.exit(0);
}

main().catch((err) => {
  console.error("Script failed:", err);
  process.exit(1);
});
