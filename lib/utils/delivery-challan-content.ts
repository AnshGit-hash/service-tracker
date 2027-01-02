// lib/utils/delivery-challan-content.ts
// What the delivery challan says about each unit and what it asks the customer to
// pay. Kept apart from the PDF drawing so it can be tested, and so the amounts come
// from the same calculation as the balance on screen (lib/utils/service-charges.ts).

import { computeCharges, parseAmount, type UnitHistoryRows } from "@/lib/utils/service-charges";

const rupees = (amount: number) => `Rs. ${amount.toFixed(2)}`;

/**
 * The "Resolution Details" text for one unit: how it went out and came back, then
 * how it was closed. `serviceCenterRemarks` is what the service center did, when
 * the unit came back on a transport challan.
 */
export function deliveryChallanUnitText(rows: UnitHistoryRows, serviceCenterRemarks = ""): string {
  let text = "";

  const sent = rows.dispatch?.details;
  if (sent) {
    if (sent.docketNumber || sent.trackingNumber) text += `Outbound Docket: ${sent.docketNumber || sent.trackingNumber}\n`;
    if (sent.courierName) text += `Courier (Out): ${sent.courierName}\n`;
  }

  const back = rows.returned?.details;
  if (back) {
    if (back.inboundDocketNumber || back.docketNumber) text += `Return Docket: ${back.inboundDocketNumber || back.docketNumber}\n`;
    if (back.courierName) text += `Courier (Return): ${back.courierName}\n`;
    const returnCourier = parseAmount(back.inboundCourierCharge ?? back.courierCharge);
    if (returnCourier !== 0) text += `Return Courier Charge: ${rupees(returnCourier)}\n`;
    const returnService = parseAmount(back.serviceChargeOnReturn ?? back.repairCost);
    if (returnService !== 0) text += `Service Charge (Return): ${rupees(returnService)}\n`;
    if (serviceCenterRemarks) text += `Service Center Remarks: ${serviceCenterRemarks}\n`;
  }

  if (!rows.closing) return text.trim() || "Details not available.";

  const details = rows.closing.details || {};
  if (details.resolution) text += `Resolution: ${details.resolution}\n`;
  if (details.handoverNotes) text += `Notes: ${details.handoverNotes}\n`;
  if (Array.isArray(details.partsAndServices) && details.partsAndServices.length > 0) {
    text += `Parts: ${details.partsAndServices.map((p: any) => `${p.name} (Rs. ${p.cost})`).join(", ")}\n`;
  }
  if (Array.isArray(details.replacements) && details.replacements.length > 0) {
    text += `Replacements: ${details.replacements.map((r: any) => `${r.oldSerial} -> ${r.newSerial}`).join(", ")}\n`;
  }
  const payable = parseAmount(details.customerPayableCharge);
  if (payable !== 0) text += `Payable Charge: ${rupees(payable)}\n`;
  if (details.chargeNotes) text += `Charge Notes: ${details.chargeNotes}\n`;
  if (details.reason) text += `Reason: ${details.reason}\n`;
  if (details.paymentMode) text += `Payment Mode: ${details.paymentMode}\n`;
  if (details.paymentReference) text += `Payment Ref: ${details.paymentReference}\n`;

  return text.trim() || "Status updated without details.";
}

export interface ChallanChargeRow {
  label: string;
  amount: string;
  bold: boolean;
}

/**
 * The charges table at the foot of the delivery challan, or [] when the customer
 * owes nothing. The figures are the ones the balance on screen shows.
 */
export function deliveryChallanChargeRows(serviceRequest: any): ChallanChargeRow[] {
  const charges = computeCharges(serviceRequest);
  const nothingToShow =
    charges.amountDue <= 0 &&
    charges.serviceCharge <= 0 &&
    charges.courierCharge <= 0 &&
    charges.otherCharges <= 0;
  if (nothingToShow) return [];

  const rows: ChallanChargeRow[] = [
    { label: "Service Charges:", amount: rupees(charges.serviceCharge), bold: false },
    { label: "Courier / Delivery Charges:", amount: rupees(charges.courierCharge), bold: false },
  ];
  if (charges.otherCharges !== 0) {
    rows.push({ label: "Other Charges:", amount: rupees(charges.otherCharges), bold: false });
  }
  rows.push({ label: "Total Amount to Collect:", amount: rupees(charges.amountDue), bold: true });
  return rows;
}
