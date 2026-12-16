// components/entitlements/error-codes.ts
// Every `code` of ARCHITECTURE P2.3.8 (plus VALIDATION from API.md L1) -> a user message.
// Copy comes from DESIGN section 6. Server text stays neutral (old apps show it verbatim);
// the web upgrades the wording by role. Never contains "account is inactive" (mobile
// treats that phrase as a forced sign-out).

import { isLimitKey, isModuleKey, limitLabel, moduleName, type LimitKey } from "./module-keys";
import type { Edition } from "./types";

export const API_ERROR_CODES = [
  "FEATURE_DISABLED", "LIMIT_REACHED", "ACCESS_READ_ONLY", "ACCESS_BLOCKED", "MODULE_DEPENDENCY",
  "MODULE_NOT_ENABLED", "EDITION_NOT_AVAILABLE", "SETUP_REQUIRED", "LICENSE_INVALID", "VALIDATION",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorBody {
  error?: string;
  code?: string;
  module?: string;
  resource?: string;
  limit?: number | null;
  usage?: number;
  readOnlyEndsOn?: string;
  keys?: string[];
  missing?: { module: string; requires: unknown }[];
  dependants?: { module: string; requiredBy: unknown }[];
  fields?: Record<string, string>;
  reason?: string;
}

export interface ErrorContext {
  /** Signed-in role. Firm admins (and the single-firm owner) get the stronger wording. */
  role?: string;
  edition?: Edition;
}

export interface DescribedError {
  /** Stable code when the body had a known one. */
  code: ApiErrorCode | null;
  message: string;
  /** Module named by the error, when valid. */
  module?: string;
  /** Entitlements are probably stale: callers refetch. */
  refreshEntitlements: boolean;
}

const isAdmin = (role?: string) => role === "firmAdmin" || role === "owner";
const isKnownCode = (c: unknown): c is ApiErrorCode => (API_ERROR_CODES as readonly string[]).includes(c as string);

export const NEUTRAL_FEATURE_DISABLED = "This feature is not available for your organization. Please contact your administrator.";

function formatDate(ymd?: string): string {
  const m = ymd && /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${m[3]} ${months[Number(m[2]) - 1]} ${m[1]}`;
}
export { formatDate as formatYmd };

const names = (keys: unknown[] | undefined) =>
  (keys ?? []).map((k) => (isModuleKey(k) ? moduleName(k) : String(k))).join(", ");

/** Maps an error response body to the message to show. Never throws. */
export function describeApiError(body: ApiErrorBody | null | undefined, ctx: ErrorContext = {}): DescribedError {
  const b = body ?? {};
  const code = isKnownCode(b.code) ? b.code : null;
  const fallback = b.error || "Something went wrong. Please try again.";
  const mod = isModuleKey(b.module) ? b.module : undefined;
  const make = (message: string, refresh = false): DescribedError => ({ code, message, module: mod, refreshEntitlements: refresh });

  switch (code) {
    case "FEATURE_DISABLED":
      if (isAdmin(ctx.role)) {
        return make(
          ctx.edition === "single-firm"
            ? "Not included in your license. Contact your provider."
            : "Not included in your plan. Contact your provider.",
          true,
        );
      }
      return make(NEUTRAL_FEATURE_DISABLED, true);
    case "LIMIT_REACHED": {
      const res = isLimitKey(b.resource) ? limitLabel(b.resource as LimitKey) : b.resource;
      if (res && typeof b.limit === "number") {
        return make(`Your firm has reached its limit of ${b.limit} ${res}. Ask your administrator to contact the provider.`, true);
      }
      return make(fallback, true);
    }
    case "ACCESS_READ_ONLY":
      return make("View only. Your plan ended, so you cannot add or change anything. Please contact your provider.", true);
    case "ACCESS_BLOCKED":
      return make("Your plan has ended. Please contact your provider.", true);
    case "MODULE_DEPENDENCY": {
      const detail = [
        b.missing?.length ? `Also needs: ${names(b.missing.map((m) => m.module))}.` : "",
        b.dependants?.length ? `Also turns off: ${names(b.dependants.map((d) => d.module))}.` : "",
      ].filter(Boolean).join(" ");
      return make(["These modules depend on each other.", detail].filter(Boolean).join(" "));
    }
    case "MODULE_NOT_ENABLED":
      return make(
        b.keys?.length
          ? `Permission for a module that is not enabled cannot be granted (${names(b.keys)}).`
          : "Permission for a module that is not enabled cannot be granted.",
        true,
      );
    case "EDITION_NOT_AVAILABLE":
      return make("Not found.");
    case "SETUP_REQUIRED":
      return make("This server has not been set up yet.");
    case "LICENSE_INVALID":
      return make("License problem. Please contact your administrator.", true);
    case "VALIDATION":
      return make(fallback);
    default:
      return make(fallback);
  }
}

/** Reads a failed fetch Response into a body. Safe on non-JSON bodies. */
export async function readApiError(res: Response): Promise<ApiErrorBody> {
  try {
    const data = await res.clone().json();
    return data && typeof data === "object" ? (data as ApiErrorBody) : {};
  } catch {
    return {};
  }
}

/** Codes that mean the firm's modules/state changed: refetch entitlements. */
export function shouldRefreshEntitlements(body: ApiErrorBody | null | undefined): boolean {
  const c = body?.code;
  return c === "FEATURE_DISABLED" || c === "ACCESS_READ_ONLY" || c === "ACCESS_BLOCKED" || c === "LIMIT_REACHED" || c === "LICENSE_INVALID";
}
