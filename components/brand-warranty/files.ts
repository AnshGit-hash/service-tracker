// components/brand-warranty/files.ts
// Excel in and out for Brand Warranty. The xlsx library is loaded only when a file is read or written.

import { rowsFromSheet, type SheetCell, type SheetRows } from "@/lib/brand-warranty/sheet";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export async function readSerialFile(file: File): Promise<SheetRows> {
    if (file.size > MAX_FILE_BYTES) return { entries: [], errors: ["The file is larger than 5 MB."] };
    const XLSX = await import("xlsx-js-style");
    try {
        // raw: CSV text stays text, so long serials and leading zeros survive.
        const book = XLSX.read(await file.arrayBuffer(), { raw: true });
        const sheet = book.Sheets[book.SheetNames[0]];
        if (!sheet?.["!ref"]) return { entries: [], errors: ["The first sheet of this file is empty."] };
        const area = XLSX.utils.decode_range(sheet["!ref"]);
        const rows: (SheetCell | undefined)[][] = [];
        for (let r = 0; r <= Math.min(area.e.r, 20_000); r++) {
            const row: (SheetCell | undefined)[] = [];
            for (let c = 0; c <= Math.min(area.e.c, 50); c++) row.push(sheet[XLSX.utils.encode_cell({ r, c })]);
            rows.push(row);
        }
        return rowsFromSheet(rows);
    } catch {
        return { entries: [], errors: ["This file could not be read. Use an Excel (.xlsx) or CSV file."] };
    }
}

export async function saveSheet(name: string, rows: string[][]): Promise<void> {
    const XLSX = await import("xlsx-js-style");
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"] = rows[0].map((_, c) => ({ wch: Math.min(40, Math.max(...rows.slice(0, 200).map((row) => (row[c] ?? "").length)) + 2) }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Serials");
    XLSX.writeFile(book, name);
}
