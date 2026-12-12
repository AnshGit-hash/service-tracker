import { exportBrandName } from "@/components/branding/brand-store";
import {
  exportStyledWorkbook,
  formatDateRangeLabel,
  formatExportDateTime,
} from "@/lib/export-workbook";

function dash(value?: string | null) {
  return value && String(value).trim() ? String(value) : "—";
}

function serviceStockRows(items: any[]) {
  return items.map((item) => [
    dash(item.rmaCode),
    dash(item.productName),
    dash(item.model || item.modelNo),
    dash(item.serialNumber),
    dash(item.status),
    dash(item.requesterName),
    formatExportDateTime(item.lastStatusUpdateDate),
  ]);
}

function replacementStockRows(items: any[]) {
  return items.map((item) => [
    dash(item.productName),
    dash(item.model || item.modelNo),
    dash(item.serialNumber),
    dash(item.companyName),
    dash(item.status),
    dash(item.addedBy),
    formatExportDateTime(item.addedAt),
    formatExportDateTime(item.usedAt),
    dash(item.usedInRma),
    dash(item.usedInOnSite),
    dash(item.usedInDirectBill),
    dash(item.usedByCustomerName),
    dash(item.originalSerialNumber),
  ]);
}

const SERVICE_HEADERS = [
  "RMA Code",
  "Product",
  "Model",
  "Serial Number",
  "Status",
  "Requester",
  "Last Updated",
];

const REPLACEMENT_HEADERS = [
  "Product",
  "Model",
  "Serial Number",
  "Company",
  "Status",
  "Added By",
  "Added At",
  "Used At",
  "Used In RMA",
  "Used In On-site Ticket",
  "Direct Bill",
  "Customer",
  "Original Serial",
];

export function exportStockToXlsx(params: {
  inStockItems: any[];
  sentForServiceItems: any[];
  replacementStockItems: any[];
  dateFrom?: string;
  dateTo?: string;
  dateFilterLabel?: string;
}): number {
  const { inStockItems, sentForServiceItems, replacementStockItems, dateFrom, dateTo, dateFilterLabel } = params;
  const dateLabel = dateFilterLabel || formatDateRangeLabel(dateFrom, dateTo);
  const today = new Date().toISOString().split("T")[0];
  const inStockRows = serviceStockRows(inStockItems);
  const sentRows = serviceStockRows(sentForServiceItems);
  const replacementRows = replacementStockRows(replacementStockItems);

  return exportStyledWorkbook(`stock_export_${today}.xlsx`, [
    {
      sheetName: "In Stock",
      title: `${exportBrandName()} — In Stock`,
      subtitle: `Date filter: ${dateLabel}  ·  Exported: ${new Date().toLocaleString()}  ·  Items: ${inStockRows.length}`,
      headers: SERVICE_HEADERS,
      rows: inStockRows,
      colWidths: [14, 24, 16, 20, 18, 22, 20],
    },
    {
      sheetName: "Sent for Service",
      title: `${exportBrandName()} — Sent for Service`,
      subtitle: `Date filter: ${dateLabel}  ·  Exported: ${new Date().toLocaleString()}  ·  Items: ${sentRows.length}`,
      headers: SERVICE_HEADERS,
      rows: sentRows,
      colWidths: [14, 24, 16, 20, 18, 22, 20],
    },
    {
      sheetName: "Replacement Stock",
      title: `${exportBrandName()} — Replacement Stock`,
      subtitle: `Date filter: ${dateLabel}  ·  Exported: ${new Date().toLocaleString()}  ·  Items: ${replacementRows.length}`,
      headers: REPLACEMENT_HEADERS,
      rows: replacementRows,
      colWidths: [24, 16, 20, 18, 12, 16, 20, 20, 14, 18, 16, 20, 18],
    },
  ]);
}
