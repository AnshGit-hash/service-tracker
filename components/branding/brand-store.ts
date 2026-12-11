// components/branding/brand-store.ts
// The web's view of "who is this install": the firm's name and logo, and whether "Powered by SmartCare" shows (PRD Q9).
//  - SaaS: fixed constants, nothing is fetched, so every screen reads exactly as before.
//  - single-firm: GET /api/instance (public, docs/API.md L4) once per page load, cached in localStorage so the next load does not
//    flash the product name. `poweredBy` is false only when the license has `whiteLabel`.
// A tiny external store (no React) so non-React code, such as the Excel exports, can read the name too.

import { isSingleFirm } from "@/lib/edition";

export const PRODUCT_NAME = "SmartCare";
/** Name used in Excel titles in SaaS (`lib/branding.ts` PLATFORM_NAME). Kept as is so SaaS workbooks do not change. */
export const PRODUCT_NAME_SPACED = "Smart Care";
export const PRODUCT_LOGO = "/logo.png";
export const POWERED_BY_TEXT = "Powered by SmartCare";
const CACHE_KEY = "sc_brand_v1";

export interface FirmContact { email?: string; phone?: string; address?: string }

export interface BrandSnapshot {
    singleFirm: boolean;
    /** Firm name in single-firm, "SmartCare" in SaaS. */
    name: string;
    /** Firm logo URL, or null when the firm has none (SaaS: null; the web header never had a logo). */
    logoUrl: string | null;
    /** Show the small "Powered by SmartCare" mark. SaaS: false (the screens already are SmartCare). */
    poweredBy: boolean;
    contact: FirmContact;
    /** The instance has answered (or this is SaaS). */
    loaded: boolean;
}

export interface InstanceBody {
    firmName?: unknown;
    logoUrl?: unknown;
    poweredBy?: unknown;
    contact?: unknown;
}

const SAAS: BrandSnapshot = { singleFirm: false, name: PRODUCT_NAME, logoUrl: null, poweredBy: false, contact: {}, loaded: true };

/** Pure: what `/api/instance` says -> the snapshot. A missing or odd field falls back to the product's own. */
export function snapshotFromInstance(body: InstanceBody | null | undefined, singleFirm: boolean): BrandSnapshot {
    if (!singleFirm) return SAAS;
    const b = body ?? {};
    const name = typeof b.firmName === "string" && b.firmName.trim() ? b.firmName.trim() : PRODUCT_NAME;
    const logo = typeof b.logoUrl === "string" && b.logoUrl.trim() ? b.logoUrl.trim() : null;
    const c = (b.contact && typeof b.contact === "object" ? b.contact : {}) as Record<string, unknown>;
    const pick = (k: string) => (typeof c[k] === "string" && (c[k] as string).trim() ? (c[k] as string).trim() : undefined);
    // Hidden only when the server says so explicitly; anything else keeps the mark (Q9: hidden only when whiteLabel).
    const poweredBy = b.poweredBy !== false;
    return { singleFirm: true, name, logoUrl: logo, poweredBy, contact: { email: pick("email"), phone: pick("phone"), address: pick("address") }, loaded: true };
}

function readCache(): BrandSnapshot | null {
    try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CACHE_KEY) : null;
        return raw ? { ...snapshotFromInstance(JSON.parse(raw), true) } : null;
    } catch {
        return null;
    }
}

let state: BrandSnapshot | null = null;
let started = false;
const listeners = new Set<() => void>();

const UNLOADED: BrandSnapshot = { singleFirm: true, name: PRODUCT_NAME, logoUrl: null, poweredBy: true, contact: {}, loaded: false };

export function getBrand(): BrandSnapshot {
    if (!isSingleFirm()) return SAAS;
    if (!state) state = readCache() ?? UNLOADED;
    return state;
}
/** Stable value for server rendering and the first client render: never reads the cache, so hydration matches. */
export function getServerBrand(): BrandSnapshot {
    return isSingleFirm() ? UNLOADED : SAAS;
}

export function subscribeBrand(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function publish(next: BrandSnapshot) {
    state = next;
    listeners.forEach((l) => l());
}

/** Fetches the instance once (single-firm only). Safe to call many times. */
export function loadBrand(fetchFn: typeof fetch = fetch): void {
    if (!isSingleFirm() || started) return;
    started = true;
    fetchFn("/api/instance", { headers: { Accept: "application/json" } })
        .then((res) => (res.ok ? res.json() : null))
        .then((body) => {
            if (!body) return publish({ ...getBrand(), loaded: true });
            try { localStorage.setItem(CACHE_KEY, JSON.stringify({ firmName: body.firmName, logoUrl: body.logoUrl, poweredBy: body.poweredBy, contact: body.contact })); } catch { /* private mode */ }
            publish(snapshotFromInstance(body, true));
        })
        .catch(() => publish({ ...getBrand(), loaded: true }));
}

/** Call after the owner saves branding so open screens update at once. */
export function refreshBrand(fetchFn: typeof fetch = fetch): void {
    started = false;
    loadBrand(fetchFn);
}

/** Name for Excel titles: "Smart Care" in SaaS (unchanged), the firm's name in single-firm. */
export function exportBrandName(): string {
    return isSingleFirm() ? getBrand().name : PRODUCT_NAME_SPACED;
}

/** Test hook. */
export function resetBrandForTests() {
    state = null;
    started = false;
    listeners.clear();
}
