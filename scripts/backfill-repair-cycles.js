/**
 * Seeds the new `repairCycles` collection from existing `transportChallans`
 * data, so the repair-cycle tracking introduced to fix the "already received
 * under a different challan number" false-positive (and to support re-sending
 * replacement-stock items for repair) has a consistent baseline to build on.
 *
 * For every existing transport-challan line item (RMA-sourced or, going
 * forward, replacement-stock-sourced) it creates exactly one repairCycles
 * row:
 *   - item.received === true  -> a 'received' cycle (closed out)
 *   - item.received !== true  -> an 'in_transit' cycle (still open — the item
 *     is treated as currently away, matching how the app already blocked
 *     re-adding a serial to a new challan while it was outstanding)
 *
 * Items sharing the same subject — serviceRequestId + serialNumber + productId
 * — across multiple existing challans are numbered by that challan's
 * createdAt, oldest first, exactly as if repair-cycle tracking had been in
 * place from day one. This also fixes any firm that's currently stuck with a
 * legitimate second trip it couldn't receive — after this runs, that trip's
 * cycle exists and is open, ready to be received normally.
 *
 * productId is part of the subject, not just the serial number, because a
 * serial isn't guaranteed unique within one RMA — some firms log a
 * placeholder (e.g. "000") for every item with no visible serial, and two
 * different products sharing that placeholder must not collide onto the same
 * subject. This script resolves productId for every RMA item from the linked
 * service request (never trusts a stale value), and — when --execute is
 * passed — also stamps it onto the transportChallans.items[] documents
 * themselves so the live app never needs to re-derive it on the hot path.
 *
 * Pre-existing `replacementStock` documents are left untouched — before this
 * feature there was no way for one to be "currently out for repair", so
 * their (absent) currentChallanId is already correct.
 *
 * Usage:
 *   node scripts/backfill-repair-cycles.js              # dry-run
 *   node scripts/backfill-repair-cycles.js --execute    # apply
 *   node scripts/backfill-repair-cycles.js --execute --firmId=<oid>
 *
 * CAUTION — do not re-run --execute against data it has already run
 * against, once the app has been live in between. Cycle numbers are
 * derived purely from transportChallans history each time; they don't
 * account for rows the live app already inserted via
 * repairCycle.service.ts (which numbers from repairCycles' own prior
 * state instead). A challan created/received in the gap between deploy
 * and the first --execute run can make a re-run collide with, or
 * misnumber relative to, that live-inserted row. Use
 * scripts/verify-repair-cycles.js (read-only) to check for gaps instead
 * of re-running this blindly.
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
    const challans = db.collection("transportChallans");
    const cycles = db.collection("repairCycles");

    const match = {};
    if (firmId) match.firmId = new ObjectId(firmId);

    const allChallans = await challans
      .find(match, {
        projection: {
          firmId: 1,
          challanNumber: 1,
          createdAt: 1,
          createdByUserId: 1,
          items: 1,
        },
      })
      .sort({ createdAt: 1 })
      .toArray();

    console.log("=== Backfill repairCycles from transportChallans ===");
    console.log(`Database: ${MONGODB_DB}`);
    console.log(`Filter firmId: ${firmId || "(all firms)"}`);
    console.log(`Mode: ${execute ? "EXECUTE (will write)" : "DRY-RUN (no writes)"}`);
    console.log(`Challans scanned: ${allChallans.length}`);

    // Resolve productId for every RMA item up front (never trust a stale
    // client-era value on the item itself — always derive from the RMA).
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
      const serials = productIdMap.get(String(item.serviceRequestId));
      return serials ? serials.get(normSerial(item.serialNumber)) || null : null;
    }

    // Group every item occurrence by (firmId, subjectKey), in challan createdAt order.
    const bySubject = new Map();
    let itemsMissingIdentity = 0;
    let itemsMissingProductId = 0;
    const challanItemUpdates = []; // { challanId, index, productId } — stamp productId back onto the item doc

    for (const challan of allChallans) {
      (challan.items || []).forEach((item, index) => {
        const hasServiceRequest = !!item.serviceRequestId;
        const hasStock = !!item.replacementStockId;
        if (!hasServiceRequest && !hasStock) {
          itemsMissingIdentity++;
          return;
        }

        let productId = null;
        if (hasServiceRequest) {
          productId = item.productId || resolveProductId(item);
          if (!productId) {
            itemsMissingProductId++;
            return; // can't safely build a subject without it — reported below
          }
          if (!item.productId) {
            challanItemUpdates.push({ challanId: challan._id, index, productId });
          }
        }

        const key = `${String(challan.firmId)}::${subjectKeyFor(item, productId)}`;
        if (!bySubject.has(key)) bySubject.set(key, []);
        bySubject.get(key).push({ challan, item, productId });
      });
    }

    const toInsert = [];
    let openCount = 0;
    let receivedCount = 0;

    for (const [, occurrences] of bySubject) {
      occurrences.sort((a, b) => new Date(a.challan.createdAt).getTime() - new Date(b.challan.createdAt).getTime());

      occurrences.forEach(({ challan, item, productId }, idx) => {
        const cycleNumber = idx + 1;
        const isReceived = item.received === true && !!item.receiveDetails;
        const now = new Date();

        const doc = {
          firmId: challan.firmId,
          serviceRequestId: item.serviceRequestId || null,
          originalSerialNumber: item.serviceRequestId ? String(item.serialNumber || "").trim() : null,
          productId: item.serviceRequestId ? productId : null,
          rmaCode: item.rmaCode || null,
          replacementStockId: item.replacementStockId || null,
          cycleNumber,
          status: isReceived ? "received" : "in_transit",
          challanId: challan._id,
          challanNumber: challan.challanNumber,
          dispatchedAt: challan.createdAt || now,
          dispatchedByUserId: challan.createdByUserId || null,
          createdAt: now,
          updatedAt: now,
        };

        if (isReceived) {
          const rd = item.receiveDetails;
          doc.receivedAt = rd.receivedAt || now;
          doc.receivedByUserId = rd.receivedByUserId || null;
          doc.action = rd.action || null;
          doc.resultingSerialNumber = rd.action === "replaced" ? rd.newSerialNumber || null : item.serialNumber || null;
          doc.repairCost = rd.repairCost ?? null;
          doc.remarks = rd.remarks || null;
          doc.receiveMode = rd.receiveMode || null;
          doc.courierName = rd.courierName || null;
          doc.docketNumber = rd.docketNumber || null;
          doc.personName = rd.personName || null;
          doc.inboundCourierCharge = rd.inboundCourierCharge ?? null;
          receivedCount++;
        } else {
          openCount++;
        }

        toInsert.push(doc);
      });
    }

    console.log(`Subjects (RMA item / stock item identities): ${bySubject.size}`);
    console.log(`Cycles to seed: ${toInsert.length} (received: ${receivedCount}, in_transit: ${openCount})`);
    if (itemsMissingIdentity > 0) {
      console.log(`Skipped ${itemsMissingIdentity} item(s) with neither serviceRequestId nor replacementStockId (malformed rows).`);
    }
    if (itemsMissingProductId > 0) {
      console.log(`Skipped ${itemsMissingProductId} RMA item(s) whose serial couldn't be matched on the linked service request (its items may have changed since) — no cycle seeded for these; investigate manually.`);
    }
    if (challanItemUpdates.length > 0) {
      console.log(`${challanItemUpdates.length} challan item(s) need productId stamped onto them${execute ? " (writing now)" : " (would be written with --execute)"}.`);
    }

    const multiCycleSubjects = [...bySubject.entries()].filter(([, occ]) => occ.length > 1);
    if (multiCycleSubjects.length > 0) {
      console.log(`\n${multiCycleSubjects.length} item(s) already had more than one existing challan occurrence (these are exactly the cases the old duplicate-receive check could have wrongly blocked):`);
      for (const [key, occ] of multiCycleSubjects.slice(0, 25)) {
        console.log(`  ${key} -> ${occ.length} occurrences across challans: ${occ.map((o) => o.challan.challanNumber).join(", ")}`);
      }
      if (multiCycleSubjects.length > 25) console.log(`  ...and ${multiCycleSubjects.length - 25} more.`);
    }

    if (!execute) {
      console.log("\nDry-run only. Re-run with --execute to stamp productId onto items, write repairCycles rows, and create indexes.");
      return;
    }

    if (challanItemUpdates.length > 0) {
      const byChallan = new Map();
      for (const u of challanItemUpdates) {
        if (!byChallan.has(String(u.challanId))) byChallan.set(String(u.challanId), []);
        byChallan.get(String(u.challanId)).push(u);
      }
      const ops = [...byChallan.entries()].map(([, updates]) => {
        const set = {};
        for (const u of updates) set[`items.${u.index}.productId`] = u.productId;
        return { updateOne: { filter: { _id: updates[0].challanId }, update: { $set: set } } };
      });
      const BATCH = 500;
      let modified = 0;
      for (let i = 0; i < ops.length; i += BATCH) {
        const result = await challans.bulkWrite(ops.slice(i, i + BATCH), { ordered: false });
        modified += result.modifiedCount;
      }
      console.log(`Stamped productId onto items in ${modified} challan(s).`);
    }

    if (toInsert.length > 0) {
      // This script computes every cycleNumber from full transportChallans
      // history, with no awareness of rows the live app may have already
      // inserted (via repairCycle.service.ts, which numbers purely from
      // repairCycles' own prior state). If any challan was created/received
      // between deploy and this run, a batch can hit a genuine duplicate-key
      // error (11000) on the (subject, cycleNumber) unique index — not a
      // bug to swallow, but also not a reason to abort every later batch
      // silently. Report per-batch failures and keep going so the console
      // output (and scripts/verify-repair-cycles.js afterwards) shows
      // exactly what didn't get inserted instead of losing that information
      // to an uncaught exception.
      const BATCH = 500;
      let inserted = 0;
      let failedBatches = 0;
      for (let i = 0; i < toInsert.length; i += BATCH) {
        const batch = toInsert.slice(i, i + BATCH);
        try {
          const result = await cycles.insertMany(batch, { ordered: false });
          inserted += result.insertedCount;
        } catch (err) {
          failedBatches++;
          const insertedInBatch = err?.result?.insertedCount ?? 0;
          inserted += insertedInBatch;
          console.warn(
            `Batch ${i}-${i + batch.length}: ${insertedInBatch}/${batch.length} inserted, rest failed (${err?.code === 11000 ? "duplicate key — likely already covered by a live-inserted row with a different cycleNumber; run scripts/verify-repair-cycles.js" : err.message}).`
          );
        }
      }
      console.log(`Inserted ${inserted}/${toInsert.length} repairCycles row(s)${failedBatches > 0 ? ` — ${failedBatches} batch(es) had failures, see warnings above` : ""}.`);
      if (failedBatches > 0) {
        console.log("Run scripts/verify-repair-cycles.js now to see exactly which items are still missing a cycle before relying on this data.");
      }
    }

    console.log("\nCreating indexes (max wait 30s each)...");
    const withTimeout = (p, label) =>
      Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after 30s`)), 30000))]);

    // A same-named index with the pre-productId key shape may already exist
    // from earlier live-app usage — replace it rather than erroring, since no
    // repairCycles data currently depends on the old shape.
    async function createOrReplaceIndex(col, name, keys, options) {
      try {
        await withTimeout(col.createIndex(keys, { ...options, name, background: true }), name);
      } catch (err) {
        if (err?.code === 85 || err?.code === 86 || err?.codeName === "IndexOptionsConflict" || err?.codeName === "IndexKeySpecsConflict") {
          await col.dropIndex(name).catch(() => {});
          await withTimeout(col.createIndex(keys, { ...options, name, background: true }), name);
        } else {
          throw err;
        }
      }
    }

    try {
      await createOrReplaceIndex(
        cycles,
        "uniq_rma_item_cycle",
        { serviceRequestId: 1, originalSerialNumber: 1, productId: 1, cycleNumber: 1 },
        { unique: true, partialFilterExpression: { serviceRequestId: { $type: "objectId" } } }
      );
      await createOrReplaceIndex(
        cycles,
        "uniq_replacement_stock_cycle",
        { replacementStockId: 1, cycleNumber: 1 },
        { unique: true, partialFilterExpression: { replacementStockId: { $type: "objectId" } } }
      );
      await withTimeout(cycles.createIndex({ challanId: 1 }, { background: true }), "challanId index");
      await withTimeout(cycles.createIndex({ firmId: 1, serviceRequestId: 1, originalSerialNumber: 1, productId: 1 }, { background: true }), "firm/rma index");
      await withTimeout(cycles.createIndex({ firmId: 1, replacementStockId: 1 }, { background: true }), "firm/stock index");
      console.log("Indexes ensured.");
    } catch (err) {
      console.warn("Skipped/failed an index (safe to create later in Mongo, or on next app start):", err.message);
    }

    console.log("\nDone.");
  } finally {
    await client.close().catch(() => {});
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("Script failed:", err);
  process.exit(1);
});
