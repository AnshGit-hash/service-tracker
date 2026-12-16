/**
 * SaaS -> lifetime hand-over, step 1: export one firm (docs/ARCHITECTURE.md P2.14, PRD US-019). Run on the SaaS server.
 * STRICTLY READ-ONLY on SaaS: the database is reached only through find/findOne/count and storage only through stat/read.
 *
 *   npx tsx scripts/lic/export-firm.ts --firm <firmId> --db <database> --out <dir> [--uri <mongodb uri>]             dry run (default)
 *   npx tsx scripts/lic/export-firm.ts --firm <firmId> --db <database> --out <dir> [--uri <mongodb uri>] --execute   writes <dir>
 *
 * `--db` is required (there is no default); the connection string comes from `--uri` or MONGODB_URI, storage settings from the
 * server's own environment (STORAGE_BUCKET, MINIO_*). The dry run reads everything and prints the counts that the real run will
 * write; it creates nothing. The only thing written, with --execute, is the new or empty folder given as `--out`.
 *
 * Carried: the firm, its 20 firm-scoped collections, staff users WITH their password hashes, only the customer accounts the firm has a
 * real tie to (its records reference the account by id, or it has a repair record for the phone; a phone only in its contacts does not
 * count) with name, phone, email, status only (no password, address or pincode; they must reset), the firm's counters,
 * and the stored files its data links to. The folder holds password hashes and personal data: it is created private (0700/0600).
 * Not carried: service-center accounts, notifications, audit, OTPs, tokens, API secrets, other firms' data.
 */
import path from "node:path";
import { MongoClient } from "mongodb";

export interface ExportArgs {
    firm?: string;
    db?: string;
    uri?: string;
    out?: string;
    execute: boolean;
}

/** `--dry-run` is accepted and is the default. `--execute` is the only way to write; both together are refused. */
export function parseArgs(argv: string[]): ExportArgs {
    const args: ExportArgs = { execute: false };
    let dryRun = false;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            const next = argv[++i];
            if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value.`);
            return next;
        };
        if (arg === "--firm") args.firm = value();
        else if (arg === "--db") args.db = value();
        else if (arg === "--uri") args.uri = value();
        else if (arg === "--out") args.out = value();
        else if (arg === "--execute") args.execute = true;
        else if (arg === "--dry-run") dryRun = true;
        else throw new Error(`Unknown option ${arg}.`);
    }
    if (dryRun && args.execute) throw new Error("--dry-run and --execute cannot be used together.");
    return args;
}

export async function main(argv: string[]): Promise<number> {
    const args = parseArgs(argv);
    if (!args.firm) throw new Error("--firm <firmId> is required.");
    if (!args.db) throw new Error("--db <database> is required (there is no default).");
    if (!args.out) throw new Error("--out <dir> is required.");
    const uri = args.uri ?? process.env.MONGODB_URI;
    if (!uri) throw new Error("Give --uri or set MONGODB_URI.");
    const outDir = path.resolve(args.out);

    // The services read these at import, so they are set (to the same database) before they are loaded.
    process.env.MONGODB_URI = uri;
    process.env.MONGODB_DB = args.db;
    const { assertFreshOutDir, exportFirm, minioStorage } = await import("../../lib/services/firmTransfer.service");
    const { getStorageConfig } = await import("../../lib/storage/config");
    if (args.execute) await assertFreshOutDir(outDir);

    const storage = getStorageConfig();
    console.log(`Mode: ${args.execute ? `EXECUTE (writes only to ${outDir})` : "dry run (writes nothing)"}\nSource (read-only): db=${args.db} storage=${storage.publicBase}`);
    const client = await MongoClient.connect(uri);
    try {
        const { manifest, files } = await exportFirm({ db: client.db(args.db), storage: minioStorage(), firmId: args.firm, outDir: args.execute ? outDir : null, storageBases: storage.acceptedBases });
        console.log(JSON.stringify({ firm: manifest.source.firmName, collections: manifest.collections, skipped: manifest.skipped, files: manifest.files }, null, 2));
        const c = manifest.customers;
        if (c) console.log(`Customers: ${c.moved} account(s) move (${c.byReference} referenced by id, ${c.byRepairPhone} through a repair for their phone); ${c.repairPhonesWithoutAccount} phone(s) with a repair have no SmartCare account. Other customers sign up again with the same phone and their history reappears.`);
        for (const file of files.filter((f) => !f.included).slice(0, 20)) console.log(`  file left out: ${file.key} (${file.reason})`);
        console.log(args.execute ? `Export written to ${outDir}. Next: run import-firm.ts on the new install.\nThis folder holds password hashes and personal data. Move it only over a private channel and DELETE it (and every copy) once the import is verified.` : "Dry run: nothing was written. Add --execute to export.");
    } finally {
        await client.close();
    }
    return 0;
}

if (path.basename(process.argv[1] ?? "") === "export-firm.ts") {
    main(process.argv.slice(2)).then(
        (code) => process.exit(code),
        (error) => {
            console.error(`Refusing to run: ${error instanceof Error ? error.message : error}`);
            process.exit(2);
        },
    );
}
