// lib/migrations/types.ts
import type { Db } from "mongodb";

/**
 * One schema step (docs/ARCHITECTURE.md P2.13.2). Rules every migration follows:
 * - additive only: add a field, an index or a collection, backfill a default. Never drop, rename or rewrite data in place, so the
 *   previous image still runs against the migrated database if a rollback keeps the data;
 * - idempotent: running it twice leaves the same result, because the runner records it only after `up` returns, so a crash between
 *   the two makes it run again;
 * - never touches the SaaS database: migrations run at boot of the single-firm edition only.
 */
export interface Migration {
    /** `NNNN-short-name`, four digits, strictly increasing across the list. Never change or reuse an id once released. */
    id: string;
    description: string;
    up(db: Db): Promise<void>;
}

/** What is written to `schemaMigrations` for each applied migration (`_id` is the migration id). */
export interface MigrationRecord {
    _id: string;
    description: string;
    appliedAt: Date;
    appVersion: string;
    durationMs: number;
}

/** A migration (or the lock around it) failed. Boot must stop: the message is written to the log as it is. */
export class MigrationError extends Error {
    constructor(
        message: string,
        readonly migrationId: string | null = null,
        options?: { cause?: unknown },
    ) {
        super(message, options);
        this.name = "MigrationError";
    }
}
