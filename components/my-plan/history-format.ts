// components/my-plan/history-format.ts
// Turns one plan-history entry (API.md L1 GET /api/firm-admin/plan-history) into a sentence for
// the firm admin. Pure: no internal notes, no emails, never throws on an unknown action.

import { formatYmd } from "@/components/entitlements/error-codes";
import { isLimitKey, isModuleKey, limitLabel, moduleName } from "@/components/entitlements/module-keys";

export interface PlanHistoryItem {
  at: string;
  action: string;
  item?: string | null;
  before?: unknown;
  after?: unknown;
  by?: string | null;
  note?: string | null;
}

const value = (v: unknown) => (v === null || v === undefined ? "Unlimited" : String(v));
const ymd = (v: unknown) => (typeof v === "string" ? formatYmd(v.slice(0, 10)) || v : String(v ?? ""));

export function describeHistoryItem(h: PlanHistoryItem): string {
  const item = h.item ?? "";
  switch (h.action) {
    case "module.set": {
      const name = isModuleKey(item) ? moduleName(item) : item || "A feature";
      return `${name} turned ${h.after === false ? "off" : "on"}`;
    }
    case "limit.set": {
      const name = isLimitKey(item) ? limitLabel(item) : item || "A limit";
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      return `${label} limit changed from ${value(h.before)} to ${value(h.after)}`;
    }
    case "expiry.set":
      return h.after ? `Plan end date set to ${ymd(h.after)}` : "Plan end date removed";
    case "lifecycle.set":
      return "Grace and view-only periods changed";
    case "template.apply":
      return typeof h.after === "string" && h.after ? `Plan changed to ${h.after}` : "Plan changed";
    case "template.propagate":
      return "Plan updated by your provider";
    case "migration.legacy":
      return "Plan set up";
    case "license.install":
    case "license.reissue":
      return "License updated";
    default:
      return item ? `${h.action.replace(/[._]/g, " ")}: ${item}` : h.action.replace(/[._]/g, " ");
  }
}

export function formatHistoryDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);
}

/** Whole days from today (IST calendar) to a YYYY-MM-DD date; negative when past. null when unparseable. */
export function daysUntil(ymdDate: string | undefined, now: Date = new Date()): number | null {
  if (!ymdDate || !/^\d{4}-\d{2}-\d{2}$/.test(ymdDate)) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  return Math.round((Date.parse(`${ymdDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}
