"use client";

// components/entitlements/gate.tsx
// Write gating for dashboards: read-only state and limits. Disabled (never hidden) with a reason
// (Founder decision). Exports are reads and stay enabled: do not gate them.

import { useCallback } from "react";
import { useEntitlements } from "./entitlements-provider";
import { limitLabel, type LimitKey } from "./module-keys";
import type { Entitlements, Usage } from "./types";

export const READ_ONLY_REASON = "View only. Your plan ended, so you cannot add or change anything. Please contact your provider.";

export interface Gate { disabled: boolean; reason?: string }

export function limitReason(limit: number, key: LimitKey): string {
  return `Your firm has reached its limit of ${limit} ${limitLabel(key)}. Ask your administrator to contact the provider.`;
}

/**
 * Returns `gate(limitKey?, usedFallback?)`.
 * - read-only => disabled (reason: view only)
 * - limit reached => disabled (reason: limit message). `used` comes from /api/me/usage when the
 *   caller has it, else from `usedFallback` (e.g. a count the screen already holds).
 * Unlimited (null) or an unknown count never disables: the server stays the real gate.
 */
/** True when the client should refuse writes itself: server limits enforcement "on" and not a Founder override. */
export function writesAreEnforced(ent: Pick<Entitlements, "enforcement" | "masterOverride">): boolean {
  return ent.enforcement.limits === "on" && !ent.masterOverride;
}

/** Pure core of `gate()`. Exported for tests. */
export function evaluateGate(
  ent: Entitlements, usage: Usage[], limitKey?: LimitKey, usedFallback?: number, isLegacyFallback = false,
): Gate {
  if (!writesAreEnforced(ent)) return { disabled: false };
  if (ent.access.state === "readOnly") return { disabled: true, reason: READ_ONLY_REASON };
  if (limitKey && !isLegacyFallback) {
    const limit = ent.limits[limitKey];
    const used = usage.find((u) => u.resource === limitKey)?.used ?? usedFallback;
    if (limit !== null && limit !== undefined && used !== undefined && used >= limit) {
      return { disabled: true, reason: limitReason(limit, limitKey) };
    }
  }
  return { disabled: false };
}

/**
 * Returns `gate(limitKey?, usedFallback?)`. Read-only and limit disabling apply only when the server enforces
 * limits and the lifecycle (enforcement.limits === "on") and this is not a Founder override session.
 * An unknown count never disables: the server stays the real gate.
 */
export function useWriteGate(usage: Usage[] = []) {
  const { entitlements, isLegacyFallback } = useEntitlements();
  return useCallback(
    (limitKey?: LimitKey, usedFallback?: number): Gate => evaluateGate(entitlements, usage, limitKey, usedFallback, isLegacyFallback),
    [entitlements, usage, isLegacyFallback],
  );
}

/**
 * Wraps a (possibly disabled) control so the reason shows on hover, even though disabled
 * buttons swallow pointer events, and is announced to screen readers.
 */
export function Gated({ gate, children }: { gate: Gate; children: React.ReactNode }) {
  if (!gate.disabled || !gate.reason) return <>{children}</>;
  return (
    <span title={gate.reason} className="inline-flex" aria-label={undefined}>
      {children}
      <span className="sr-only">{gate.reason}</span>
    </span>
  );
}
