// lib/entitlements/cache.ts
// In-process TTL + LRU cache (docs/ARCHITECTURE.md P2.2.4): 30 s, 5,000 entries. Writers call `invalidate*` so the
// node that made a change sees it at once; other processes pick it up within the TTL.

import type { PlanTemplateSeed } from "@/lib/models/plan.model";
import type { FirmEntitlementSource } from "./resolver";

export const CACHE_TTL_MS = 30_000;
export const CACHE_MAX_ENTRIES = 5_000;

export class TtlCache<V> {
    private readonly entries = new Map<string, { value: V; loadedAt: number }>();

    constructor(
        private readonly ttlMs: number = CACHE_TTL_MS,
        private readonly maxEntries: number = CACHE_MAX_ENTRIES,
        private readonly clock: () => number = Date.now,
    ) {}

    get(key: string): V | undefined {
        const entry = this.entries.get(key);
        if (!entry) return undefined;
        if (this.clock() - entry.loadedAt >= this.ttlMs) {
            this.entries.delete(key);
            return undefined;
        }
        // Re-insert so the least recently used entry is always the first one.
        this.entries.delete(key);
        this.entries.set(key, entry);
        return entry.value;
    }

    set(key: string, value: V): void {
        this.entries.delete(key);
        this.entries.set(key, { value, loadedAt: this.clock() });
        if (this.entries.size > this.maxEntries) {
            this.entries.delete(this.entries.keys().next().value as string);
        }
    }

    delete(key: string): void {
        this.entries.delete(key);
    }

    clear(): void {
        this.entries.clear();
    }

    get size(): number {
        return this.entries.size;
    }
}

/** Raw firm data and templates are cached, never the access state: that is computed on every request from the dates. */
export const firmCache = new TtlCache<FirmEntitlementSource>();
export const templateCache = new TtlCache<PlanTemplateSeed>();

/** Call after any write that changes a firm's entitlements or expiry. */
export function invalidateFirm(firmId: string): void {
    firmCache.delete(firmId);
}

/** Call after a template write. Firms keep their cached copy for up to the TTL unless invalidated too. */
export function invalidateTemplates(): void {
    templateCache.clear();
}

export function invalidateAll(): void {
    firmCache.clear();
    templateCache.clear();
}
