/**
 * The key a serial number is stored and compared under: trimmed, inner whitespace collapsed, upper-cased.
 * Dashes and leading zeros are kept, so "ab 123" and "AB123" differ but "ab  123" and "AB 123" do not.
 */
export function serialKeyOf(value: unknown): string {
    return String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

/** Values staff type when a unit has no readable serial. They never get a purchase-date anchor. */
export const PLACEHOLDER_WORDS: readonly string[] = [
    "NA", "N/A", "N.A", "N.A.", "NIL", "NONE", "UNKNOWN", "NOT KNOWN", "NOT AVAILABLE", "NOT VISIBLE", "NO SERIAL", "NOSERIAL", "NO SN", "NOSN", "NO S/N", "-", "--",
    // generic notes found in the dry-run review
    "CHANGE SN", "CHANGE STOCK", "SEM STOCK", "CARD CHANGE", "HOLD",
];
const PLACEHOLDER_SET = new Set(PLACEHOLDER_WORDS);

const ASCENDING_FROM_ZERO = "0123456789";
const ASCENDING_FROM_ONE = "123456789";

/** Dummy numbers: one digit repeated (2222), an ascending run of 5+ digits from 0 or 1 (12345), 4+ zeros then at most 2 digits. */
function isDummyNumber(key: string): boolean {
    if (/^(\d)\1+$/.test(key)) return true;
    if (key.length >= 5 && (ASCENDING_FROM_ZERO.startsWith(key) || ASCENDING_FROM_ONE.startsWith(key))) return true;
    return /^0{4,}\d{0,2}$/.test(key);
}

/** Whether [value] is a placeholder: the built-in list (code, all firms) or one of the firm's own entries [extra]. */
export function isPlaceholderSerial(value: unknown, extra: Iterable<string> = []): boolean {
    const key = serialKeyOf(value);
    if (key.length < 3) return true;
    if (/^[0\-\s]+$/.test(key)) return true;
    if (PLACEHOLDER_SET.has(key) || isDummyNumber(key)) return true;
    for (const word of extra) if (serialKeyOf(word) === key) return true;
    return false;
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * Parses a typed calendar day without the Date string parser: only "YYYY-MM-DD" (optionally followed by a time, which is
 * ignored) is accepted, and the day must exist (2026-02-30 is not a date). Returns UTC midnight, or null.
 */
export function parseIsoDay(value: string): Date | null {
    const m = ISO_DAY.exec(value.trim());
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
    return date;
}

/** The day (UTC midnight) of a Date or an ISO day string, or null when it is not a valid date. Other values are not dates. */
export function toUtcDay(value: unknown): Date | null {
    if (value === null || value === undefined || value === "") return null;
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
    }
    return typeof value === "string" ? parseIsoDay(value) : null;
}

/** "2026-02-05" for a date, or null. */
export function dayString(value: Date | null | undefined): string | null {
    const d = toUtcDay(value);
    return d ? d.toISOString().slice(0, 10) : null;
}

export function sameDay(a: unknown, b: unknown): boolean {
    return dayString(toUtcDay(a)) === dayString(toUtcDay(b));
}

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/** The India (IST) calendar day of an instant, as UTC midnight of that day. */
export function istDay(at: Date = new Date()): Date {
    const ist = new Date(at.getTime() + IST_OFFSET_MS);
    return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}
