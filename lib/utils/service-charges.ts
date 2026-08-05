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
  const parsed = Number(String(value).replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Prefer the latest status-update entry per serial for a given status. */
function latestDetailsByStatus(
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
 * - Courier charge: inbound (return-from-service) courier charge
 */
export function getCollectibleBreakdown(serviceRequest: any): CollectibleBreakdown {
  const statusUpdates: any[] = serviceRequest?.statusUpdates || [];
  const payments: ServicePaymentRecord[] = Array.isArray(serviceRequest?.payments)
    ? serviceRequest.payments
    : [];

  const goneDetails = latestDetailsByStatus(statusUpdates, "gone_for_service");
  const backDetails = latestDetailsByStatus(statusUpdates, "back_from_service");
  const closedDetails = [
    ...latestDetailsByStatus(statusUpdates, "closed"),
    ...latestDetailsByStatus(statusUpdates, "same_day_replacement"),
  ];

  let serviceCharge = 0;
  let courierCharge = 0;
  let otherCharges = 0;

  const docketOutbound = goneDetails.map((d) => ({
    serial: d.item,
    docketNumber: d.docketNumber || d.trackingNumber || "",
    courierName: d.courierName || "",
    outboundCourierCharge: toNumber(d.outboundCourierCharge),
  }));

  const returnDetails = backDetails.map((d) => {
    const inbound = toNumber(d.inboundCourierCharge ?? d.courierCharge);
    const svc = toNumber(
      d.serviceChargeOnReturn ?? d.repairCost ?? d.finalEstimate
    );
    courierCharge += inbound;
    serviceCharge += svc;
    return {
      serial: d.item,
      inboundDocketNumber: d.inboundDocketNumber || d.docketNumber || "",
      courierName: d.courierName || "",
      inboundCourierCharge: inbound,
      serviceChargeOnReturn: svc,
    };
  });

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
