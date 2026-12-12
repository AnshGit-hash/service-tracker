/**
 * SaaS -> lifetime hand-over, step 2: import an export into a fresh lifetime install (docs/ARCHITECTURE.md P2.14, PRD US-019).
 * Run inside the new install (its own MongoDB and storage environment), after setup wizard steps 1-4 (license, domain, owner, firm).
 *
 *   npx tsx scripts/lic/import-firm.ts --from <dir> --db <database> [--uri <mongodb uri>]                 dry run (default)
 *   npx tsx scripts/lic/import-firm.ts --from <dir> --db <database> [--uri <mongodb uri>] --execute [--yes] writes
 *
 * `--db` is required and must be the database this install runs on; the host and database are printed and the operator must type
 * the database name to continue, unless `--yes` is given. The dry run checks the export (checksums, counts) and the target and
 * prints the plan; it writes nothing. With --execute: files are copied to this install's storage under the wizard firm's folder,
 * documents are inserted with their `_id`s kept and the exported firm id mapped onto the wizard-created firm, storage links are
 * rewritten, and the counts are compared with the manifest (any difference undoes the import).
 *
 * Refuses unless this is a single-firm install (SMARTCARE_EDITION=single-firm, no override) with a wizard-created firm that holds
 * nothing but that firm and the owner. `--force` overrides the "holds nothing" check only; it never allows writing into the storage
 * the export came from. The staff, product and branch counts must fit the installed license (`--over-limits` skips that check).
 * Customers come without passwords and reset them (Forgot password); staff keep their passwords.
 *
 *   npx tsx scripts/lic/import-firm.ts --undo <importId> --db <database> [--uri ...] [--execute]   removes an unfinished import
 *
 * An import writes a `firmImports` record with status "running" first and logs every batch before writing it. If a run is killed or
 * its rollback fails, `--undo <importId>` deletes exactly the documents and copied files it logged (a finished import is refused).
 * Exit codes: 0 = success (a dry run is 0 too); 3 = refused before any write, or failed and rolled back cleanly (nothing left behind);
 * 2 = anything that may have left partial state (interrupted run, failed rollback, an --undo needed, or an unexpected error).
 * `smartcare import` restarts the app only on 0 or 3.
 * A running import stamps its record every 10 seconds; `--undo` refuses one stamped in the last 2 minutes (it may still be running)
 * unless `--force-undo` is given. Only one import can run at a time. A firm field is restored only if it still holds what the import wrote.
 */
import path from "node:path";
import readline from "node:readline/promises";
import { MongoClient } from "mongodb";

export interface ImportArgs {
    from?: string;
    undo?: string;
    db?: string;
    uri?: string;
    execute: boolean;
    yes: boolean;
    force: boolean;
    overLimits: boolean;
    forceUndo: boolean;
}

/** `--dry-run` is accepted and is the default. `--execute` is the only way to write; both together are refused. */
export function parseArgs(argv: string[]): ImportArgs {
    const args: ImportArgs = { execute: false, yes: false, force: false, overLimits: false, forceUndo: false };
    let dryRun = false;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            const next = argv[++i];
            if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value.`);
            return next;
        };
        if (arg === "--from") args.from = value();
        else if (arg === "--undo") args.undo = value();
        else if (arg === "--over-limits") args.overLimits = true;
        else if (arg === "--force-undo") args.forceUndo = true;
        else if (arg === "--db") args.db = value();
        else if (arg === "--uri") args.uri = value();
        else if (arg === "--execute") args.execute = true;
        else if (arg === "--dry-run") dryRun = true;
        else if (arg === "--yes") args.yes = true;
        else if (arg === "--force") args.force = true;
        else throw new Error(`Unknown option ${arg}.`);
    }
    if (dryRun && args.execute) throw new Error("--dry-run and --execute cannot be used together.");
    return args;
}

/** Exit codes. `smartcare import` restarts the app only on 0 or 3. */
export const EXIT_OK = 0;
export const EXIT_PARTIAL = 2; // may have left partial state: an interrupted run, a failed rollback, an undo needed (or an unexpected error)
export const EXIT_NOTHING_LEFT = 3; // refused before any write, or failed and rolled back cleanly

/** A refusal before anything was written (bad arguments, declined confirmation, no connection, no license). */
class NothingWritten extends Error {}

/** Host and database for the operator to check, without credentials. */
export function describeTarget(uri: string, db: string): string {
    const hosts = uri.replace(/^mongodb(\+srv)?:\/\//, "").replace(/^[^@/]*@/, "").split(/[/?]/)[0];
    return `host=${hosts} db=${db}`;
}

async function confirmTarget(target: string, db: string, yes: boolean): Promise<void> {
    if (yes) return;
    if (!process.stdin.isTTY) throw new Error("Confirmation needed: run in a terminal, or pass --yes.");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Writing to ${target}. Type the database name (${db}) to continue: `);
    rl.close();
    if (answer.trim() !== db) throw new Error("Not confirmed. Nothing was changed.");
}

/** The installed license's counted limits, read without writing anything. Refuses when no valid license is installed. */
async function installedLimits(): Promise<Record<string, number | null>> {
    const { defaultLicenseSource } = await import("../../lib/license/source");
    const { computeLicenseState } = await import("../../lib/license/state");
    const state = computeLicenseState(await defaultLicenseSource().load(), new Date(), process.env.APP_PUBLIC_URL);
    if (state.kind !== "active") throw new Error("No valid license is installed, so the limits cannot be checked. Finish wizard step 1, or pass --over-limits.");
    const { employees, engineers, products, branches } = state.license.limits;
    return { employees, engineers, products, branches };
}

export async function main(argv: string[]): Promise<number> {
    try {
        return await run(argv);
    } catch (error) {
        if (!(error instanceof NothingWritten)) throw error;
        console.error(`Refusing to run: ${error.message}`);
        return EXIT_NOTHING_LEFT;
    }
}

async function run(argv: string[]): Promise<number> {
    let args: ImportArgs;
    try {
        args = parseArgs(argv);
    } catch (error) {
        throw new NothingWritten(error instanceof Error ? error.message : String(error));
    }
    if (!args.from && !args.undo) throw new NothingWritten("--from <export folder> (or --undo <importId>) is required.");
    if (args.from && args.undo) throw new NothingWritten("--from and --undo cannot be used together.");
    if (!args.db) throw new NothingWritten("--db <database> is required (there is no default).");
    const uri = args.uri ?? process.env.MONGODB_URI;
    if (!uri) throw new NothingWritten("Give --uri or set MONGODB_URI.");

    process.env.MONGODB_URI = uri;
    process.env.MONGODB_DB = args.db;
    const { TransferRefused, importFirm, leftNothingBehind, minioStorage, undoImport } = await import("../../lib/services/firmTransfer.service");
    const { getStorageConfig } = await import("../../lib/storage/config");
    const storage = getStorageConfig();
    const target = `${describeTarget(uri, args.db)} storage=${storage.publicBase}`;
    console.log(`Mode: ${args.execute ? "EXECUTE (writes)" : "dry run (no writes)"}\nTarget: ${target}`);
    if (args.execute) await confirmTarget(target, args.db, args.yes).catch((error: Error) => { throw new NothingWritten(error.message); });

    const client = await MongoClient.connect(uri).catch((error: Error) => { throw new NothingWritten(`cannot connect to the database: ${error.message}`); });
    try {
        if (args.undo) {
            const undone = await undoImport({ db: client.db(args.db), expectedDb: args.db, storage: minioStorage(), importId: args.undo, execute: args.execute, forceUndo: args.forceUndo });
            console.log(`${undone.executed ? "Removed" : "Would remove"} ${undone.documents} document(s) and ${undone.files} file(s) of import ${undone.importId}.`);
            if (!undone.executed) console.log("Dry run: nothing was removed. Add --execute to undo.");
            return EXIT_OK;
        }
        const limits = args.overLimits ? undefined : await installedLimits().catch((error: Error) => { throw new NothingWritten(error.message); });
        const report = await importFirm({ db: client.db(args.db), expectedDb: args.db, storage: minioStorage(), dir: path.resolve(args.from!), targetBase: storage.publicBase, execute: args.execute, force: args.force, limits });
        console.log(`Firm: exported firm mapped onto ${report.targetFirmId}`);
        console.log(`${"collection".padEnd(26)}${"manifest".padStart(9)}${"imported".padStart(10)}${"in db".padStart(8)}  ok`);
        for (const row of report.rows) console.log(`${row.collection.padEnd(26)}${String(row.manifest).padStart(9)}${String(row.imported).padStart(10)}${String(row.found ?? "-").padStart(8)}  ${row.ok ? "yes" : "NO"}`);
        console.log(`Files: ${report.files.copied}/${report.files.planned} copied; ${report.notIncludedFiles} listed in the export but not included. Links rewritten: ${report.urls.rewritten}; left as they were: ${report.urls.leftAsIs}.`);
        console.log(args.execute ? "Import complete. Counts equal the export manifest.\nThe export folder holds password hashes and personal data: DELETE it (and every copy) now that the import is verified." : "Dry run: nothing was written. Add --execute to import.");
    } catch (error) {
        if (error instanceof TransferRefused) {
            for (const problem of error.problems) console.error(`  - ${problem}`);
            console.error("The import did not run, or was undone. Nothing is left behind (exit 3).");
            return EXIT_NOTHING_LEFT;
        }
        if (leftNothingBehind(error)) {
            console.error(`${error instanceof Error ? error.message : error}\nThe import failed and was rolled back cleanly. Nothing is left behind (exit 3).`);
            return EXIT_NOTHING_LEFT;
        }
        throw error; // may have left partial state: exit 2 (the message names --undo when a rollback failed)
    } finally {
        await client.close();
    }
    return EXIT_OK;
}

if (path.basename(process.argv[1] ?? "") === "import-firm.ts") {
    main(process.argv.slice(2)).then(
        (code) => process.exit(code),
        (error) => {
            console.error(`Refusing to run: ${error instanceof Error ? error.message : error}`);
            process.exit(EXIT_PARTIAL);
        },
    );
}
