// lib/migrations/0001-baseline.ts
import type { Migration } from "./types";

/**
 * The anchor of the migration history: a database created by this release (or one that already matches it) is at schema 1. It
 * changes nothing, so the first package can be installed over an empty database or over data imported from SaaS (P2.14).
 */
export const baseline: Migration = {
    id: "0001-baseline",
    description: "Schema baseline of the first single-firm package",
    async up() {
        // nothing to change
    },
};
