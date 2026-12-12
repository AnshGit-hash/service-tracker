// lib/migrations/index.ts
// The ordered list of schema migrations and the boot entry point (docs/ARCHITECTURE.md P2.13.2). Add new migrations at the END.

import { connectToDatabase } from "@/lib/mongodb";
import { appVersion } from "@/lib/version";
import { baseline } from "./0001-baseline";
import { runMigrations, type MigrationRunResult } from "./runner";
import { MigrationError, type Migration } from "./types";

export const MIGRATIONS: readonly Migration[] = [baseline];

export { MigrationError };
export type { Migration } from "./types";

export class DatabaseUnreachableError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "DatabaseUnreachableError";
    }
}

export interface BootOptions {
    /** How long to keep trying to reach the database. Default 2 minutes. */
    waitMs?: number;
    /** First pause between attempts; doubles up to 10 s. Default 2 s. */
    pauseMs?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * After a host reboot the app often starts before MongoDB is ready. Keeps trying (backoff, bounded) and returns the database, or
 * throws `DatabaseUnreachableError`. Nothing has been changed at that point, so this is never a "restore the backup" case.
 */
async function connectWithRetry(options: BootOptions) {
    const deadline = Date.now() + (options.waitMs ?? 120_000);
    let pause = options.pauseMs ?? 2000;
    for (let attempt = 1; ; attempt++) {
        try {
            const { db } = await connectToDatabase();
            await db.command({ ping: 1 });
            return db;
        } catch (error) {
            if (Date.now() + pause >= deadline) throw new DatabaseUnreachableError(`The database is not reachable (${error instanceof Error ? error.message : "unknown error"}).`, { cause: error });
            console.warn(`[migrations] database not reachable yet (attempt ${attempt}), retrying in ${Math.round(pause / 1000)}s`);
            await sleep(pause);
            pause = Math.min(pause * 2, 10_000);
        }
    }
}

/**
 * Applies every pending migration under the lock, before the app serves anything. Throws `MigrationError` when one fails and
 * `DatabaseUnreachableError` when the database never answers; the caller (instrumentation) must then stop the boot.
 */
export async function runBootMigrations(options: BootOptions = {}): Promise<MigrationRunResult> {
    const db = await connectWithRetry(options);
    return runMigrations(db, MIGRATIONS, { appVersion: appVersion() });
}

/**
 * The boot step. A failure must not leave a half-upgraded app serving traffic: log it plainly and exit non-zero, so the container
 * never becomes healthy and `smartcare upgrade` can roll back (P2.13.2). The "restore the backup" advice is printed only when a
 * migration step actually started (`MigrationError` with a `migrationId`): an unreachable database or a busy lock changed nothing.
 * `exit` is injectable for tests.
 */
export async function migrateAtBoot(run: () => Promise<MigrationRunResult> = runBootMigrations, exit: (code: number) => never = process.exit): Promise<void> {
    try {
        const result = await run();
        if (result.applied.length > 0) console.log(`[migrations] applied ${result.applied.length}: ${result.applied.join(", ")}`);
    } catch (error) {
        const reason = error instanceof Error ? error.message : "unknown error";
        console.error(`[migrations] STARTUP STOPPED: ${reason}`);
        if (error instanceof DatabaseUnreachableError) {
            console.error("[migrations] The database is not reachable, so nothing was changed. Check that MongoDB is running and that MONGODB_URI is correct, then start again.");
        } else if (error instanceof MigrationError && error.migrationId) {
            console.error("[migrations] The database may be partly upgraded. Restore the backup taken before the upgrade (smartcare restore) and start the previous version, or contact your provider.");
        } else {
            console.error("[migrations] No migration step had started, so no data was changed. Fix the cause above and start again.");
        }
        exit(1);
    }
}
