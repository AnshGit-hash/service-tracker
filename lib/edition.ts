// lib/edition.ts
// Which build this is (docs/ARCHITECTURE.md P2.9.1). `process.env.SMARTCARE_EDITION` is written literally so next.config.mjs can
// inline it at build time: in a single-firm bundle the value is then a constant that a runtime `.env` cannot change.
// SaaS is the default, and anything other than "single-firm" is SaaS.

import type { Edition } from "@/lib/modules/registry";

/** The edition fixed when this module was loaded (inlined in a production build). */
export const EDITION: Edition = process.env.SMARTCARE_EDITION === "single-firm" ? "single-firm" : "saas";

/**
 * The edition on this call. Same value as `EDITION` in a build (both are inlined); in tests and `next dev` it follows the
 * environment, so a test can switch edition without reloading modules.
 */
export function edition(): Edition {
    return process.env.SMARTCARE_EDITION === "single-firm" ? "single-firm" : "saas";
}

export function isSaas(): boolean {
    return edition() === "saas";
}

export function isSingleFirm(): boolean {
    return edition() === "single-firm";
}
