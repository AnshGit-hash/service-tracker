import { exportBrandName } from "@/components/branding/brand-store";
import {
  exportStyledWorkbook,
  formatDateRangeLabel,
  formatExportDateTime,
} from "@/lib/export-workbook";

function formatStatus(status?: string) {
  return String(status || "open").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function exportTransportChallansToXlsx(params: {
  challans: any[];
  receivedHistory?: any[];
  dateFrom?: string;
  dateTo?: string;
}): number {
  const { challans, receivedHistory = [], dateFrom, dateTo } = params;
  const dateLabel = formatDateRangeLabel(dateFrom, dateTo);
  const today = new Date().toISOString().split("T")[0];

  const challanHeaders = [
    "Challan No",
    "Status",
    "Created Date",
    "Service Center",
    "Created By",
    "Weight",
    "RMA Code",
    "Customer",
    "Product",
    "Model",
    "Serial Number",
    "Problem",
    "Received",
    "Receive Action",
    "Repair Cost",
    "New Serial",
    "Received At",
    "Notes",
  ];

  const challanRows: Array<Array<string | number>> = [];
  for (const challan of challans) {
    const items = Array.isArray(challan.items) && challan.items.length > 0 ? challan.items : [{}];
    for (const item of items) {
      challanRows.push([
        challan.challanNumber || "—",
        formatStatus(challan.status),
        formatExportDateTime(challan.createdAt),
        challan.serviceCenterName || "—",
        challan.createdByName || "—",
        challan.weight || "—",
        item.rmaCode || "—",
        item.customerName || "—",
        item.productName || "—",
        item.modelNo || "—",
        item.serialNumber || "—",
        item.problemDescription || "—",
        item.received ? "Yes" : "No",
        item.receiveDetails?.action ? formatStatus(item.receiveDetails.action) : "—",
        Number(item.receiveDetails?.repairCost || 0),
        item.receiveDetails?.newSerialNumber || "—",
        formatExportDateTime(item.receiveDetails?.receivedAt),
        challan.notes || "—",
      ]);
    }
  }

  const historyHeaders = [
    "Received Date",
    "Challan No",
    "Service Center",
    "RMA Code",
    "Customer",
    "Product",
    "Model",
    "Serial Number",
    "New Serial",
    "Action",
    "Repair Cost",
    "Remarks",
  ];

  const historyRows = receivedHistory.map((item) => [
    formatExportDateTime(item.receivedAt),
    item.challanNumber || "—",
    item.serviceCenterName || "—",
    item.rmaCode || "—",
    item.customerName || "—",
    item.productName || "—",
    item.modelNo || "—",
    item.serialNumber || "—",
    item.newSerialNumber || "—",
    item.action ? formatStatus(item.action) : "—",
    Number(item.repairCost || 0),
    item.remarks || "—",
  ]);

  return exportStyledWorkbook(`transport_challans_${today}.xlsx`, [
    {
      sheetName: "Transport Challans",
      title: `${exportBrandName()} — Transport Challans`,
      subtitle: `Date filter: ${dateLabel}  ·  Exported: ${new Date().toLocaleString()}  ·  Item rows: ${challanRows.length}`,
      headers: challanHeaders,
      rows: challanRows,
      colWidths: [16, 16, 20, 22, 18, 10, 14, 20, 22, 16, 20, 32, 12, 16, 12, 16, 20, 28],
      wrapCols: [11, 17],
    },
    {
      sheetName: "Received History",
      title: `${exportBrandName()} — Transport Challan Received History`,
      subtitle: `Date filter: ${dateLabel}  ·  Exported: ${new Date().toLocaleString()}  ·  Rows: ${historyRows.length}`,
      headers: historyHeaders,
      rows: historyRows,
      colWidths: [20, 16, 22, 14, 20, 22, 16, 20, 16, 16, 12, 28],
      wrapCols: [11],
    },
  ]);
}
