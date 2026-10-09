/**
 * Indexes used by the security hardening (rate limiting, phone-change OTPs, public RMA tracking).
 * The app creates the TTL indexes lazily on first use, so running this is optional; it just avoids a slow
 * first request and lets you check the result. Safe to re-run: creating an index that already exists is a no-op.
 *
 *   rateLimits.expiresAt            TTL 0   counters for login / OTP / lookup limits delete themselves
 *   phoneChangeOtps.createdAt       TTL 600 codes for changing the phone number
 *   serviceRequests.rmaCode         plain   public tracking looks requests up by code
 *
 * Usage:
 *   node scripts/ensure-security-indexes.js              # dry-run (lists what it would create, writes nothing)
 *   node scripts/ensure-security-indexes.js --execute    # create them
 */

const path = require("path");
const { MongoClient } = require("mongodb");

require("dotenv").config({ path: path.resolve(process.cwd(), ".env.local") });
require("dotenv").config({ path: path.resolve(process.cwd(), ".env") });

const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB;

const INDEXES = [
  { collection: "rateLimits", keys: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  { collection: "phoneChangeOtps", keys: { createdAt: 1 }, options: { expireAfterSeconds: 600 } },
  { collection: "serviceRequests", keys: { rmaCode: 1 }, options: {} },
];

async function main() {
  const execute = process.argv.includes("--execute");
  if (!MONGODB_URI || !MONGODB_DB) {
    console.error("Set MONGODB_URI and MONGODB_DB (in .env.local or the environment) first.");
    process.exit(1);
  }

  const client = await MongoClient.connect(MONGODB_URI);
  try {
    const db = client.db(MONGODB_DB);
    console.log(`${execute ? "EXECUTE" : "DRY-RUN"} against database "${MONGODB_DB}"`);
    for (const { collection, keys, options } of INDEXES) {
      const label = `${collection} ${JSON.stringify(keys)} ${JSON.stringify(options)}`;
      if (!execute) {
        console.log(`would create: ${label}`);
        continue;
      }
      await db.collection(collection).createIndex(keys, options);
      console.log(`ensured: ${label}`);
    }
    const pending = await db.collection("users").countDocuments({ status: "pending" });
    console.log(`users waiting for approval: ${pending}`);
    if (!execute) console.log("Dry-run only. Re-run with --execute to apply.");
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
