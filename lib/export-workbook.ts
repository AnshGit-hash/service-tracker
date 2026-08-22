import * as XLSX from "xlsx-js-style";

type BorderStyle = { style: "thin" | "medium"; color: { rgb: string } };

const thinBorder = (rgb = "CBD5E1"): BorderStyle => ({
  style: "thin",
  color: { rgb },
});

const allBorders = (rgb = "CBD5E1") => ({
  top: thinBorder(rgb),
  bottom: thinBorder(rgb),
  left: thinBorder(rgb),
  right: thinBorder(rgb),
});

function styleCell(ws: XLSX.WorkSheet, ref: string, style: Record<string, unknown>) {
  if (!ws[ref]) ws[ref] = { t: "s", v: "" };
  ws[ref].s = style;
}

export function formatExportDate(value?: string | Date | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString();
}

export function formatExportDateTime(value?: string | Date | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString();
}

export function isDateInRange(
  value: string | Date | null | undefined,
  from?: string,
  to?: string
): boolean {
  if (!from && !to) return true;
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  if (from) {
    const start = new Date(`${from}T00:00:00`);
    if (date < start) return false;
  }
  if (to) {
    const end = new Date(`${to}T23:59:59.999`);
    if (date > end) return false;
  }
  return true;
}

export function formatDateRangeLabel(from?: string, to?: string): string {
  if (from && to) return `${from} to ${to}`;
  if (from) return `from ${from}`;
  if (to) return `until ${to}`;
  return "All dates";
}

export interface StyledSheetSpec {
  sheetName: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  colWidths?: number[];
  wrapCols?: number[];
}

export function exportStyledWorkbook(fileName: string, sheets: StyledSheetSpec[]): number {
  const workbook = XLSX.utils.book_new();
  let totalRows = 0;

  for (const sheet of sheets) {
    const colCount = sheet.headers.length;
    const lastCol = XLSX.utils.encode_col(Math.max(colCount - 1, 0));
    const sheetData: (string | number)[][] = [
      [sheet.title],
      [sheet.subtitle || `Exported: ${new Date().toLocaleString()}  ·  Rows: ${sheet.rows.length}`],
      [],
      [...sheet.headers],
      ...sheet.rows,
    ];

    const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
    worksheet["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(colCount - 1, 0) } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(colCount - 1, 0) } },
    ];
    worksheet["!cols"] = (sheet.colWidths || sheet.headers.map(() => 18)).map((wch) => ({ wch }));
    worksheet["!rows"] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 8 }, { hpt: 22 }];

    styleCell(worksheet, "A1", {
      font: { bold: true, sz: 16, color: { rgb: "FFFFFF" }, name: "Calibri" },
      fill: { patternType: "solid", fgColor: { rgb: "0F172A" } },
      alignment: { horizontal: "left", vertical: "center" },
    });
    for (let c = 1; c < colCount; c++) {
      styleCell(worksheet, XLSX.utils.encode_cell({ r: 0, c }), {
        fill: { patternType: "solid", fgColor: { rgb: "0F172A" } },
      });
    }

    styleCell(worksheet, "A2", {
      font: { sz: 10, color: { rgb: "E2E8F0" }, italic: true, name: "Calibri" },
      fill: { patternType: "solid", fgColor: { rgb: "1E293B" } },
      alignment: { horizontal: "left", vertical: "center" },
    });
    for (let c = 1; c < colCount; c++) {
      styleCell(worksheet, XLSX.utils.encode_cell({ r: 1, c }), {
        fill: { patternType: "solid", fgColor: { rgb: "1E293B" } },
      });
    }

    const headerRowIndex = 3;
    for (let c = 0; c < colCount; c++) {
      styleCell(worksheet, XLSX.utils.encode_cell({ r: headerRowIndex, c }), {
        font: { bold: true, sz: 11, color: { rgb: "FFFFFF" }, name: "Calibri" },
        fill: { patternType: "solid", fgColor: { rgb: "1D4ED8" } },
        alignment: { horizontal: "center", vertical: "center", wrapText: true },
        border: allBorders("1E3A8A"),
      });
    }

    const wrapSet = new Set(sheet.wrapCols || []);
    sheet.rows.forEach((row, index) => {
      const r = headerRowIndex + 1 + index;
      const rowBg = index % 2 === 1 ? "F1F5F9" : "FFFFFF";
      sheet.headers.forEach((_, c) => {
        const ref = XLSX.utils.encode_cell({ r, c });
        styleCell(worksheet, ref, {
          font: { sz: 10, color: { rgb: "0F172A" }, name: "Calibri" },
          fill: { patternType: "solid", fgColor: { rgb: rowBg } },
          alignment: {
            horizontal: wrapSet.has(c) ? "left" : "center",
            vertical: "center",
            wrapText: wrapSet.has(c),
          },
          border: allBorders("E2E8F0"),
        });
      });
      if (!worksheet["!rows"]) worksheet["!rows"] = [];
      worksheet["!rows"][r] = { hpt: wrapSet.size ? 22 : 18 };
    });

    worksheet["!autofilter"] = {
      ref: `A${headerRowIndex + 1}:${lastCol}${headerRowIndex + 1 + Math.max(sheet.rows.length, 1)}`,
    };
    (worksheet as XLSX.WorkSheet & { "!views"?: unknown[] })["!views"] = [
      { state: "frozen", ySplit: 4, topLeftCell: "A5", activePane: "bottomLeft" },
    ];

    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.sheetName.slice(0, 31));
    totalRows += sheet.rows.length;
  }

  XLSX.writeFile(workbook, fileName);
  return totalRows;
}
