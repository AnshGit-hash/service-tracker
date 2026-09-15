// lib/utils/service-charges.ts
// Shared helpers for service-request collectible charges & payment summaries.

export type PaymentMode =
  | "cash"
  | "upi"
  | "card"
  | "bank_transfer"
  | "cheque"
  | "other";

export interface ServicePaymentRecord {
  _id?: any;
  amount: number;
  paymentMode: PaymentMode;
  paymentReference?: string;
  notes?: string;
  collectedAt: Date | string;
  collectedByUserId?: any;
  collectedByName?: string;
}

function toNumber(value: unknown): number {
  if (value == null || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const str = String(value).trim();
  // A value with any letter in it is a note or an identifier (e.g. a serial
  // number typed into the wrong field), never a real amount — stripping
  // non-digit characters from it and parsing what's left would silently
  // turn that text into a huge fake charge. Treat it as 0 instead.
  if (/[a-zA-Z]/.test(str)) return 0;
  const parsed = Number(str.replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Split `total` across `count` rows in paise so shares always sum exactly. */
export function allocateEvenly(total: number, count: number): number[] {
  if (count <= 0) return [];
  const cents = Math.round(Math.max(0, toNumber(total)) * 100);
  const base = Math.floor(cents / count);
  const remainder = cents % count;
  return Array.from({ length: count }, (_, i) => (base + (i < remainder ? 1 : 0)) / 100);
}

/** Prefer the latest non-reversed status-update entry per serial for a given status. */
export function latestDetailsByStatus(
  statusUpdates: any[] | undefined,
  status: string
): Record<string, any>[] {
  if (!Array.isArray(statusUpdates)) return [];
  const byItem = new Map<string, any>();
  const sorted = [...statusUpdates].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  for (const update of sorted) {
    if (update?.status !== status) continue;
    const details = update.details || {};
    if (details.reversed === true || details.voided === true) continue;
    const itemKey = String(details.item || update._id || Math.random());
    if (!byItem.has(itemKey)) byItem.set(itemKey, details);
  }
  return Array.from(byItem.values());
}

/**
 * Outbound (dispatch) courier charge, latest entry per item — never summed across
 * entries. An item can pick up more than one `gone_for_service` entry over its life
 * (staff re-recording the same status — e.g. correcting a mistake, or the app's only
 * form of "revert" for an item's status, which is just picking the earlier status
 * again), and each one carries forward the last-known charge as an editable default.
 * If that were summed instead of taking the latest, every re-record would inflate the
 * customer's bill. A terminal/replaced item's dispatch charge is instead recorded via
 * an `informationUpdated` entry (see transportChallan.service.ts) since it never
 * passes through `gone_for_service` — that's included here too, same latest-wins rule.
 */
function latestOutboundChargeDetails(statusUpdates: any[] | undefined): Record<string, any>[] {
  if (!Array.isArray(statusUpdates)) return [];
  const byItem = new Map<string, any>();
  const sorted = [...statusUpdates].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  for (const update of sorted) {
    const details = update?.details || {};
    if (details.reversed === true || details.voided === true) continue;
    const isOutboundBearing =
      update?.status === "gone_for_service" ||
      (update?.status === "informationUpdated" && toNumber(details.outboundCourierCharge) > 0);
    if (!isOutboundBearing) continue;
    const itemKey = String(details.item || update._id || Math.random());
    if (!byItem.has(itemKey)) byItem.set(itemKey, details);
  }
  return Array.from(byItem.values());
}

export interface CollectibleBreakdown {
  serviceCharge: number;
  courierCharge: number;
  otherCharges: number;
  amountDue: number;
  amountCollected: number;
  balanceDue: number;
  docketOutbound: Array<{
    serial?: string;
    docketNumber?: string;
    courierName?: string;
    outboundCourierCharge?: number;
  }>;
  returnDetails: Array<{
    serial?: string;
    inboundDocketNumber?: string;
    courierName?: string;
    inboundCourierCharge?: number;
    serviceChargeOnReturn?: number;
  }>;
}

/**
 * Computes how much the firm should collect from the customer for an RMA.
 * - Service charge: return/close charges, falling back to item + overall charges
 * - Courier charge: outbound (send-to-SC) + inbound (return-from-SC) courier charges
 */
export function getCollectibleBreakdown(serviceRequest: any): CollectibleBreakdown {
  const statusUpdates: any[] = serviceRequest?.statusUpdates || [];
  const payments: ServicePaymentRecord[] = Array.isArray(serviceRequest?.payments)
    ? serviceRequest.payments
    : [];

  const outboundDetails = latestOutboundChargeDetails(statusUpdates);
  const backDetails = latestDetailsByStatus(statusUpdates, "back_from_service");
  const closedDetails = [
    ...latestDetailsByStatus(statusUpdates, "closed"),
    ...latestDetailsByStatus(statusUpdates, "same_day_replacement"),
  ];

  let serviceCharge = 0;
  let courierCharge = 0;
  let otherCharges = 0;

  const docketOutbound = outboundDetails.map((d) => ({
    serial: d.item,
    docketNumber: d.docketNumber || d.trackingNumber || "",
    courierName: d.courierName || d.personName || "",
    outboundCourierCharge: toNumber(d.outboundCourierCharge),
  }));

  // Outbound courier is collectible from the customer — one charge per item
  // (the latest recorded amount), never summed across re-recorded entries.
  for (const d of outboundDetails) {
    courierCharge += toNumber(d.outboundCourierCharge);
  }

  const returnDetails = backDetails.map((d) => {
    const inbound = toNumber(d.inboundCourierCharge ?? d.courierCharge);
    // finalEstimate is a free-text notes field ("Final Estimate Notes" in the
    // UI) — it must never be read as a charge amount, even via toNumber's
    // own safety net.
    const svc = toNumber(d.serviceChargeOnReturn ?? d.repairCost);
    courierCharge += inbound;
    serviceCharge += svc;
    return {
      serial: d.item,
      inboundDocketNumber: d.inboundDocketNumber || d.docketNumber || "",
      courierName: d.courierName || d.personName || "",
      inboundCourierCharge: inbound,
      serviceChargeOnReturn: svc,
    };
  });

  // Terminal / replacement receives may post charges via informationUpdated
  // (item status does not move to back_from_service).
  const infoInbound = latestDetailsByStatus(statusUpdates, "informationUpdated").filter(
    (d) =>
      toNumber(d.inboundCourierCharge ?? d.courierCharge) > 0 ||
      toNumber(d.serviceChargeOnReturn ?? d.repairCost) > 0
  );
  for (const d of infoInbound) {
    // Avoid double-counting if the same serial already has a live back_from_service row
    if (backDetails.some((b) => String(b.item || "") === String(d.item || ""))) continue;
    const inbound = toNumber(d.inboundCourierCharge ?? d.courierCharge);
    const svc = toNumber(d.serviceChargeOnReturn ?? d.repairCost);
    courierCharge += inbound;
    serviceCharge += svc;
    returnDetails.push({
      serial: d.item,
      inboundDocketNumber: d.inboundDocketNumber || d.docketNumber || "",
      courierName: d.courierName || d.personName || "",
      inboundCourierCharge: inbound,
      serviceChargeOnReturn: svc,
    });
  }

  for (const d of closedDetails) {
    serviceCharge += toNumber(d.customerPayableCharge);
    serviceCharge += toNumber(d.totalAmount);
    otherCharges += toNumber(d.otherCharges);
  }

  // Fallback to intake estimates if no return/close charges were recorded yet
  if (serviceCharge <= 0) {
    const itemCharges = (serviceRequest?.servicedProducts || []).reduce(
      (sum: number, product: any) =>
        sum +
        (product.items || []).reduce(
          (itemSum: number, item: any) => itemSum + toNumber(item.serviceCharge),
          0
        ),
      0
    );
    serviceCharge =
      itemCharges + toNumber(serviceRequest?.overallServiceCharge);
  }

  const amountCollected = payments.reduce(
    (sum, p) => sum + toNumber(p.amount),
    0
  );
  const amountDue = Math.max(0, serviceCharge + courierCharge + otherCharges);
  const balanceDue = Math.max(0, amountDue - amountCollected);

  return {
    serviceCharge,
    courierCharge,
    otherCharges,
    amountDue,
    amountCollected,
    balanceDue,
    docketOutbound,
    returnDetails,
  };
}
