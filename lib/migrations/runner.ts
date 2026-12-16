// lib/migrations/runner.ts
// Runs pending migrations in order, once, under a lock in the database so that two app containers starting together cannot both
// apply them. Applied migrations are recorded in `schemaMigrations`. Docs: docs/ARCHITECTURE.md P2.13.2.

import { randomUUID } from "node:crypto";
import type { Collection, Db } from "mongodb";
import { MigrationError, type Migration, type MigrationRecord } from "./types";

const RECORDS = "schemaMigrations";
const LOCK = "migrationLock";
const LOCK_ID = "boot";
const ID_FORMAT = /^\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface LockDocument {
    _id: string;
    owner: string;
    acquiredAt: Date;
    expiresAt: Date;
}

export interface MigrationRunOptions {
    appVersion: string;
    /**
     * How long a lock is valid without renewal. Default 60 seconds. A timer renews it every third of that WHILE a step runs, so a long
     * step never loses the lock, and after a crash the restarted app waits at most this long (not the length of the longest step).
     */
    leaseMs?: number;
    /** How long to wait for another instance's run to finish. Default 20 minutes. */
    waitMs?: number;
    pollMs?: number;
    log?: (message: string) => void;
}

export interface MigrationRunResult {
    applied: string[];
    /** Applied earlier (already in `schemaMigrations`). */
    alreadyApplied: string[];
}

/** Throws when ids are malformed, repeated or not strictly increasing: the order IS the id order. */
export function validateMigrations(migrations: readonly Migration[]): void {
    let previous = "";
    for (const migration of migrations) {
        if (!ID_FORMAT.test(migration.id)) throw new MigrationError(`Migration id "${migration.id}" must look like 0001-short-name.`, migration.id);
        if (migration.id <= previous) throw new MigrationError(`Migration "${migration.id}" is not after "${previous}": ids must be unique and strictly increasing.`, migration.id);
        previous = migration.id;
    }
}

const records = (db: Db): Collection<MigrationRecord> => db.collection<MigrationRecord>(RECORDS);

async function appliedIds(db: Db): Promise<Set<string>> {
    const rows = await records(db).find({}, { projection: { _id: 1 } }).toArray();
    return new Set(rows.map((row) => row._id));
}

function isDuplicate(error: unknown): boolean {
    return (error as { code?: number } | null)?.code === 11000;
}

/** Takes the lock if it is free or its lease ran out. `false` means another run holds it. */
async function tryAcquire(db: Db, owner: string, leaseMs: number): Promise<boolean> {
    const now = new Date();
    try {
        await db.collection<LockDocument>(LOCK).updateOne(
            { _id: LOCK_ID, expiresAt: { $lt: now } },
            { $set: { owner, acquiredAt: now, expiresAt: new Date(now.getTime() + leaseMs) } },
            { upsert: true },
        );
        return true;
    } catch (error) {
        // The filter did not match the live lock, so the upsert tried to insert a second `boot` document.
        if (isDuplicate(error)) return false;
        throw error;
    }
}

async function renew(db: Db, owner: string, leaseMs: number): Promise<void> {
    const result = await db.collection<LockDocument>(LOCK).updateOne({ _id: LOCK_ID, owner }, { $set: { expiresAt: new Date(Date.now() + leaseMs) } });
    if (result.matchedCount !== 1) throw new MigrationError("The migration lock was lost (it expired or was taken by another instance). Stopping so nothing runs twice.");
}

/**
 * Renews the lock every third of the lease until stopped. A failed renewal (lock taken over or database gone) is remembered, because a
 * running `up` cannot be interrupted: the runner checks `lost()` when the step returns and refuses to record it.
 */
function startHeartbeat(db: Db, owner: string, leaseMs: number): { stop(): void; lost(): boolean } {
    let lost = false;
    const timer = setInterval(() => {
        renew(db, owner, leaseMs).catch(() => {
            lost = true;
        });
    }, Math.max(10, Math.floor(leaseMs / 3)));
    timer.unref();
    return { stop: () => clearInterval(timer), lost: () => lost };
}

async function release(db: Db, owner: string): Promise<void> {
    await db.collection<LockDocument>(LOCK).deleteOne({ _id: LOCK_ID, owner });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function acquireOrWait(db: Db, owner: string, options: Required<Pick<MigrationRunOptions, "leaseMs" | "waitMs" | "pollMs">>): Promise<void> {
    const deadline = Date.now() + options.waitMs;
    while (!(await tryAcquire(db, owner, options.leaseMs))) {
        if (Date.now() >= deadline) throw new MigrationError("Another instance has held the migration lock for too long. Check that the other container is running, then start again.");
        await sleep(options.pollMs);
    }
}

async function record(db: Db, migration: Migration, appVersion: string, started: number): Promise<void> {
    const entry: MigrationRecord = { _id: migration.id, description: migration.description, appliedAt: new Date(), appVersion, durationMs: Date.now() - started };
    await records(db).updateOne({ _id: migration.id }, { $setOnInsert: entry }, { upsert: true });
}

/**
 * Applies the migrations not yet recorded, in order. With nothing pending it returns without taking the lock. A migration that
 * throws stops the run: it is not recorded, later ones are not tried, and a `MigrationError` names it. Records that this list does
 * not know (the database was migrated by a newer build) are logged and ignored: migrations are additive, so this build still runs.
 */
export async function runMigrations(db: Db, migrations: readonly Migration[], options: MigrationRunOptions): Promise<MigrationRunResult> {
    validateMigrations(migrations);
    const log = options.log ?? ((message: string) => console.log(message));
    const lock = { leaseMs: options.leaseMs ?? 60_000, waitMs: options.waitMs ?? 20 * 60_000, pollMs: options.pollMs ?? 1000 };

    const known = new Set(migrations.map((m) => m.id));
    let done = await appliedIds(db);
    const pendingNow = () => migrations.filter((m) => !done.has(m.id));
    const newer = [...done].filter((id) => !known.has(id));
    if (newer.length > 0) log(`[migrations] warning: the database has migrations this build does not know (${newer.join(", ")}). It was upgraded by a newer version; continuing.`);
    if (pendingNow().length === 0) return { applied: [], alreadyApplied: [...done].filter((id) => known.has(id)) };

    const owner = randomUUID();
    await acquireOrWait(db, owner, lock);
    const applied: string[] = [];
    try {
        done = await appliedIds(db); // another instance may have finished while this one waited
        for (const migration of pendingNow()) {
            await renew(db, owner, lock.leaseMs);
            const started = Date.now();
            log(`[migrations] applying ${migration.id}: ${migration.description}`);
            const heartbeat = startHeartbeat(db, owner, lock.leaseMs);
            try {
                await migration.up(db);
                if (heartbeat.lost()) throw new MigrationError(`The migration lock was lost while ${migration.id} ran (another instance may have taken over). Stopping so nothing runs twice.`, migration.id);
                await record(db, migration, options.appVersion, started);
            } catch (error) {
                if (error instanceof MigrationError) throw error;
                const reason = error instanceof Error ? error.message : "unknown error";
                throw new MigrationError(`Migration ${migration.id} failed: ${reason}`, migration.id, { cause: error });
            } finally {
                heartbeat.stop();
            }
            applied.push(migration.id);
        }
    } finally {
        await release(db, owner).catch(() => undefined);
    }
    return { applied, alreadyApplied: [...done].filter((id) => known.has(id)) };
}
