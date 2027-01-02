// tests/unit/helpers/legacy-delivery-challan.ts
// What the delivery challan printed for a unit before the status forms changed (step 3):
// `deliveryChallanUnitText` from `git show HEAD:lib/utils/delivery-challan-content.ts` at f4aa9c4,
// unchanged. The tests require old units to print the same lines. Do not edit it.

import { parseAmount, type UnitHistoryRows } from "./legacy-charges";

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
