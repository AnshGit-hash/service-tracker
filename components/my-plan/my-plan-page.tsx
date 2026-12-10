"use client";

// components/my-plan/my-plan-page.tsx
// "My plan" for firm admins (DESIGN screen 4): plan, end date, status, usage, features, provider
// contact, history. No prices and no purchase flow. Mounted from the firm-admin dashboard.

import { CheckCircle2, Clock, Lock, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEntitlements, useUsage } from "@/components/entitlements";
import { formatYmd } from "@/components/entitlements/error-codes";
import { LIMIT_KEYS, MODULE_KEYS, moduleDescription, moduleName, type LimitKey } from "@/components/entitlements/module-keys";
import type { AccessState, Usage } from "@/components/entitlements/types";
import { daysUntil } from "./history-format";
import { PlanHistory } from "./plan-history";

const ROW_LABEL: Record<LimitKey, string> = {
  employees: "Employees", engineers: "Engineers", monthlyServiceRequests: "Service requests this month",
  products: "Products", storageGb: "Storage", branches: "Branches",
};

const STATE_VIEW: Record<AccessState, { label: string; line: string; cls: string; Icon: typeof Clock }> = {
  active: { label: "Active", line: "", cls: "bg-green-500/15 text-green-300", Icon: CheckCircle2 },
  grace: { label: "Grace period", line: "Everything keeps working for now. Please contact your provider to renew.", cls: "bg-amber-500/15 text-amber-200", Icon: Clock },
  readOnly: { label: "View only", line: "You can view and export records, but not add or change anything.", cls: "bg-red-500/15 text-red-300", Icon: Lock },
  blocked: { label: "Ended", line: "Sign-in is paused. Please contact your provider.", cls: "bg-red-500/15 text-red-300", Icon: Lock },
};

function UsageRow({ k, limit, usage }: { k: LimitKey; limit: number | null; usage?: Usage }) {
  const label = ROW_LABEL[k];
  const unit = k === "storageGb" ? " GB" : "";
  const used = usage?.used;
  if (limit === 0) {
    return <div className="flex justify-between py-2 text-sm"><span className="text-gray-200">{label}</span><span className="text-gray-400">Not in your plan</span></div>;
  }
  if (limit === null) {
    return <div className="flex justify-between py-2 text-sm"><span className="text-gray-200">{label}</span><span className="text-gray-300">{used === undefined ? "" : `${used}${unit} used, `}Unlimited</span></div>;
  }
  const pct = used === undefined ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const word = used === undefined ? "" : used >= limit ? " - full" : pct >= 80 ? " - nearly full" : "";
  return (
    <div className="py-2">
      <div className="flex justify-between text-sm">
        <span className="text-gray-200">{label}</span>
        <span className="text-gray-300">{used === undefined ? `of ${limit}${unit}` : `${used} of ${limit}${unit} (${pct}%)${word}`}</span>
      </div>
      <div role="progressbar" aria-label={`${label} used`} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used ?? 0}
        className="mt-1 h-2 w-full rounded-full bg-gray-700 overflow-hidden">
        <div className={`h-full ${pct >= 100 ? "bg-red-500" : pct >= 80 ? "bg-amber-400" : "bg-green-500"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function MyPlanPage({ onClose }: { onClose?: () => void }) {
  const { entitlements: ent, provider } = useEntitlements();
  const { usage, loading, error } = useUsage(); // fetched when the page opens
  const license = ent.edition === "single-firm";
  const noun = license ? "license" : "plan";
  const view = STATE_VIEW[ent.access.state];
  const included = MODULE_KEYS.filter((k) => ent.modules[k] !== false);
  const notIncluded = MODULE_KEYS.length - included.length;
  const left = daysUntil(ent.access.expiresOn);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Your {noun}</h2>
          <p className="text-sm text-gray-400">What your firm can use and how much you have used. Your provider sets this.</p>
        </div>
        {onClose && <Button variant="outline" size="sm" onClick={onClose} className="border-gray-600 text-white bg-transparent hover:bg-gray-700"><X className="h-4 w-4 mr-1" aria-hidden /> Close</Button>}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-lg border border-gray-700 bg-gray-800 p-4">
          <div className="text-xs text-gray-400">{license ? "License" : "Plan"}</div>
          <div className="text-2xl font-bold text-white">{ent.plan?.name ?? (license ? "Lifetime" : "Standard")}</div>
          <div className="text-xs text-gray-400">Set by {provider.name ?? "your provider"}</div>
        </div>
        <div className="rounded-lg border border-gray-700 bg-gray-800 p-4">
          <div className="text-xs text-gray-400">{license ? "Free updates until" : "Plan ends on"}</div>
          <div className="text-2xl font-bold text-white">{ent.access.expiresOn ? formatYmd(ent.access.expiresOn) : license && ent.license?.updatesUntil ? formatYmd(ent.license.updatesUntil) : "No end date"}</div>
          <div className="text-xs text-gray-400">{left === null ? "" : left >= 0 ? `in ${left} day${left === 1 ? "" : "s"}` : `${-left} day${left === -1 ? "" : "s"} ago`}</div>
        </div>
        <div className="rounded-lg border border-gray-700 bg-gray-800 p-4">
          <div className="text-xs text-gray-400">Status</div>
          <div className="mt-1"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium ${view.cls}`}><view.Icon className="h-4 w-4" aria-hidden />{view.label}</span></div>
          <div className="mt-1 text-xs text-gray-400">{ent.access.state === "active" ? (notIncluded === 0 ? "Everything is on." : "Your plan is active.") : view.line}</div>
          {ent.access.state === "grace" && ent.access.graceEndsOn && <div className="text-xs text-amber-200">Full access until {formatYmd(ent.access.graceEndsOn)}.</div>}
          {ent.access.state === "readOnly" && ent.access.readOnlyEndsOn && <div className="text-xs text-red-300">Sign-in stops on {formatYmd(ent.access.readOnlyEndsOn)}.</div>}
        </div>
      </div>

      <section aria-labelledby="usage-h" className="rounded-lg border border-gray-700 bg-gray-800 p-4">
        <div className="flex items-baseline justify-between">
          <h3 id="usage-h" className="text-white font-semibold">Usage</h3>
          <span className="text-xs text-gray-400">Updated when you open this page.</span>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-amber-300">Usage could not be loaded. Limits are shown without counts.</p>}
        {loading && usage.length === 0 && <p role="status" className="mt-2 text-sm text-gray-400">Loading usage...</p>}
        <div className="mt-2 divide-y divide-gray-700">
          {LIMIT_KEYS.map((k) => <UsageRow key={k} k={k} limit={ent.limits[k]} usage={usage.find((u) => u.resource === k)} />)}
        </div>
      </section>

      <section aria-labelledby="features-h">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 id="features-h" className="text-white font-semibold">Features</h3>
          <span className="text-xs text-gray-400">{included.length} included, {notIncluded} not included</span>
        </div>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {MODULE_KEYS.map((k) => {
            const on = ent.modules[k] !== false;
            return (
              <li key={k} className="flex items-start gap-3 rounded-lg border border-gray-700 bg-gray-800 p-3">
                {on ? <CheckCircle2 className="h-5 w-5 text-green-400 shrink-0" aria-hidden /> : <Lock className="h-5 w-5 text-gray-500 shrink-0" aria-hidden />}
                <div className="flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-white">{moduleName(k)}</span>
                    <span className={`text-xs rounded-full px-2 py-0.5 ${on ? "bg-green-500/15 text-green-300" : "bg-gray-700 text-gray-300"}`}>{on ? "Included" : "Not included"}</span>
                  </div>
                  <p className="text-xs text-gray-400">{on ? moduleDescription(k) : `Not included. Contact your provider.`}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="help-h" className="rounded-lg border border-gray-700 bg-gray-800 p-4">
        <h3 id="help-h" className="text-white font-semibold">Need something changed?</h3>
        <p className="mt-1 text-sm text-gray-400">Contact your provider. They can change features and limits for you.</p>
        {(provider.name || provider.email || provider.phone) && <p className="mt-2 text-sm text-gray-200 flex flex-wrap gap-x-3 gap-y-1">
          {provider.name && <span>{provider.name}</span>}
          {provider.email && <a className="text-red-400 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500" href={`mailto:${provider.email}`}>{provider.email}</a>}
          {provider.phone && <a className="text-red-400 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500" href={`tel:${provider.phone.replace(/\s+/g, "")}`}>{provider.phone}</a>}
        </p>}
      </section>

      <PlanHistory />
    </div>
  );
}
