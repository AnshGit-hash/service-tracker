/**
 * READ-ONLY integrity check for the repairCycles backfill
 * (scripts/backfill-repair-cycles.js).
 *
 * Why this exists: the backfill script computes each item's cycleNumber
 * purely from transportChallans history, without first checking whether the
 * live app (already running the new repairCycle.service.ts code path since
 * deploy) had already inserted a repairCycles row for that same occurrence.
 * If even one challan was created/edited/received in the gap between deploy
 * and running `--execute`, insertMany() can hit a duplicate-key error on
 * the unique (subject, cycleNumber) index — and because that call isn't
 * wrapped in try/catch, the whole script throws immediately and every batch
 * after the failing one is silently never inserted. This script finds out
 * whether that happened, without writing anything.
 *
 * Subject identity for an RMA item is (serviceRequestId, serialNumber,
 * productId) — productId is included because a serial number isn't
 * guaranteed unique within one RMA (some firms log a placeholder like "000"
 * for every item with no visible serial); this script resolves productId
 * from the linked service request exactly like the backfill and the live
 * app do, so its matching stays consistent with both.
 *
 * It checks, for every transport-challan item:
 *   - does it have a cycleNumber stamped on it? (every item created via the
 *     new code path gets one; a missing cycleNumber on an old item is
 *     expected until the backfill covers it — see itemsMissingCycleNumber)
 *   - does a matching repairCycles row exist for (firmId, subject, cycleNumber)?
 *   - does that row's status match the item's received/unreceived state?
 *
 * The most urgent output is "UNRECEIVED items with NO in_transit cycle" —
 * those will hard-fail with "No open repair cycle found..." the next time
 * someone tries to receive them.
 *
 * Usage:
 *   node scripts/verify-repair-cycles.js
 *   node scripts/verify-repair-cycles.js --firmId=<oid>
 */

const path = require("path");
const { MongoClient, ObjectId } = require("mongodb");

require("dotenv").config({ path: path.resolve(process.cwd(), ".env.local") });
require("dotenv").config({ path: path.resolve(process.cwd(), ".env") });

const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB;

function parseArgs(argv) {
  const flags = { firmId: null };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith("--firmId=")) flags.firmId = arg.slice("--firmId=".length).trim();
  }
  return flags;
}

function normSerial(value) {
  return String(value || "").trim().toLowerCase();
}

function subjectKeyFor(item, productId) {
  if (item.replacementStockId) return `stock:${String(item.replacementStockId)}`;
  return `rma:${String(item.serviceRequestId)}:${normSerial(item.serialNumber)}:${String(productId)}`;
}

/** Builds a (serviceRequestId -> (normalizedSerial -> productId)) lookup from the serviceRequests these challans reference. */
async function buildProductIdMap(db, serviceRequestIds) {
  const map = new Map();
  if (serviceRequestIds.length === 0) return map;

  const BATCH = 200;
  for (let i = 0; i < serviceRequestIds.length; i += BATCH) {
    const batch = serviceRequestIds.slice(i, i + BATCH);
    const docs = await db
      .collection("serviceRequests")
      .find({ _id: { $in: batch } }, { projection: { servicedProducts: 1 } })
      .toArray();
    for (const doc of docs) {
      const serials = new Map();
      for (const product of doc.servicedProducts || []) {
        for (const item of product.items || []) {
          const key = normSerial(item.serialNumber);
          if (key && !serials.has(key)) serials.set(key, product.productId);
        }
      }
      map.set(String(doc._id), serials);
    }
  }
  return map;
}

async function main() {
  const { firmId } = parseArgs(process.argv);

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
    const challansCol = db.collection("transportChallans");
    const cyclesCol = db.collection("repairCycles");

    console.log("=== repairCycles integrity check (read-only) ===");
    console.log(`Database: ${MONGODB_DB}`);
    console.log(`Filter firmId: ${firmId || "(all firms)"}`);

    // 1. Confirm the unique indexes actually exist (the backfill's index
    //    creation step runs after the insertMany that can throw, so a
    //    truncated run may also mean indexes were never created).
    const indexes = await cyclesCol.indexes().catch(() => []);
    const indexNames = indexes.map((i) => i.name);
    const expectedIndexes = ["uniq_rma_item_cycle", "uniq_replacement_stock_cycle", "challanId_1"];
    console.log(`\nIndexes on repairCycles: ${indexNames.join(", ") || "(none — collection may not exist yet)"}`);
    for (const name of expectedIndexes) {
      if (!indexNames.includes(name)) console.log(`  MISSING expected index: ${name}`);
    }
    const rmaIndex = indexes.find((i) => i.name === "uniq_rma_item_cycle");
    if (rmaIndex && !Object.prototype.hasOwnProperty.call(rmaIndex.key || {}, "productId")) {
      console.log(`  STALE: uniq_rma_item_cycle exists but doesn't include productId in its key — re-run scripts/backfill-repair-cycles.js --execute to rebuild it.`);
    }

    const match = {};
    if (firmId) match.firmId = new ObjectId(firmId);

    const allChallans = await challansCol
      .find(match, { projection: { firmId: 1, challanNumber: 1, status: 1, items: 1 } })
      .toArray();

    console.log(`\nChallans scanned: ${allChallans.length}`);

    // Resolve productId for every RMA item exactly like the backfill/live app do.
    const serviceRequestIds = [
      ...new Set(
        allChallans
          .flatMap((c) => c.items || [])
          .filter((i) => i.serviceRequestId && !i.replacementStockId)
          .map((i) => String(i.serviceRequestId))
      ),
    ].map((id) => new ObjectId(id));
    const productIdMap = await buildProductIdMap(db, serviceRequestIds);

    function resolveProductId(item) {
      if (item.productId) return item.productId;
      const serials = productIdMap.get(String(item.serviceRequestId));
      return serials ? serials.get(normSerial(item.serialNumber)) || null : null;
    }

    // Pull every repairCycles row up front and index it by (firmId, subjectKey, cycleNumber).
    const cycleMatch = {};
    if (firmId) cycleMatch.firmId = new ObjectId(firmId);
    const allCycles = await cyclesCol.find(cycleMatch).toArray();
    const cycleIndex = new Map();
    for (const c of allCycles) {
      const subjectKey = c.replacementStockId
        ? `stock:${String(c.replacementStockId)}`
        : `rma:${String(c.serviceRequestId)}:${normSerial(c.originalSerialNumber)}:${String(c.productId)}`;
      cycleIndex.set(`${String(c.firmId)}::${subjectKey}::${c.cycleNumber}`, c);
    }

    let itemsMissingIdentity = 0;
    let itemsMissingProductId = 0;
    let itemsMissingCycleNumber = 0;
    const noMatchingCycle = []; // has cycleNumber, but no repairCycles row found at all
    const statusMismatch = []; // repairCycles row exists but status disagrees with item.received
    const unreceivedNoOpenCycle = []; // the urgent bucket: will fail to receive today

    for (const challan of allChallans) {
      for (const item of challan.items || []) {
        const hasServiceRequest = !!item.serviceRequestId;
        const hasStock = !!item.replacementStockId;
        if (!hasServiceRequest && !hasStock) {
          itemsMissingIdentity++;
          continue;
        }
        const productId = hasServiceRequest ? resolveProductId(item) : null;
        if (hasServiceRequest && !productId) {
          itemsMissingProductId++;
          continue;
        }
        if (item.cycleNumber == null) {
          itemsMissingCycleNumber++;
          continue;
        }

        const key = `${String(challan.firmId)}::${subjectKeyFor(item, productId)}::${item.cycleNumber}`;
        const cycle = cycleIndex.get(key);
        const isReceived = item.received === true;

        const descriptor = {
          firmId: String(challan.firmId),
          challanNumber: challan.challanNumber,
          challanStatus: challan.status,
          subject: subjectKeyFor(item, productId),
          cycleNumber: item.cycleNumber,
          received: isReceived,
        };

        if (!cycle) {
          noMatchingCycle.push(descriptor);
          if (!isReceived) unreceivedNoOpenCycle.push(descriptor);
          continue;
        }

        const expectedStatus = isReceived ? "received" : "in_transit";
        if (cycle.status !== expectedStatus) {
          statusMismatch.push({ ...descriptor, cycleStatus: cycle.status });
          if (!isReceived && cycle.status !== "in_transit") unreceivedNoOpenCycle.push(descriptor);
        }
      }
    }

    console.log(`\nItems with neither serviceRequestId nor replacementStockId (skipped, malformed): ${itemsMissingIdentity}`);
    if (itemsMissingProductId > 0) {
      console.log(`RMA items whose serial couldn't be matched to a product on the linked service request: ${itemsMissingProductId} (skipped — investigate manually, these predate the backfill's productId stamping or the RMA's items changed since)`);
    }
    console.log(`Items with no cycleNumber stamped at all (never touched by new code or backfill): ${itemsMissingCycleNumber}`);
    console.log(`Items with a cycleNumber but NO matching repairCycles row: ${noMatchingCycle.length}`);
    console.log(`Items whose repairCycles row status disagrees with received state: ${statusMismatch.length}`);

    console.log(`\n=== URGENT: unreceived items with no open (in_transit) repair cycle ===`);
    console.log(`These will hard-fail with "No open repair cycle found..." the next time someone tries to receive them.`);
    console.log(`Count: ${unreceivedNoOpenCycle.length}`);
    for (const d of unreceivedNoOpenCycle.slice(0, 50)) {
      console.log(`  firm ${d.firmId} · challan ${d.challanNumber} (${d.challanStatus}) · ${d.subject} · cycle #${d.cycleNumber}`);
    }
    if (unreceivedNoOpenCycle.length > 50) console.log(`  ...and ${unreceivedNoOpenCycle.length - 50} more.`);

    if (noMatchingCycle.length > 0 && unreceivedNoOpenCycle.length < noMatchingCycle.length) {
      console.log(`\n(${noMatchingCycle.length - unreceivedNoOpenCycle.length} more missing-cycle item(s) are already received, so they're historical gaps, not currently blocking — still worth backfilling for accurate history.)`);
    }

    console.log(unreceivedNoOpenCycle.length === 0 && noMatchingCycle.length === 0 && statusMismatch.length === 0
      ? "\nNo integrity issues found — the backfill completed cleanly for the scope checked."
      : "\nSee counts above. Do NOT re-run scripts/backfill-repair-cycles.js to fix this — it recomputes cycle numbers from full transportChallans history every time, so any challan created/received between deploy and the original --execute run can now have a live-inserted repairCycles row whose cycleNumber doesn't match its true chronological position, which a blind re-run would either collide with (duplicate-key error) or renumber incorrectly. Share the item list this printed and it can be reconciled case by case instead.");
  } finally {
    await client.close().catch(() => {});
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("Script failed:", err);
  process.exit(1);
});
