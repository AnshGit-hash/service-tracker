// lib/entitlements/lifecycle.ts
// Subscription lifecycle as a pure function (docs/ARCHITECTURE.md P2.6.1). Day boundaries are calendar days in the
// business timezone: a firm is active through the whole expiry day, then grace, then read-only, then blocked.

import type { Access } from "@/lib/models/entitlement.model";
import type { LifecycleConfig } from "@/lib/models/plan.model";

export const DEFAULT_BUSINESS_TIMEZONE = "Asia/Kolkata";

const isValidZone = (zone: string): boolean => {
    try {
        new Intl.DateTimeFormat("en-CA", { timeZone: zone });
        return true;
    } catch {
        return false;
    }
};

const warned = new Set<string>();
/** One log line per distinct problem per process (and per day for data problems), so a bad value cannot flood the logs. */
export function logOnce(key: string, message: string): void {
    if (warned.has(key)) return;
    warned.add(key);
    console.error(`[entitlements] error ${message}`);
}

let zoneCache: { raw: string | undefined; zone: string } | null = null;

/** `BUSINESS_TIMEZONE`, trimmed and checked once per value. An invalid value logs loudly and falls back to Asia/Kolkata. */
export function businessTimezone(): string {
    const raw = process.env.BUSINESS_TIMEZONE;
    const cached = zoneCache;
    if (cached && cached.raw === raw) return cached.zone;
    const trimmed = raw?.trim();
    let zone = DEFAULT_BUSINESS_TIMEZONE;
    if (trimmed) {
        if (isValidZone(trimmed)) zone = trimmed;
        else logOnce(`tz:${trimmed}`, `BUSINESS_TIMEZONE="${trimmed}" is not a valid IANA timezone; using ${DEFAULT_BUSINESS_TIMEZONE}`);
    }
    zoneCache = { raw, zone };
    return zone;
}

/** `YYYY-MM-DD` of an instant in the given timezone. */
export function dateInZone(instant: Date, timeZone: string): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/** Calendar-day arithmetic on `YYYY-MM-DD` (no timezone involved, so month and year ends are exact). */
export function addDays(date: string, days: number): string {
    const [year, month, day] = date.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Where a firm is in its lifecycle at `now`.
 * No expiry date (or one that is not a valid date, which is logged) = always active. Otherwise, with D the expiry day:
 * active through D, grace through D + graceDays, readOnly through D + graceDays + readOnlyDays, then blocked.
 */
export function lifecycle(
    expiry: Date | string | null | undefined,
    config: LifecycleConfig,
    now: Date,
    timeZone: string = businessTimezone(),
): Access {
    if (!expiry) return { state: "active" };
    const expiryDate = expiry instanceof Date ? expiry : new Date(expiry);
    if (Number.isNaN(expiryDate.getTime())) {
        logOnce(`expiry:${dateInZone(now, "UTC")}`, `invalid subscriptionExpiryDate value=${String(expiry)}; treated as no expiry`);
        return { state: "active" };
    }
    const expiresOn = dateInZone(expiryDate, timeZone);
    const graceEndsOn = addDays(expiresOn, config.graceDays);
    const readOnlyEndsOn = addDays(graceEndsOn, config.readOnlyDays);
    const today = dateInZone(now, timeZone);
    const state = today <= expiresOn ? "active" : today <= graceEndsOn ? "grace" : today <= readOnlyEndsOn ? "readOnly" : "blocked";
    return { state, expiresOn, graceEndsOn, readOnlyEndsOn };
}

/** Offset of a timezone from UTC at an instant, in milliseconds. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(instant);
    const get = (type: string) => Number(parts.find((part) => part.type === type)!.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a calendar day (`YYYY-MM-DD`) starts in the given timezone. */
export function startOfDayInZone(date: string, timeZone: string = businessTimezone()): Date {
    const guess = new Date(`${date}T00:00:00Z`);
    return new Date(guess.getTime() - zoneOffsetMs(guess, timeZone));
}
