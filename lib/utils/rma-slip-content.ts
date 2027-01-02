// lib/utils/rma-slip-content.ts
// What the RMA slip says about water and physical damage. Kept apart from the PDF
// drawing so it can be tested: the slip only places the text this file returns.

import { DAMAGE_NOTICE, damageLabel } from "@/lib/utils/status-details";

type SlipUnit = { problemDescription?: unknown; waterDamage?: unknown; physicalDamage?: unknown } | null | undefined;

/**
 * The Problem cell of one unit: the problem as typed and, for a marked unit, the
 * damage on a line of its own. "N/A" when there is neither. A unit that is not
 * marked prints exactly what it printed before the damage ticks existed.
 */
export function rmaSlipProblemText(unit: SlipUnit): string {
  const problem = unit?.problemDescription ? String(unit.problemDescription) : "";
  const damage = damageLabel(unit);
  if (!damage) return problem || "N/A";
  return problem.trim() ? `${problem.trim()}\n${damage}` : damage;
}

/** True when any unit of the RMA is marked with water or physical damage. */
export function rmaSlipHasDamage(serviceRequest: any): boolean {
  const products = Array.isArray(serviceRequest?.servicedProducts) ? serviceRequest.servicedProducts : [];
  return products.some(
    (product: any) => Array.isArray(product?.items) && product.items.some((unit: any) => damageLabel(unit) !== "")
  );
}

/**
 * The notice printed under the products table, or "" when no unit is marked.
 * It starts with "* " like the estimate note it is printed next to.
 */
export function rmaSlipDamageNotice(serviceRequest: any): string {
  return rmaSlipHasDamage(serviceRequest) ? `* ${DAMAGE_NOTICE}` : "";
}
