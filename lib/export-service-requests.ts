import * as XLSX from "xlsx-js-style";
import { ServiceRequest, ServiceStatus } from "@/lib/types";

export const STATUS_LABELS: Record<ServiceStatus, string> = {
  in_for_service: "In for Service",
  gone_for_service: "Gone for Service",
  in_house_repair: "In House Repair",
  back_from_service: "Back from Service",
  same_day_replacement: "Same Day Replacement",
  rejected_for_service: "Rejected for Service",
  closed: "Closed",
};

const STATUS_COLORS: Record<ServiceStatus, { bg: string; fg: string }> = {
  in_for_service: { bg: "2563EB", fg: "FFFFFF" },
  gone_for_service: { bg: "CA8A04", fg: "FFFFFF" },
  in_house_repair: { bg: "9333EA", fg: "FFFFFF" },
  back_from_service: { bg: "059669", fg: "FFFFFF" },
  same_day_replacement: { bg: "16A34A", fg: "FFFFFF" },
  rejected_for_service: { bg: "DC2626", fg: "FFFFFF" },
  closed: { bg: "6B7280", fg: "FFFFFF" },
};

const HEADERS = [
  "RMA Code",
  "Item Status",
  "Overall Status",
  "Requester Name",
  "Requester Phone",
  "Requester Type",
  "Product Name",
  "Model",
  "Company",
  "Serial Number",
  "Purchase Date",
  "In Warranty",
  "Problem Description",
  "Item Service Charge",
  "Created Date",
  "Last Updated",
  "Closed At",
] as const;

const COL_WIDTHS = [14, 18, 18, 22, 14, 12, 26, 18, 18, 20, 14, 12, 36, 16, 18, 18, 18];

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

function formatDate(value?: string | Date | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString();
}

function formatDateTime(value?: string | Date | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString();
}

export interface ExportServiceRequestsOptions {
  requests: ServiceRequest[];
  /** When set (and not "all"), only items with this item-level status are exported */
  statusFilter?: ServiceStatus | "all" | string;
  fileName?: string;
  title?: string;
}

type ExportRow = Record<(typeof HEADERS)[number], string | number>;

function buildRows(
  requests: ServiceRequest[],
  statusFilter?: ServiceStatus | "all" | string
): ExportRow[] {
  const filter =
    statusFilter && statusFilter !== "all" ? (statusFilter as ServiceStatus) : null;

  return requests.flatMap((req) =>
    (req.servicedProducts || []).flatMap((product) =>
      (product.items || [])
        .filter((item) => !filter || item.status === filter)
        .map((item) => ({
          "RMA Code": req.rmaCode || "—",
          "Item Status": STATUS_LABELS[item.status] || item.status,
          "Overall Status": STATUS_LABELS[req.status] || req.status,
          "Requester Name": req.requesterInfo?.name || "—",
          "Requester Phone": req.requesterInfo?.phone || "—",
          "Requester Type": req.requesterInfo?.type
            ? req.requesterInfo.type.charAt(0).toUpperCase() +
              req.requesterInfo.type.slice(1)
            : "—",
          "Product Name": product.productName || "—",
          Model: product.modelNo || product.model || "—",
          Company: product.companyName || "—",
          "Serial Number": item.serialNumber || "—",
          "Purchase Date": formatDate(item.purchaseDate),
          "In Warranty": item.inWarranty ? "Yes" : "No",
          "Problem Description": item.problemDescription || "—",
          "Item Service Charge": item.serviceCharge ?? 0,
          "Created Date": formatDateTime(req.createdAt),
          "Last Updated": formatDateTime(req.updatedAt),
          "Closed At": formatDateTime(item.closedAt ?? null),
        }))
    )
  );
}

function styleCell(
  ws: XLSX.WorkSheet,
  ref: string,
  style: Record<string, unknown>
) {
  if (!ws[ref]) ws[ref] = { t: "s", v: "" };
  ws[ref].s = style;
}

/**
 * Exports service-request items to a styled Excel workbook.
 * When a status filter is selected, only items whose own status matches are included —
 * not every item on a multi-item RMA that happens to have that overall status.
 */
export function exportServiceRequestsToXlsx({
  requests,
  statusFilter = "all",
  fileName,
  title,
}: ExportServiceRequestsOptions): number {
  const rows = buildRows(requests, statusFilter);
  const filterLabel =
    statusFilter && statusFilter !== "all"
      ? STATUS_LABELS[statusFilter as ServiceStatus] || String(statusFilter)
      : "All Statuses";
  const exportTitle = title || "Service Requests Export";
  const exportedAt = new Date().toLocaleString();

  const sheetData: (string | number)[][] = [
    [exportTitle],
    [`Status filter: ${filterLabel}  ·  Exported: ${exportedAt}  ·  Items: ${rows.length}`],
    [],
    [...HEADERS],
    ...rows.map((row) => HEADERS.map((h) => row[h])),
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
  const colCount = HEADERS.length;
  const lastCol = XLSX.utils.encode_col(colCount - 1);

  worksheet["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } },
  ];

  worksheet["!cols"] = COL_WIDTHS.map((wch) => ({ wch }));
  worksheet["!rows"] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 8 }, { hpt: 22 }];

  // Title row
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

  // Subtitle row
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

  // Header row
  const headerRowIndex = 3;
  for (let c = 0; c < colCount; c++) {
    styleCell(worksheet, XLSX.utils.encode_cell({ r: headerRowIndex, c }), {
      font: { bold: true, sz: 11, color: { rgb: "FFFFFF" }, name: "Calibri" },
      fill: { patternType: "solid", fgColor: { rgb: "1D4ED8" } },
      alignment: { horizontal: "center", vertical: "center", wrapText: true },
      border: allBorders("1E3A8A"),
    });
  }

  const itemStatusCol = HEADERS.indexOf("Item Status");
  const overallStatusCol = HEADERS.indexOf("Overall Status");
  const warrantyCol = HEADERS.indexOf("In Warranty");

  rows.forEach((row, index) => {
    const r = headerRowIndex + 1 + index;
    const alt = index % 2 === 1;
    const rowBg = alt ? "F1F5F9" : "FFFFFF";

    HEADERS.forEach((header, c) => {
      const ref = XLSX.utils.encode_cell({ r, c });
      const baseStyle: Record<string, unknown> = {
        font: { sz: 10, color: { rgb: "0F172A" }, name: "Calibri" },
        fill: { patternType: "solid", fgColor: { rgb: rowBg } },
        alignment: {
          horizontal: c === 12 ? "left" : "center",
          vertical: "center",
          wrapText: c === 12,
        },
        border: allBorders("E2E8F0"),
      };

      if (c === itemStatusCol || c === overallStatusCol) {
        const statusKey = Object.entries(STATUS_LABELS).find(
          ([, label]) => label === row[header]
        )?.[0] as ServiceStatus | undefined;
        if (statusKey && STATUS_COLORS[statusKey]) {
          const colors = STATUS_COLORS[statusKey];
          baseStyle.font = {
            bold: true,
            sz: 10,
            color: { rgb: colors.fg },
            name: "Calibri",
          };
          baseStyle.fill = {
            patternType: "solid",
            fgColor: { rgb: colors.bg },
          };
        }
      }

      if (c === warrantyCol) {
        const isYes = row[header] === "Yes";
        baseStyle.font = {
          bold: true,
          sz: 10,
          color: { rgb: isYes ? "166534" : "991B1B" },
          name: "Calibri",
        };
        baseStyle.fill = {
          patternType: "solid",
          fgColor: { rgb: isYes ? "DCFCE7" : "FEE2E2" },
        };
      }

      styleCell(worksheet, ref, baseStyle);
    });

    if (!worksheet["!rows"]) worksheet["!rows"] = [];
    worksheet["!rows"][r] = { hpt: 18 };
  });

  // AutoFilter on header row
  worksheet["!autofilter"] = {
    ref: `A${headerRowIndex + 1}:${lastCol}${headerRowIndex + 1 + Math.max(rows.length, 1)}`,
  };

  // Freeze title + subtitle + blank + header so data scrolls under the header
  (worksheet as XLSX.WorkSheet & { "!views"?: unknown[] })["!views"] = [
    { state: "frozen", ySplit: 4, topLeftCell: "A5", activePane: "bottomLeft" },
  ];

  const workbook = XLSX.utils.book_new();
  const sheetName =
    statusFilter && statusFilter !== "all"
      ? String(filterLabel).slice(0, 31)
      : "Service Requests";
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

  const safeFilter = filterLabel.replace(/\s+/g, "_").toLowerCase();
  const defaultName = `service_requests_${safeFilter}_${new Date().toISOString().split("T")[0]}.xlsx`;
  XLSX.writeFile(workbook, fileName || defaultName);

  return rows.length;
}
