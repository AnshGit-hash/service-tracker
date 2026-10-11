/**
 * Local-only: fills each firm's own placeholder list (firms.anchorPlaceholderSerials) from a JSON file kept OUTSIDE the repo.
 * The values can contain a person's or shop's name, so the file is never committed and production is filled through the
 * firm-admin screen (PUT /api/firm-admin/serial-anchors/placeholders) after the code deploy.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27018/?replicaSet=rs0 MONGODB_DB=st_dryrun_20261010 \
 *     npx tsx scripts/seed-placeholder-lists.ts --file=/path/outside/repo/placeholders.json --confirm=st_dryrun_20261010
 *   ... add --apply to write (default: shows what would change)
 *
 * File: { "<firmId>": ["VALUE", ...], ... } (replaces that firm's list; same rules as the screen: at most 500 values of 1-64 characters).
 * Refuses a non-local MongoDB host, a wrong --confirm and a file inside the repository.
 */
import fs from "node:fs";
import path from "node:path";
import { ObjectId } from "mongodb";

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
    if (!hosts.length || !hosts.every((h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h))) fail("this script only works on a local MongoDB host.");
    const file = get("file");
    if (!file) fail("pass --file=<json file outside the repository>.");
    const resolved = path.resolve(file);
    const repo = path.resolve(__dirname, "..");
    if (resolved === repo || resolved.startsWith(repo + path.sep)) fail("the list file must be kept outside the repository.");

    const data = JSON.parse(fs.readFileSync(resolved, "utf8")) as Record<string, unknown>;
    const { setPlaceholderList, getPlaceholderList, cleanPlaceholderValues } = await import("../lib/services/serialAnchor.service");
    const { client } = await (await import("../lib/mongodb")).connectToDatabase();
    try {
        for (const [firmId, values] of Object.entries(data)) {
            if (!ObjectId.isValid(firmId)) fail(`"${firmId}" is not a firm id.`);
            const clean = cleanPlaceholderValues(values);
            const current = (await getPlaceholderList(firmId)).values;
            console.log(`firm ${firmId}: ${current.length} entries now, ${clean.length} in the file${apply ? "" : " (dry run)"}`);
            if (apply) console.log(`  written: ${(await setPlaceholderList({ firmId, values: clean, actorId: "seed-script" })).inertAnchors} existing anchors are now inert`);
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
