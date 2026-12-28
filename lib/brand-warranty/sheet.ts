// lib/brand-warranty/sheet.ts
// Reads serial numbers from the rows of an Excel or CSV sheet. Pure: the caller parses the file (components/brand-warranty/read-file.ts).

import { parseIsoDay } from "@/lib/utils/serial-key";

/** One cell as the xlsx library gives it: `v` raw value, `w` the text Excel shows. */
export interface SheetCell {
    v?: unknown;
    w?: string;
}

export interface SheetRows {
    entries: { serial: string; saleDate: string | null }[];
    /** Rows that could not be read, with their row number in the sheet. */
    errors: string[];
}

const SERIAL_HEADER = /^(serial|serial\s*(no|num|number)s?\.?|s\/?n|sr\.?\s*no\.?)$/i;
const SALE_HEADER = /^(sale|sold|invoice|bill)\s*(date|on)$/i;

const text = (cell: SheetCell | undefined): string => String(cell?.w ?? cell?.v ?? "").trim();

/** Excel's day number to YYYY-MM-DD (day 25569 is 1970-01-01). */
function dayNumber(value: number): string | null {
    if (!Number.isFinite(value) || value < 1 || value > 100_000) return null;
    return new Date((Math.floor(value) - 25_569) * 86_400_000).toISOString().slice(0, 10);
}

/** A date cell as YYYY-MM-DD: a real Excel date, "2026-12-28", or day first as written in India ("28/12/2026", "28-12-2026"). */
export function sheetDay(cell: SheetCell | undefined): string | null {
    if (typeof cell?.v === "number") return dayNumber(cell.v);
    const value = String(cell?.v ?? "").trim();
    const indian = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
    const iso = indian ? `${indian[3]}-${indian[2].padStart(2, "0")}-${indian[1].padStart(2, "0")}` : value;
    return parseIsoDay(iso)?.toISOString().slice(0, 10) ?? null;
}

/** A serial cell as text. A long number stored as a number has already lost its last digits, so it is refused, not guessed. */
function sheetSerial(cell: SheetCell | undefined): { serial: string } | { error: string } {
    if (typeof cell?.v !== "number") return { serial: text(cell) };
    if (!Number.isSafeInteger(cell.v) || cell.v >= 1e15) return { error: "Excel stored this serial as a number and cut its digits. Format the column as Text and enter it again." };
    const shown = String(cell.w ?? "").trim();
    return { serial: /^\d+$/.test(shown) ? shown : String(cell.v) }; // shown text keeps leading zeros
}

export function rowsFromSheet(rows: (SheetCell | undefined)[][]): SheetRows {
    const entries: SheetRows["entries"] = [];
    const errors: string[] = [];
    // The heading row is looked for in the first ten rows; without one, the first column holds the serials.
    const heading = rows.slice(0, 10).findIndex((row) => row.some((cell) => SERIAL_HEADER.test(text(cell))));
    const serialColumn = heading >= 0 ? rows[heading].findIndex((cell) => SERIAL_HEADER.test(text(cell))) : 0;
    const saleColumn = heading >= 0 ? rows[heading].findIndex((cell) => SALE_HEADER.test(text(cell))) : -1;
    rows.forEach((row, index) => {
        if (index <= heading) return;
        const read = sheetSerial(row[serialColumn]);
        if ("error" in read) return void errors.push(`Row ${index + 1}: ${read.error}`);
        if (!read.serial) return;
        const saleCell = saleColumn >= 0 ? row[saleColumn] : undefined;
        const saleDate = text(saleCell) ? sheetDay(saleCell) : null;
        if (text(saleCell) && !saleDate) return void errors.push(`Row ${index + 1}: the sale date "${text(saleCell)}" is not a date. Use day/month/year.`);
        entries.push({ serial: read.serial, saleDate });
    });
    return { entries, errors };
}
