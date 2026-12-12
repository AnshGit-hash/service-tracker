// components/license/messages.ts
// Pure copy and logic for the license screens (T-191). No React, no fetch: unit-tested in tests/lic/unit/web-license.test.ts.
// Wording comes from docs/DESIGN.md 5.5 and 5.6. No prices, no plan names, and no contact details that are not in the license.

import { isLimitKey, isModuleKey, moduleName, type LimitKey } from "@/components/entitlements/module-keys";

export const LICENSE_REASONS = [
  "MALFORMED", "BAD_SIGNATURE", "UNKNOWN_KEY", "WRONG_EDITION", "WRONG_FIRM", "OLDER_THAN_INSTALLED", "WRONG_DOMAIN",
] as const;
export type LicenseReason = (typeof LICENSE_REASONS)[number];

export const isLicenseReason = (r: unknown): r is LicenseReason => (LICENSE_REASONS as readonly string[]).includes(r as string);

/** The code a person can read out on the phone (DESIGN section 6, "Reason codes"). */
export const REASON_CODE: Record<LicenseReason, string> = {
  MALFORMED: "LIC-MALFORMED",
  BAD_SIGNATURE: "LIC-SIGNATURE",
  UNKNOWN_KEY: "LIC-SIGNATURE",
  WRONG_EDITION: "LIC-SIGNATURE",
  WRONG_FIRM: "LIC-MISMATCH",
  OLDER_THAN_INSTALLED: "LIC-MISMATCH",
  WRONG_DOMAIN: "LIC-DOMAIN",
};

export interface ReasonContext {
  /** Wizard/paste: the host this copy runs at, and the host(s) the key is for. */
  appPublicHost?: string;
  licensedDomains?: string[];
  /** Provider name from the license, when present; otherwise "your provider". */
  provider?: string | null;
}

export interface ReasonCopy { title: string; body: string; code: string }

const who = (c: ReasonContext) => (c.provider ? c.provider : "your provider");

/** Plain-language error for each LICENSE_INVALID reason. Unknown or missing reasons get the generic one. */
export function reasonCopy(reason: unknown, ctx: ReasonContext = {}): ReasonCopy {
  const r = isLicenseReason(reason) ? reason : null;
  const code = r ? REASON_CODE[r] : "LIC-SIGNATURE";
  const p = who(ctx);
  switch (r) {
    case "MALFORMED":
      return {
        title: "This does not look like a license key.",
        body: `Copy the whole key again from the email you received, from the first line to the last, with no spaces at the start or end. If it still fails, contact ${p} and quote ${code}.`,
        code,
      };
    case "WRONG_DOMAIN": {
      const domains = ctx.licensedDomains?.filter(Boolean) ?? [];
      const madeFor = domains.length ? `It is made for ${domains.join(", ")}` : "It is made for a different address";
      const runningAt = ctx.appPublicHost ? `, but this copy is running at ${ctx.appPublicHost}` : ", but this copy is running somewhere else";
      return {
        title: "This key is for a different web address.",
        body: `${madeFor}${runningAt}. Open the software at the right address, or ask ${p} for a key for this address. Quote ${code}.`,
        code,
      };
    }
    case "WRONG_EDITION":
      return {
        title: "This key is for a different kind of SmartCare.",
        body: `It was not made for this installed copy. Check you pasted the key you received for this software, or ask ${p} for the right one. Quote ${code}.`,
        code,
      };
    case "UNKNOWN_KEY":
      return {
        title: "This key was not made by a trusted source.",
        body: `This copy does not recognise who signed the key. Ask ${p} for a new key, or check that this copy is the latest version. Quote ${code}.`,
        code,
      };
    case "WRONG_FIRM":
      return {
        title: "This key is for a different firm.",
        body: `Your features did not change. Quote ${code} to ${p}.`,
        code,
      };
    case "OLDER_THAN_INSTALLED":
      return {
        title: "This key is older than your current key.",
        body: `Your features did not change. Paste the newest key you were sent, or quote ${code} to ${p}.`,
        code,
      };
    case "BAD_SIGNATURE":
    default:
      return {
        title: "This key is not valid.",
        body: `It may have been changed or copied wrongly. Copy it again from the email you received, with no spaces at the start or end. If it still fails, contact ${p} and quote ${code}.`,
        code,
      };
  }
}

/** Reason lines for the License problem page (the key already installed has a problem, not a paste). */
export function problemCopy(reason: unknown): { summary: string; code: string } {
  const r = isLicenseReason(reason) ? reason : null;
  const code = r ? REASON_CODE[r] : "LIC-SIGNATURE";
  switch (r) {
    case "WRONG_DOMAIN":
      return { summary: "This copy of SmartCare cannot start because its license does not match this web address.", code };
    case "MALFORMED":
    case "BAD_SIGNATURE":
    case "UNKNOWN_KEY":
    case "WRONG_EDITION":
      return { summary: "This copy of SmartCare cannot start because its license key is missing or not valid.", code };
    case "WRONG_FIRM":
    case "OLDER_THAN_INSTALLED":
      return { summary: "This copy of SmartCare cannot start because its license key does not match this install.", code };
    default:
      return { summary: "This copy of SmartCare cannot start because of a problem with its license.", code: r ? code : "" };
  }
}

export const RECOVERY_REASONS = ["BAD_SIGNATURE", "WRONG_LICENSE", "WRONG_DOMAIN", "EXPIRED", "USED"] as const;
export type RecoveryReason = (typeof RECOVERY_REASONS)[number];

export function recoveryCopy(reason: unknown): string {
  switch (reason) {
    case "BAD_SIGNATURE":
      return "This recovery code is not valid. It may have been changed or copied wrongly. Copy it again exactly as you received it.";
    case "WRONG_LICENSE":
      return "This recovery code was made for a different install, so it cannot be used here.";
    case "WRONG_DOMAIN":
      return "This recovery code was made for a different web address. Open the software at your own address and try again.";
    case "EXPIRED":
      return "This recovery code has expired. Codes work for 48 hours. Ask your provider for a new one.";
    case "USED":
      return "This recovery code has already been used. Ask your provider for a new one if you still need to reset the password.";
    default:
      return "That recovery code did not work. Check it and try again, or ask your provider for a new one.";
  }
}

/* ------------------------------------------------------------------ updates-until */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-10" -> "10 Dec 2026". Anything else is returned unchanged (never throws). */
export function formatYmd(ymd: unknown): string {
  if (typeof ymd !== "string") return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return ymd;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** Today on the IST calendar as YYYY-MM-DD (the business time zone, API.md). */
export function todayIst(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** True once `updatesUntil` is in the past. Prefers the server's flag when it is sent. */
export function updatesEnded(updatesUntil: string | null | undefined, updatesActive?: boolean, now: Date = new Date()): boolean {
  if (typeof updatesActive === "boolean") return !updatesActive;
  if (!updatesUntil || !/^\d{4}-\d{2}-\d{2}/.test(updatesUntil)) return false;
  return updatesUntil.slice(0, 10) < todayIst(now);
}

/** Informational note for the License page. null while updates are still included. Never alarming, never a warning. */
export function updatesNote(updatesUntil: string | null | undefined, updatesActive?: boolean, now: Date = new Date()): string | null {
  if (!updatesEnded(updatesUntil, updatesActive, now)) return null;
  const when = formatYmd(updatesUntil);
  return `Updates and support ended${when ? ` on ${when}` : ""}. The software keeps working with everything listed here. New versions are not included. Contact your provider if you want updates again.`;
}

/** Wizard step 1 version of the same note. */
export function wizardUpdatesNote(updatesUntil: string): string {
  return `Your free updates ended on ${formatYmd(updatesUntil)}. The software still works fully, with everything listed below. You just will not receive new versions unless you renew support.`;
}

/* ------------------------------------------------------------------ provider contact */

export interface ProviderInfo { name: string | null; email: string | null; phone: string | null; /** false = read from the stored license without a signature check (shown with a note). Absent = not said. */ verified?: boolean }
export const NO_PROVIDER: ProviderInfo = { name: null, email: null, phone: null };

const clean = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Reads `provider` defensively from any payload. Nothing is ever made up: a missing field stays null. */
export function readProvider(source: unknown): ProviderInfo {
  const p = source && typeof source === "object" ? (source as { provider?: unknown }).provider : null;
  if (!p || typeof p !== "object") return NO_PROVIDER;
  const o = p as Record<string, unknown>;
  const verified = (source as { providerVerified?: unknown }).providerVerified;
  return { name: clean(o.name), email: clean(o.email), phone: clean(o.phone), ...(typeof verified === "boolean" ? { verified } : {}) };
}

/** Only these shapes become mailto:/tel: links; anything else stays plain text (the contact comes from outside before sign-in). */
export const isPlainEmail = (v: string): boolean => /^[^\s@<>"'()]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v);
export const isPlainPhone = (v: string): boolean => /^\+?[0-9][0-9 ()-]{5,19}$/.test(v);
export const UNVERIFIED_CONTACT_NOTE = "Contact details from the stored license (not verified)";

export const hasContact = (p: ProviderInfo): boolean => Boolean(p.email || p.phone);

/** What to say when the license carries no contact. */
export const NO_CONTACT_TEXT = "Contact details were not included with this license. Please contact the company that sold you this software.";

/** Plain-text contact line for tests and for the page. Empty when there is nothing to show. */
export function contactLine(p: ProviderInfo): string {
  if (!hasContact(p)) return "";
  const parts = [p.email, p.phone].filter(Boolean).join(", ");
  return `${p.name ? `${p.name}: ` : "Contact: "}${parts}`;
}

/* ------------------------------------------------------------------ limits and modules */

const LIMIT_NAMES: Record<LimitKey, string> = {
  employees: "Employees",
  engineers: "Engineers",
  monthlyServiceRequests: "Service requests this month",
  products: "Products",
  storageGb: "Storage (GB)",
  branches: "Branches",
};
export const limitName = (k: string): string => (isLimitKey(k) ? LIMIT_NAMES[k] : k);

export interface LimitRow { resource: string; limit: number | null; used: number; percent: number | null }

export function limitText(r: LimitRow): string {
  return r.limit === null ? `${r.used} used, no limit` : `${r.used} of ${r.limit} used`;
}
export function limitPercent(r: LimitRow): number | null {
  if (r.limit === null) return null;
  if (typeof r.percent === "number") return Math.max(0, Math.min(100, r.percent));
  return r.limit === 0 ? 100 : Math.max(0, Math.min(100, Math.round((r.used / r.limit) * 100)));
}

/** Names of the modules a license switches on. Unknown keys are ignored (US-015). */
export function moduleLists(modules: Record<string, boolean> | undefined): { on: string[]; off: string[] } {
  const on: string[] = [];
  const off: string[] = [];
  for (const [k, v] of Object.entries(modules ?? {})) {
    if (!isModuleKey(k)) continue;
    (v ? on : off).push(moduleName(k));
  }
  return { on, off };
}

/* ------------------------------------------------------------------ wizard gating */

export const WIZARD_STEPS = ["license", "domain", "owner", "firm", "integrations", "health", "complete"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export const STEP_LABEL: Record<WizardStep, string> = {
  license: "License", domain: "Web address", owner: "Owner login", firm: "Your firm",
  integrations: "Connections", health: "Health check", complete: "Done",
};

export type StepStatus = "done" | "todo";
export type SetupSteps = Partial<Record<Exclude<WizardStep, "complete">, StepStatus>>;

/** The first step that is not done. "complete" when every step before it is done. */
export function firstOpenStep(steps: SetupSteps | undefined): WizardStep {
  for (const s of WIZARD_STEPS) {
    if (s === "complete") return "complete";
    if (steps?.[s] !== "done") return s;
  }
  return "complete";
}

/** A step can be opened only when every step before it is done. Going back is always allowed. */
export function canEnterStep(target: WizardStep, steps: SetupSteps | undefined): boolean {
  return WIZARD_STEPS.indexOf(target) <= WIZARD_STEPS.indexOf(firstOpenStep(steps));
}

/** POST /api/setup/complete answers 409 unless these three are done (API.md L4). */
export function canComplete(steps: SetupSteps | undefined): boolean {
  return steps?.license === "done" && steps?.owner === "done" && steps?.firm === "done";
}

/** 12 characters or more, letters and digits (API.md L4; DESIGN says 10, the API is stricter and wins). */
export const MIN_PASSWORD = 12;
export function passwordProblem(pw: string, again: string): string | null {
  if (pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Mix letters and numbers.";
  if (pw !== again) return "The two passwords are not the same.";
  return null;
}
export type Strength = "weak" | "ok" | "good";
export function passwordStrength(pw: string): Strength {
  const ok = pw.length >= MIN_PASSWORD && /[A-Za-z]/.test(pw) && /\d/.test(pw);
  if (!ok) return pw.length >= 8 ? "ok" : "weak";
  return pw.length >= 16 || /[^A-Za-z0-9]/.test(pw) ? "good" : "ok";
}

export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const LOGO_TOO_BIG = "That picture is too big. Use one under 2 MB.";

/** Skipped integrations show "Setup needed" on the Done step. */
export function stillToDo(skipped: { whatsapp: boolean; email: boolean }): string[] {
  const out: string[] = [];
  if (skipped.whatsapp) out.push("Connect WhatsApp (shows 'Setup needed' until then)");
  if (skipped.email) out.push("Connect email (shows 'Setup needed' until then)");
  out.push("Add your staff", "Save your recovery note");
  return out;
}
