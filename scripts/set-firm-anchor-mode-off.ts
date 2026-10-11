/**
 * Local-only: switches serial purchase-date anchoring OFF for given firms (firms.serialAnchorMode = "off"), the per-firm
 * override that beats SERIAL_ANCHOR_MODE in every flow. Used for firms that must never be anchored (a separate firm, test data).
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27018/?replicaSet=rs0 MONGODB_DB=st_dryrun_20261010 \
 *     npx tsx scripts/set-firm-anchor-mode-off.ts --firms=<id,id> --confirm=st_dryrun_20261010
 *   ... add --apply to write (default: shows what would change)
 *
 * Refuses a wrong --confirm and a non-local MongoDB host unless --allow-remote. It is run against production only at
 * Gate 1, with the Founder's approval. Only the firms named are touched; an unknown id is reported and skipped.
 */
import { MongoClient, ObjectId } from "mongodb";

function fail(message: string): never {
    console.error(`Refusing to run: ${message}`);
    process.exit(2);
}

async function main() {
    const argv = process.argv.slice(2);
    const get = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
    const apply = argv.includes("--apply");
    const uri = process.env.MONGODB_URI;
    const dbName = process.env.MONGODB_DB;
    if (!uri || !dbName) fail("set MONGODB_URI and MONGODB_DB in the environment.");
    if (get("confirm") !== dbName) fail(`add --confirm=${dbName} to confirm which database this is run against.`);
    const hosts = (uri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/)?.[1] ?? "").split(",");
    const local = hosts.length > 0 && hosts.every((h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h));
    if (!local && !argv.includes("--allow-remote")) fail("the MongoDB host is not local; pass --allow-remote if this is intended.");
    const ids = (get("firms") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
    if (!ids.length) fail("pass --firms=<firmId,firmId>.");
    if (ids.some((id) => !ObjectId.isValid(id))) fail("--firms must be a comma-separated list of firm ids.");

    const client = await MongoClient.connect(uri);
    try {
        const firms = client.db(dbName).collection("firms");
        for (const id of [...new Set(ids)]) {
            const _id = new ObjectId(id);
            const firm = await firms.findOne({ _id }, { projection: { serialAnchorMode: 1 } });
            if (!firm) {
                console.log(`firm ${id}: not found, skipped`);
                continue;
            }
            console.log(`firm ${id}: serialAnchorMode ${firm.serialAnchorMode ?? "(not set)"} -> off${apply ? "" : " (dry run)"}`);
            if (apply) await firms.updateOne({ _id }, { $set: { serialAnchorMode: "off" } });
        }
        if (!apply) console.log("Nothing written. Add --apply to write.");
    } finally {
        await client.close();
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
