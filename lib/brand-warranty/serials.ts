// lib/brand-warranty/serials.ts
// Serial numbers as a brand enters them: checking one, reading a typed list, expanding a range, numbering new ones.
// Pure functions, shared by the server and the entry form.

import { PLACEHOLDER_WORDS, serialKeyOf } from "@/lib/utils/serial-key";

export const MIN_SERIAL_LENGTH = 3;
export const MAX_SERIAL_LENGTH = 60;
/** Serials in one entry. A longer list is entered in parts. */
export const MAX_SERIALS_PER_ENTRY = 5000;

const SERIAL = /^[A-Z0-9](?:[A-Z0-9 ._/#+-]*[A-Z0-9])?$/;
const PLACEHOLDERS = new Set(PLACEHOLDER_WORDS);

/** Why a serial cannot be used, or null. */
export function serialProblem(value: unknown): string | null {
    const key = serialKeyOf(value);
    if (key.length < MIN_SERIAL_LENGTH) return `shorter than ${MIN_SERIAL_LENGTH} characters`;
    if (key.length > MAX_SERIAL_LENGTH) return `longer than ${MAX_SERIAL_LENGTH} characters`;
    if (PLACEHOLDERS.has(key)) return "not a serial number";
    if (!SERIAL.test(key)) return "only letters, digits, spaces and . _ / # + - are allowed";
    return null;
}

/** Letters and digits only: how a serial is found when a customer leaves out or adds a dash or a space. */
export function looseKeyOf(value: unknown): string {
    return serialKeyOf(value).replace(/[^A-Z0-9]/g, "");
}

export interface NumberedSerial {
    prefix: string;
    number: number;
    digits: number;
}

/** "ZI-PS-00417" -> prefix "ZI-PS-", number 417, 5 digits. Null when it does not end in a number of up to 12 digits. */
export function splitNumbered(value: unknown): NumberedSerial | null {
    const match = /^(.*?)(\d{1,12})$/.exec(serialKeyOf(value));
    return match ? { prefix: match[1], number: Number(match[2]), digits: match[2].length } : null;
}

export function numberedSerial(prefix: string, number: number, digits: number): string {
    return `${prefix}${String(number).padStart(digits, "0")}`;
}

export type RangeResult = { ok: true; serials: string[] } | { ok: false; error: string };

/** Every serial from `from` to `to`. Both must be the same text ending in a number of the same length. */
export function expandRange(from: unknown, to: unknown, max: number = MAX_SERIALS_PER_ENTRY): RangeResult {
    const [a, b] = [splitNumbered(from), splitNumbered(to)];
    const shown = `${serialKeyOf(from) || "?"} to ${serialKeyOf(to) || "?"}`;
    if (!a || !b) return { ok: false, error: `${shown}: both ends of a range must end in a number.` };
    if (a.prefix !== b.prefix) return { ok: false, error: `${shown}: the text before the number must be the same.` };
    if (a.digits !== b.digits) return { ok: false, error: `${shown}: both numbers must have the same number of digits.` };
    if (b.number < a.number) return { ok: false, error: `${shown}: the last number is smaller than the first.` };
    const count = b.number - a.number + 1;
    if (count > max) return { ok: false, error: `${shown} is ${count.toLocaleString("en-IN")} serials. Enter at most ${max.toLocaleString("en-IN")} at a time.` };
    return { ok: true, serials: Array.from({ length: count }, (_, i) => numberedSerial(a.prefix, a.number + i, a.digits)) };
}

const RANGE_LINE = /^(.+?)\s+to\s+(.+)$/i;

/** A typed or scanned list: one serial per line (or separated by commas, semicolons or tabs), and ranges such as "ZI-001 to ZI-500". */
export function parseSerialText(text: string, max: number = MAX_SERIALS_PER_ENTRY): { serials: string[]; errors: string[] } {
    const serials: string[] = [];
    const errors: string[] = [];
    for (const raw of text.split(/[\r\n,;\t]+/)) {
        const line = raw.trim();
        if (!line) continue;
        const range = RANGE_LINE.exec(line);
        if (!range) {
            serials.push(line);
            continue;
        }
        const expanded = expandRange(range[1], range[2], max);
        if (expanded.ok) serials.push(...expanded.serials);
        else errors.push(expanded.error);
    }
    return { serials, errors };
}
