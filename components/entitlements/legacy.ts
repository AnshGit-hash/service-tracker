// components/entitlements/legacy.ts
// "Everything on" entitlements. Used when the server sends none (older server, endpoint
// missing, signed-out, master admin) so every screen behaves exactly as it does today, and
// as the base when a payload omits keys (customers / service centers get only branding).

import { LIMIT_KEYS, MODULE_KEYS, OPT_IN_MODULES, isLimitKey, isModuleKey, type LimitKey, type ModuleKey } from "./module-keys";
import type { AccessState, Entitlements, EnforcementMode } from "./types";

/** Every module on or off. An opt-in module is never "on" by default: only the server can say so. */
export function allModules(on = true): Record<ModuleKey, boolean> {
  const out = {} as Record<ModuleKey, boolean>;
  for (const k of MODULE_KEYS) out[k] = on && !OPT_IN_MODULES.includes(k);
  return out;
}

export function unlimited(): Record<LimitKey, number | null> {
  const out = {} as Record<LimitKey, number | null>;
  for (const k of LIMIT_KEYS) out[k] = null;
  return out;
}

export const LEGACY_ENTITLEMENTS: Entitlements = Object.freeze({
  edition: "saas",
  version: "legacy",
  source: "legacy-default",
  modules: allModules(true),
  limits: unlimited(),
  access: { state: "active" },
  setupNeeded: [],
  branding: { firmName: "", logoUrl: null, poweredBy: true },
  enforcement: { modules: "shadow", limits: "on" },
  masterOverride: false,
  monthlyRequestsUsed: null,
}) as Entitlements;

const mode = (v: unknown, fallback: EnforcementMode): EnforcementMode => (v === "on" || v === "shadow" || v === "off" ? v : fallback);
/** Accepts `usage.monthlyServiceRequests` as a number or `{ used }`. Anything else = unknown (never blocks). */
function monthlyUsed(usage: unknown): number | null {
  const v = (usage as { monthlyServiceRequests?: unknown } | null | undefined)?.monthlyServiceRequests;
  const n = typeof v === "number" ? v : (v as { used?: unknown } | null | undefined)?.used;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

const STATES: AccessState[] = ["active", "grace", "readOnly", "blocked"];

/**
 * Turns whatever the server sent into a complete Entitlements object.
 * - null / non-object  -> LEGACY_ENTITLEMENTS (everything on, as today)
 * - missing module key -> on (older server, or roles that only receive branding); an opt-in module -> off
 * - unknown module/limit keys are ignored (newer server)
 * - limits must be integer >= 0 or null; anything else -> null (unlimited)
 */
export function normalizeEntitlements(raw: unknown): Entitlements {
  if (!raw || typeof raw !== "object") return LEGACY_ENTITLEMENTS;
  const r = raw as {
    modules?: unknown; limits?: unknown; access?: unknown; setupNeeded?: unknown; edition?: unknown; firmId?: unknown;
    enforcement?: unknown; masterOverride?: unknown; usage?: unknown;
    version?: unknown; source?: unknown; plan?: unknown; license?: unknown; branding?: unknown; provider?: unknown;
  };

  const modules = allModules(true);
  if (r.modules && typeof r.modules === "object") {
    for (const [k, v] of Object.entries(r.modules as Record<string, unknown>)) {
      if (isModuleKey(k) && typeof v === "boolean") modules[k] = v;
    }
  }
  const limits = unlimited();
  if (r.limits && typeof r.limits === "object") {
    for (const [k, v] of Object.entries(r.limits as Record<string, unknown>)) {
      if (isLimitKey(k) && typeof v === "number" && Number.isInteger(v) && v >= 0) limits[k] = v;
    }
  }
  const a = (r.access && typeof r.access === "object" ? r.access : {}) as Record<string, unknown>;
  const b = (r.branding && typeof r.branding === "object" ? r.branding : {}) as Record<string, unknown>;
  const state: AccessState = STATES.includes(a.state as AccessState) ? (a.state as AccessState) : "active";
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

  return {
    edition: r.edition === "single-firm" ? "single-firm" : "saas",
    firmId: str(r.firmId),
    version: str(r.version) ?? "unknown",
    source: r.source === "plan" || r.source === "license" ? r.source : "legacy-default",
    plan: r.plan && typeof r.plan === "object" ? (r.plan as Entitlements["plan"]) : undefined,
    modules,
    limits,
    access: { state, expiresOn: str(a.expiresOn), graceEndsOn: str(a.graceEndsOn), readOnlyEndsOn: str(a.readOnlyEndsOn) },
    setupNeeded: Array.isArray(r.setupNeeded) ? r.setupNeeded.filter(isModuleKey) : [],
    license: r.license && typeof r.license === "object" ? (r.license as Entitlements["license"]) : undefined,
    branding: {
      firmName: str(b.firmName) ?? "",
      logoUrl: str(b.logoUrl) ?? null,
      poweredBy: b.poweredBy !== false,
    },
    enforcement: {
      modules: mode((r.enforcement as Record<string, unknown> | undefined)?.modules, "shadow"),
      limits: mode((r.enforcement as Record<string, unknown> | undefined)?.limits, "on"),
    },
    masterOverride: r.masterOverride === true,
    monthlyRequestsUsed: monthlyUsed(r.usage),
    provider: r.provider && typeof r.provider === "object" ? (r.provider as Entitlements["provider"]) : undefined,
  };
}
