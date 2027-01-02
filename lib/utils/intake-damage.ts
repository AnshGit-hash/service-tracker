// lib/utils/intake-damage.ts
// The two damage ticks of a unit in the create and edit RMA forms.
// No server or React imports.

import { isFlagSet } from "@/lib/utils/service-charges";

export interface DamageTicks {
  waterDamage?: boolean;
  physicalDamage?: boolean;
}

/** The line shown under the two ticks. */
export const DAMAGE_TICKS_HINT = "Charges may apply even in warranty. The slip will say so.";

/** Both ticks of a unit as real booleans; a missing tick is not ticked. Used when a new RMA is saved. */
export function readDamageTicks(unit: unknown): Required<DamageTicks> {
  const source = unit && typeof unit === "object" ? (unit as Record<string, unknown>) : {};
  return { waterDamage: isFlagSet(source.waterDamage), physicalDamage: isFlagSet(source.physicalDamage) };
}

/**
 * The ticks of a saved unit opened in Edit RMA, as real booleans.
 * A tick the server did not send is left out, so saving the form sends nothing for it
 * and the server keeps what is stored: an edit cannot clear a tick the form never saw.
 */
export function loadedDamageTicks(unit: unknown): DamageTicks {
  const ticks: DamageTicks = {};
  if (!unit || typeof unit !== "object") return ticks;
  const source = unit as Record<string, unknown>;
  if (source.waterDamage !== undefined) ticks.waterDamage = isFlagSet(source.waterDamage);
  if (source.physicalDamage !== undefined) ticks.physicalDamage = isFlagSet(source.physicalDamage);
  return ticks;
}
