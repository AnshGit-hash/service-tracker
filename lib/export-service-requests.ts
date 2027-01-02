import * as XLSX from "xlsx-js-style";
import { ServiceRequest, ServiceStatus } from "@/lib/types";
import { exportBrandName } from "@/components/branding/brand-store";
import { formatRepairLines } from "@/lib/utils/history-display";
import { readChargeTo } from "@/lib/utils/status-details";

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
  dateFrom?: string;
  dateTo?: string;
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
  dateFrom,
  dateTo,
  fileName,
  title,
}: ExportServiceRequestsOptions): number {
  const rows = buildRows(requests, statusFilter);
  const filterLabel =
    statusFilter && statusFilter !== "all"
      ? STATUS_LABELS[statusFilter as ServiceStatus] || String(statusFilter)
      : "All Statuses";
  const dateLabel =
    dateFrom && dateTo
      ? `${dateFrom} to ${dateTo}`
      : dateFrom
        ? `from ${dateFrom}`
        : dateTo
          ? `until ${dateTo}`
          : "All dates";
  const exportTitle = title || "Service Requests Export";
  const exportedAt = new Date().toLocaleString();

  const sheetData: (string | number)[][] = [
    [exportTitle],
    [`Status: ${filterLabel}  ·  Dates: ${dateLabel}  ·  Exported: ${exportedAt}  ·  Items: ${rows.length}`],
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

function applyLabelValueRow(
  ws: XLSX.WorkSheet,
  rowIndex: number,
  label: string,
  value: string | number,
  options?: { labelBg?: string; valueBg?: string; boldValue?: boolean }
) {
  const labelBg = options?.labelBg || "E2E8F0";
  const valueBg = options?.valueBg || "FFFFFF";
  const labelRef = XLSX.utils.encode_cell({ r: rowIndex, c: 0 });
  const valueRef = XLSX.utils.encode_cell({ r: rowIndex, c: 1 });

  ws[labelRef] = { t: "s", v: label };
  ws[valueRef] = typeof value === "number" ? { t: "n", v: value } : { t: "s", v: String(value ?? "—") };

  styleCell(ws, labelRef, {
    font: { bold: true, sz: 10, color: { rgb: "0F172A" }, name: "Calibri" },
    fill: { patternType: "solid", fgColor: { rgb: labelBg } },
    alignment: { horizontal: "left", vertical: "center", wrapText: true },
    border: allBorders("CBD5E1"),
  });
  styleCell(ws, valueRef, {
    font: {
      bold: !!options?.boldValue,
      sz: 10,
      color: { rgb: "0F172A" },
      name: "Calibri",
    },
    fill: { patternType: "solid", fgColor: { rgb: valueBg } },
    alignment: { horizontal: "left", vertical: "center", wrapText: true },
    border: allBorders("CBD5E1"),
  });

  // Span value across remaining columns for readability
  for (let c = 2; c < 8; c++) {
    const ref = XLSX.utils.encode_cell({ r: rowIndex, c });
    styleCell(ws, ref, {
      fill: { patternType: "solid", fgColor: { rgb: valueBg } },
      border: allBorders("CBD5E1"),
    });
  }
}

function styleSectionHeader(ws: XLSX.WorkSheet, rowIndex: number, title: string, colSpan = 8) {
  const ref = XLSX.utils.encode_cell({ r: rowIndex, c: 0 });
  ws[ref] = { t: "s", v: title };
  styleCell(ws, ref, {
    font: { bold: true, sz: 12, color: { rgb: "FFFFFF" }, name: "Calibri" },
    fill: { patternType: "solid", fgColor: { rgb: "1D4ED8" } },
    alignment: { horizontal: "left", vertical: "center" },
  });
  for (let c = 1; c < colSpan; c++) {
    styleCell(ws, XLSX.utils.encode_cell({ r: rowIndex, c }), {
      fill: { patternType: "solid", fgColor: { rgb: "1D4ED8" } },
    });
  }
}

function styleTableHeaderRow(ws: XLSX.WorkSheet, rowIndex: number, headers: string[]) {
  headers.forEach((header, c) => {
    const ref = XLSX.utils.encode_cell({ r: rowIndex, c });
    ws[ref] = { t: "s", v: header };
    styleCell(ws, ref, {
      font: { bold: true, sz: 10, color: { rgb: "FFFFFF" }, name: "Calibri" },
      fill: { patternType: "solid", fgColor: { rgb: "0F172A" } },
      alignment: { horizontal: "center", vertical: "center", wrapText: true },
      border: allBorders("1E293B"),
    });
  });
}

/**
 * The money rows of the single-RMA summary, from the balance shown on screen.
 * "Borne by Company" is listed only when the company bore something, so an RMA
 * where the customer pays for everything exports as it always did.
 */
export function collectibleSummaryPairs(collectible: any): Array<[string, number]> {
  const pairs: Array<[string, number]> = [
    ["Service Charge (₹)", Number(collectible?.serviceCharge || 0)],
    ["Courier Charge (₹)", Number(collectible?.courierCharge || 0)],
    ["Amount Due (₹)", Number(collectible?.amountDue || 0)],
    ["Amount Collected (₹)", Number(collectible?.amountCollected || 0)],
    ["Balance Due (₹)", Number(collectible?.balanceDue || 0)],
  ];
  const companyBorne = Number(collectible?.companyBorne || 0);
  if (companyBorne > 0) pairs.push(["Borne by Company (₹)", companyBorne]);
  return pairs;
}

/** The "Details / Notes" cell of one history row of the single-RMA export. */
export function historyDetailText(rowDetails: any): string {
  const details = rowDetails || {};
  const detailParts: string[] = [];
  if (details.item) detailParts.push(`Item: ${details.item}`);
  if (details.notes) detailParts.push(String(details.notes));
  if (details.note) detailParts.push(String(details.note));
  if (details.changes) detailParts.push(String(details.changes));
  if (details.challanNumber) detailParts.push(`Challan: ${details.challanNumber}`);
  if (details.courierName) detailParts.push(`Courier: ${details.courierName}`);
  if (details.docketNumber) detailParts.push(`Docket: ${details.docketNumber}`);
  if (details.repairCost != null && details.repairCost !== "") {
    detailParts.push(`Repair Cost: ₹${details.repairCost}`);
  }
  if (details.repairCharge != null && details.repairCharge !== "") {
    detailParts.push(`In-house Repair: ₹${details.repairCharge}`);
  }
  const repairLines = formatRepairLines(details.partsAndServices);
  if (repairLines) detailParts.push(`Parts / Work: ${repairLines}`);
  // An amount on a row the company bears is not charged to the customer.
  if (readChargeTo(details.chargeTo) === "company") detailParts.push("Borne by company (no charge)");
  if (details.serviceCenterAction) detailParts.push(`Action: ${details.serviceCenterAction}`);
  if (Array.isArray(details.replacements) && details.replacements.length > 0) {
    detailParts.push(
      `Replacements: ${details.replacements
        .map((r: any) => `${r.oldSerial || "?"} → ${r.newSerial || "?"}`)
        .join("; ")}`
    );
  }
  return detailParts.join(" | ") || "—";
}

/**
 * Exports one service request (single RMA) to a styled Excel workbook with:
 * summary details, item rows, status history, and payments (when present).
 */
export function exportSingleServiceRequestToXlsx(
  request: ServiceRequest,
  fileName?: string
): number {
  const itemRows = buildRows([request], "all");
  const exportedAt = new Date().toLocaleString();
  const overallLabel = STATUS_LABELS[request.status] || request.status;
  const collectible = (request as any).collectible;

  const itemHeaders = [
    "#",
    "Product Name",
    "Model",
    "Company",
    "Serial Number",
    "Item Status",
    "In Warranty",
    "Purchase Date",
    "Problem Description",
    "Service Charge",
    "Closed At",
  ] as const;

  const historyHeaders = ["#", "Status", "Updated At", "Updated By", "Details / Notes"] as const;
  const paymentHeaders = ["#", "Amount", "Mode", "Reference", "Collected At", "Notes"] as const;

  const sheetData: (string | number)[][] = [];
  const merges: XLSX.Range[] = [];

  const pushBlank = () => sheetData.push([]);

  // Title
  sheetData.push([`${exportBrandName()} — RMA ${request.rmaCode || "—"}`]);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } });
  sheetData.push([`Single service request export  ·  Generated: ${exportedAt}`]);
  merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: 10 } });
  pushBlank();

  // Summary section header
  const summaryHeaderRow = sheetData.length;
  sheetData.push(["Request Summary"]);
  merges.push({ s: { r: summaryHeaderRow, c: 0 }, e: { r: summaryHeaderRow, c: 7 } });

  const summaryPairs: Array<[string, string | number]> = [
    ["RMA Code", request.rmaCode || "—"],
    ["Overall Status", overallLabel],
    ["Requester Name", request.requesterInfo?.name || "—"],
    ["Requester Phone", request.requesterInfo?.phone || "—"],
    [
      "Requester Type",
      request.requesterInfo?.type
        ? request.requesterInfo.type.charAt(0).toUpperCase() + request.requesterInfo.type.slice(1)
        : "—",
    ],
    ["Requester Address", (request.requesterInfo as any)?.address || "—"],
    ["Created By", request.createdBy || "—"],
    ["Created At", formatDateTime(request.createdAt)],
    ["Last Updated", formatDateTime(request.updatedAt)],
    ["Bill Reference", request.billReferenceNo || "—"],
    ["Assigned Employee", request.assignedEmployee?.name || "—"],
  ];

  if (collectible) {
    summaryPairs.push(...collectibleSummaryPairs(collectible));
  } else if (typeof request.overallServiceCharge === "number") {
    summaryPairs.push(["Overall Service Charge (₹)", request.overallServiceCharge]);
  }

  const summaryStartRow = sheetData.length;
  summaryPairs.forEach(([label, value]) => {
    sheetData.push([label, value]);
    const r = sheetData.length - 1;
    merges.push({ s: { r, c: 1 }, e: { r, c: 7 } });
  });
  const summaryEndRow = sheetData.length - 1;

  pushBlank();

  // Items section
  const itemsHeaderRow = sheetData.length;
  sheetData.push(["Serviced Products & Items"]);
  merges.push({ s: { r: itemsHeaderRow, c: 0 }, e: { r: itemsHeaderRow, c: itemHeaders.length - 1 } });

  const itemTableHeaderRow = sheetData.length;
  sheetData.push([...itemHeaders]);

  let itemIndex = 0;
  (request.servicedProducts || []).forEach((product) => {
    (product.items || []).forEach((item) => {
      itemIndex += 1;
      sheetData.push([
        itemIndex,
        product.productName || "—",
        product.modelNo || product.model || "—",
        product.companyName || "—",
        item.serialNumber || "—",
        STATUS_LABELS[item.status] || item.status,
        item.inWarranty ? "Yes" : "No",
        formatDate(item.purchaseDate),
        item.problemDescription || "—",
        item.serviceCharge ?? 0,
        formatDateTime(item.closedAt ?? null),
      ]);
    });
  });
  const itemDataEndRow = sheetData.length - 1;

  pushBlank();

  // Status history
  const historySectionRow = sheetData.length;
  sheetData.push(["Status History"]);
  merges.push({ s: { r: historySectionRow, c: 0 }, e: { r: historySectionRow, c: historyHeaders.length - 1 } });

  const historyTableHeaderRow = sheetData.length;
  sheetData.push([...historyHeaders]);

  const sortedUpdates = [...(request.statusUpdates || [])].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  if (sortedUpdates.length === 0) {
    sheetData.push(["—", "No status updates", "—", "—", "—"]);
  } else {
    sortedUpdates.forEach((update, idx) => {
      const statusLabel =
        update.status === "informationUpdated"
          ? "Information Updated"
          : STATUS_LABELS[update.status as ServiceStatus] || String(update.status);

      sheetData.push([
        idx + 1,
        statusLabel,
        formatDateTime(update.updatedAt),
        (update as any).updatedBy || (update as any).updatedByName || "—",
        historyDetailText(update.details),
      ]);
    });
  }
  const historyDataEndRow = sheetData.length - 1;

  // Payments (optional)
  const payments = Array.isArray((request as any).payments) ? (request as any).payments : [];
  let paymentTableHeaderRow = -1;
  let paymentDataEndRow = -1;
  if (payments.length > 0) {
    pushBlank();
    const paymentSectionRow = sheetData.length;
    sheetData.push(["Payments Collected"]);
    merges.push({
      s: { r: paymentSectionRow, c: 0 },
      e: { r: paymentSectionRow, c: paymentHeaders.length - 1 },
    });
    paymentTableHeaderRow = sheetData.length;
    sheetData.push([...paymentHeaders]);
    payments.forEach((payment: any, idx: number) => {
      sheetData.push([
        idx + 1,
        Number(payment.amount || 0),
        String(payment.paymentMode || "—"),
        payment.paymentReference || "—",
        formatDateTime(payment.collectedAt),
        payment.notes || "—",
      ]);
    });
    paymentDataEndRow = sheetData.length - 1;
  }

  const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
  worksheet["!merges"] = merges;
  worksheet["!cols"] = [
    { wch: 22 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 20 },
    { wch: 18 },
    { wch: 12 },
    { wch: 14 },
    { wch: 40 },
    { wch: 14 },
    { wch: 18 },
  ];
  worksheet["!rows"] = [{ hpt: 28 }, { hpt: 18 }];

  // Title styles
  styleCell(worksheet, "A1", {
    font: { bold: true, sz: 16, color: { rgb: "FFFFFF" }, name: "Calibri" },
    fill: { patternType: "solid", fgColor: { rgb: "0F172A" } },
    alignment: { horizontal: "left", vertical: "center" },
  });
  for (let c = 1; c <= 10; c++) {
    styleCell(worksheet, XLSX.utils.encode_cell({ r: 0, c }), {
      fill: { patternType: "solid", fgColor: { rgb: "0F172A" } },
    });
  }
  styleCell(worksheet, "A2", {
    font: { sz: 10, italic: true, color: { rgb: "E2E8F0" }, name: "Calibri" },
    fill: { patternType: "solid", fgColor: { rgb: "1E293B" } },
    alignment: { horizontal: "left", vertical: "center" },
  });
  for (let c = 1; c <= 10; c++) {
    styleCell(worksheet, XLSX.utils.encode_cell({ r: 1, c }), {
      fill: { patternType: "solid", fgColor: { rgb: "1E293B" } },
    });
  }

  styleSectionHeader(worksheet, summaryHeaderRow, "Request Summary", 8);
  for (let r = summaryStartRow; r <= summaryEndRow; r++) {
    const label = String(sheetData[r]?.[0] ?? "");
    const value = sheetData[r]?.[1] ?? "—";
    applyLabelValueRow(worksheet, r, label, value as string | number, {
      boldValue: label === "RMA Code" || label === "Overall Status" || label.includes("Balance"),
    });
    if (!worksheet["!rows"]) worksheet["!rows"] = [];
    worksheet["!rows"][r] = { hpt: 18 };
  }

  styleSectionHeader(worksheet, itemsHeaderRow, "Serviced Products & Items", itemHeaders.length);
  styleTableHeaderRow(worksheet, itemTableHeaderRow, [...itemHeaders]);

  for (let r = itemTableHeaderRow + 1; r <= itemDataEndRow; r++) {
    const alt = (r - itemTableHeaderRow) % 2 === 0;
    const rowBg = alt ? "F8FAFC" : "FFFFFF";
    itemHeaders.forEach((_, c) => {
      const ref = XLSX.utils.encode_cell({ r, c });
      const cell = worksheet[ref];
      const statusCol = 5;
      const warrantyCol = 6;
      const problemCol = 8;
      const baseStyle: Record<string, unknown> = {
        font: { sz: 10, color: { rgb: "0F172A" }, name: "Calibri" },
        fill: { patternType: "solid", fgColor: { rgb: rowBg } },
        alignment: {
          horizontal: c === problemCol ? "left" : "center",
          vertical: "center",
          wrapText: c === problemCol,
        },
        border: allBorders("E2E8F0"),
      };

      if (c === statusCol && cell?.v) {
        const statusKey = Object.entries(STATUS_LABELS).find(([, label]) => label === cell.v)?.[0] as
          | ServiceStatus
          | undefined;
        if (statusKey && STATUS_COLORS[statusKey]) {
          baseStyle.font = {
            bold: true,
            sz: 10,
            color: { rgb: STATUS_COLORS[statusKey].fg },
            name: "Calibri",
          };
          baseStyle.fill = {
            patternType: "solid",
            fgColor: { rgb: STATUS_COLORS[statusKey].bg },
          };
        }
      }

      if (c === warrantyCol && cell?.v) {
        const isYes = cell.v === "Yes";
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
    worksheet["!rows"][r] = { hpt: 20 };
  }

  styleSectionHeader(worksheet, historySectionRow, "Status History", historyHeaders.length);
  styleTableHeaderRow(worksheet, historyTableHeaderRow, [...historyHeaders]);
  for (let r = historyTableHeaderRow + 1; r <= historyDataEndRow; r++) {
    const alt = (r - historyTableHeaderRow) % 2 === 0;
    const rowBg = alt ? "F8FAFC" : "FFFFFF";
    historyHeaders.forEach((_, c) => {
      const ref = XLSX.utils.encode_cell({ r, c });
      styleCell(worksheet, ref, {
        font: { sz: 10, color: { rgb: "0F172A" }, name: "Calibri" },
        fill: { patternType: "solid", fgColor: { rgb: rowBg } },
        alignment: {
          horizontal: c === 4 ? "left" : "center",
          vertical: "center",
          wrapText: c === 4,
        },
        border: allBorders("E2E8F0"),
      });
    });
    if (!worksheet["!rows"]) worksheet["!rows"] = [];
    worksheet["!rows"][r] = { hpt: 22 };
  }

  if (paymentTableHeaderRow >= 0 && paymentDataEndRow >= 0) {
    styleSectionHeader(worksheet, paymentTableHeaderRow - 1, "Payments Collected", paymentHeaders.length);
    styleTableHeaderRow(worksheet, paymentTableHeaderRow, [...paymentHeaders]);
    for (let r = paymentTableHeaderRow + 1; r <= paymentDataEndRow; r++) {
      const alt = (r - paymentTableHeaderRow) % 2 === 0;
      const rowBg = alt ? "F8FAFC" : "FFFFFF";
      paymentHeaders.forEach((_, c) => {
        const ref = XLSX.utils.encode_cell({ r, c });
        styleCell(worksheet, ref, {
          font: { sz: 10, color: { rgb: "0F172A" }, name: "Calibri" },
          fill: { patternType: "solid", fgColor: { rgb: rowBg } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: allBorders("E2E8F0"),
        });
      });
    }
  }

  // Ensure sheet range covers all used cells
  worksheet["!ref"] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: Math.max(sheetData.length - 1, 0), c: 10 },
  });

  const workbook = XLSX.utils.book_new();
  const sheetName = String(request.rmaCode || "RMA").slice(0, 31);
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

  const safeRma = String(request.rmaCode || "rma").replace(/[^\w.-]+/g, "_");
  const defaultName = `RMA_${safeRma}_${new Date().toISOString().split("T")[0]}.xlsx`;
  XLSX.writeFile(workbook, fileName || defaultName);

  return itemRows.length;
}
