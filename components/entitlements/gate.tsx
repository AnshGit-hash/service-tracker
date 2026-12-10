"use client";

// components/entitlements/gate.tsx
// Write gating for dashboards: read-only state and limits. Disabled (never hidden) with a reason
// (Founder decision). Exports are reads and stay enabled: do not gate them.

import { useCallback } from "react";
import { useEntitlements } from "./entitlements-provider";
import { limitLabel, type LimitKey } from "./module-keys";
import type { Usage } from "./types";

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
export function useWriteGate(usage: Usage[] = []) {
  const { entitlements, isLegacyFallback } = useEntitlements();
  const readOnly = entitlements.access.state === "readOnly";
  return useCallback((limitKey?: LimitKey, usedFallback?: number): Gate => {
    if (readOnly) return { disabled: true, reason: READ_ONLY_REASON };
    if (limitKey && !isLegacyFallback) {
      const limit = entitlements.limits[limitKey];
      const used = usage.find((u) => u.resource === limitKey)?.used ?? usedFallback;
      if (limit !== null && limit !== undefined && used !== undefined && used >= limit) {
        return { disabled: true, reason: limitReason(limit, limitKey) };
      }
    }
    return { disabled: false };
  }, [readOnly, isLegacyFallback, entitlements.limits, usage]);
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
