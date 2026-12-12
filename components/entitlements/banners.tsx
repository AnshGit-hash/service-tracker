"use client";

// components/entitlements/banners.tsx
// Access-state and limit banners (DESIGN screen 4). Mounted by the dashboards in T-131.
// Colours: filled controls use #dc2626 (red-600); #ef4444 only for text/icons/focus.

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Clock, Lock } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { formatYmd } from "./error-codes";
import { useEntitlements } from "./entitlements-provider";
import { LIMIT_KEYS, limitLabel, type LimitKey } from "./module-keys";
import type { Usage } from "./types";

const isAdmin = (role?: string) => role === "firmAdmin" || role === "owner";

function Banner({ tone, icon, title, children, action }: {
  tone: "warning" | "danger"; icon: React.ReactNode; title: string; children: React.ReactNode; action?: React.ReactNode;
}) {
  const cls = tone === "warning"
    ? "border-amber-500/40 bg-amber-500/10 text-amber-100"
    : "border-red-500/40 bg-red-500/10 text-red-100";
  return (
    <div role="alert" className={`flex items-start gap-3 rounded-md border px-4 py-3 text-sm ${cls}`}>
      <span aria-hidden className={tone === "warning" ? "mt-0.5 text-amber-300" : "mt-0.5 text-red-400"}>{icon}</span>
      <div className="flex-1"><span className="font-semibold">{title} </span>{children}</div>
      {action}
    </div>
  );
}

const DISMISS_KEY = "sc_grace_banner_dismissed_on";
const today = () => new Date().toISOString().slice(0, 10);

/** Grace (dismissible, returns daily) and read-only (always shown). Nothing for active/blocked. */
export function AccessBanner({ role }: { role?: string }) {
  const { entitlements: ent, provider, writesEnforced } = useEntitlements();
  const [dismissed, setDismissed] = useState(() => {
    try { return typeof window !== "undefined" && localStorage.getItem(DISMISS_KEY) === today(); } catch { return false; }
  });
  const { state, expiresOn, graceEndsOn, readOnlyEndsOn } = ent.access;
  const admin = isAdmin(role);

  if (ent.masterOverride) return null; // Founder session: no lifecycle notices
  if (state === "grace" && !dismissed) {
    return (
      <Banner
        tone="warning" icon={<Clock className="h-4 w-4" />}
        title={admin ? `Your plan ended on ${formatYmd(expiresOn)}.` : "Your organization's access is ending."}
        action={<button type="button" onClick={() => { try { localStorage.setItem(DISMISS_KEY, today()); } catch { /* ignore */ } setDismissed(true); }}
          className="rounded px-2 py-1 text-xs underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500">Dismiss for today</button>}
      >
        {admin
          ? `Everything keeps working until ${formatYmd(graceEndsOn)}. After that you can only view and export. Please contact your provider to renew${provider.email ? ` (${provider.email})` : ""}.`
          : `Your organization's access ends on ${formatYmd(graceEndsOn)}.`}
      </Banner>
    );
  }
  if (state === "readOnly" && writesEnforced) {
    return (
      <Banner tone="danger" icon={<Lock className="h-4 w-4" />} title="View and export only.">
        {admin
          ? `Your plan ended on ${formatYmd(expiresOn)}. You can view and download your records, but you cannot add or change anything. Sign-in stops on ${formatYmd(readOnlyEndsOn)}. Please contact your provider.`
          : "Your organization's access is read-only. You can view and export records. Please contact your administrator."}
      </Banner>
    );
  }
  return null;
}

/** True in read-only: dashboards disable create/edit and show the reason. */
export function useIsReadOnly(): boolean {
  const { entitlements, writesEnforced } = useEntitlements();
  return writesEnforced && entitlements.access.state === "readOnly";
}

// ---- Limits -----------------------------------------------------------------------------

export type LimitLevel = "ok" | "near" | "reached";

/** 80% => near, 100% => reached. null limit = unlimited => ok. A limit of 0 is reached. */
export function limitLevel(u: Pick<Usage, "limit" | "used">): LimitLevel {
  if (u.limit === null || u.limit === undefined) return "ok";
  if (u.used >= u.limit) return "reached";
  return u.used / u.limit >= 0.8 ? "near" : "ok";
}

/** GET /api/me/usage for firm admins / owners; refetched when the entitlements version changes. */
export function useUsage(): { usage: Usage[]; loading: boolean; error: boolean; reload: () => void } {
  const { entitlements, status } = useEntitlements();
  const { user } = useAuth(); // /api/me/usage is firm admin / owner only
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{ key: string; usage: Usage[]; error: boolean } | null>(null);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const eligible = status === "ready" && !!entitlements.firmId && isAdmin(user?.role);
  const key = `${entitlements.version}:${tick}`;

  useEffect(() => {
    if (!eligible) return;
    let cancelled = false;
    fetch("/api/me/usage", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const d = await r.json();
        if (!cancelled) setResult({ key, usage: Array.isArray(d?.usage) ? d.usage : [], error: false });
      })
      .catch(() => { if (!cancelled) setResult({ key, usage: [], error: true }); });
    return () => { cancelled = true; };
  }, [eligible, key]);

  return { usage: result?.usage ?? [], loading: eligible && result?.key !== key, error: !!result?.error, reload };
}

/**
 * Current-period monthly service-request count for any firm role. Uses `usage.monthlyServiceRequests` from the
 * entitlements payload when present, else the monthlyServiceRequests row of GET /api/me/usage. Unknown => null,
 * and callers must not block (the server enforces). Never reads the stale `firms.monthlyRequestCount` mirror.
 */
export function useMonthlyRequestsUsed(): number | null {
  const { entitlements, status } = useEntitlements();
  const [fetched, setFetched] = useState<{ version: string; used: number | null } | null>(null);
  const known = entitlements.monthlyRequestsUsed;
  const need = known === null && status === "ready" && !!entitlements.firmId;

  useEffect(() => {
    if (!need) return;
    let cancelled = false;
    fetch("/api/me/usage", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const d = await r.json();
        const row = Array.isArray(d?.usage) ? d.usage.find((u: Usage) => u.resource === "monthlyServiceRequests") : null;
        if (!cancelled) setFetched({ version: entitlements.version, used: typeof row?.used === "number" ? row.used : null });
      })
      .catch(() => { if (!cancelled) setFetched({ version: entitlements.version, used: null }); }); // not allowed / not there: do not block
    return () => { cancelled = true; };
  }, [need, entitlements.version]);

  if (known !== null) return known;
  return fetched && fetched.version === entitlements.version ? fetched.used : null;
}

/** One banner per limit at 80% / 100% (DESIGN copy `limit.reached`). Admins only. */
export function LimitBanners({ usage, role }: { usage: Usage[]; role?: string }) {
  const { writesEnforced } = useEntitlements();
  if (!isAdmin(role) || !writesEnforced) return null;
  return (
    <div className="space-y-2">
      {LIMIT_KEYS.map((k: LimitKey) => {
        const u = usage.find((x) => x.resource === k);
        if (!u || u.limit === null) return null;
        const level = limitLevel(u);
        if (level === "ok") return null;
        return level === "reached" ? (
          <Banner key={k} tone="danger" icon={<AlertTriangle className="h-4 w-4" />} title="Limit reached.">
            You have reached your limit of {u.limit} {limitLabel(k)}. You can still view, update and close existing records.
          </Banner>
        ) : (
          <Banner key={k} tone="warning" icon={<AlertTriangle className="h-4 w-4" />} title="Nearly full.">
            {u.used} of {u.limit} {limitLabel(k)} used ({u.percent ?? Math.round((u.used / u.limit) * 100)}%).
          </Banner>
        );
      })}
    </div>
  );
}
