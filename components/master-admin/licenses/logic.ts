// components/master-admin/licenses/logic.ts
// Pure logic for the license issuer (T-192): form defaults, validation, request bodies, reductions, dates, wording.
// No React, no fetch. Module and limit rules come from lib/modules through ../logic (never duplicated here).

import { LIMIT_KEYS, MODULE_KEYS } from "@/lib/modules";
import { MasterAdminApiError } from "../errors";
import { formatDay, limitLabel, moduleName } from "../logic";
import type { LimitKey, LimitMap, ModuleFlagMap, ModuleKey } from "../types";
import type { Hosting, IssueBody, LicenseDetail, LicensePayloadView, ReissueBody, Reduction } from "./types";

export interface IssueForm {
  legalName: string; contactName: string; email: string; phone: string; address: string;
  hosting: Hosting; domains: string[];
  modules: ModuleFlagMap; limits: LimitMap;
  updatesUntil: string; whiteLabel: boolean; notes: string;
  revocationCheck: boolean; warnDays: string;
  directoryEnabled: boolean; directoryCode: string;
  providerName: string; providerEmail: string; providerPhone: string;
}

export const noModules = (): ModuleFlagMap => Object.fromEntries(MODULE_KEYS.map((k) => [k, false])) as ModuleFlagMap;
export const unlimited = (): LimitMap => Object.fromEntries(LIMIT_KEYS.map((k) => [k, null])) as LimitMap;

/** Same calendar day one year on (29 Feb rolls to 28 Feb). */
export function addMonthsIso(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
export const todayUtc = (now: Date = new Date()) => now.toISOString().slice(0, 10);

export function emptyForm(now: Date = new Date()): IssueForm {
  return {
    legalName: "", contactName: "", email: "", phone: "", address: "", hosting: "self", domains: [],
    modules: noModules(), limits: unlimited(), updatesUntil: addMonthsIso(todayUtc(now), 12), whiteLabel: false, notes: "",
    revocationCheck: false, warnDays: "7", directoryEnabled: false, directoryCode: "",
    providerName: "", providerEmail: "", providerPhone: "",
  };
}

/* ---- domains: the same rule as the signed schema (lower-case host name, no scheme, port or wildcard) ---- */
const HOST = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
export const DOMAIN_INVALID = "That does not look like a web address. Use the form service.firm.com";
export const DOMAIN_NONE = "Add at least one domain.";
export function normalizeDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}
/** null when fine, else the message. `existing` guards duplicates. */
export function domainProblem(raw: string, existing: string[]): string | null {
  const d = normalizeDomain(raw);
  if (!d || d.length > 253 || !HOST.test(d) || !d.includes(".") && d !== "localhost") return DOMAIN_INVALID;
  if (existing.includes(d)) return "That address is already in the list.";
  if (existing.length >= 20) return "At most 20 domains.";
  return null;
}

const DIRECTORY_CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
const EMAIL = /^\S+@\S+\.\S+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (v: string) => DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Field-level problems of the form; empty object = ready to review. */
export function validateForm(f: IssueForm, now: Date = new Date()): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.legalName.trim()) e.legalName = "Enter the firm's legal name.";
  if (f.email.trim() && !EMAIL.test(f.email.trim())) e.email = "Enter a valid email address.";
  if (f.domains.length === 0) e.domains = DOMAIN_NONE;
  if (!isRealDate(f.updatesUntil)) e.updatesUntil = "Choose a date.";
  else if (f.updatesUntil < todayUtc(now)) e.updatesUntil = "Must not be in the past.";
  const w = Number(f.warnDays);
  if (!/^\d{1,2}$/.test(f.warnDays.trim()) || w > 90) e.warnDays = "A whole number from 0 to 90.";
  if (f.directoryEnabled && f.directoryCode.trim() && !DIRECTORY_CODE.test(f.directoryCode.trim().toUpperCase())) e.directoryCode = "6 characters, no 0 O 1 I L.";
  const anyProvider = f.providerEmail.trim() || f.providerPhone.trim();
  if (anyProvider && !f.providerName.trim()) e.providerName = "Add a name for the support contact.";
  if (f.providerEmail.trim() && !EMAIL.test(f.providerEmail.trim())) e.providerEmail = "Enter a valid email address.";
  return e;
}

const opt = (v: string) => (v.trim() ? v.trim() : undefined);

export function buildIssueBody(f: IssueForm): IssueBody {
  const provider = f.providerName.trim()
    ? { name: f.providerName.trim(), email: opt(f.providerEmail) ?? null, phone: opt(f.providerPhone) ?? null }
    : undefined;
  return {
    firm: { legalName: f.legalName.trim(), contactName: opt(f.contactName), email: opt(f.email), phone: opt(f.phone), address: opt(f.address) },
    domains: f.domains,
    hosting: f.hosting,
    modules: MODULE_KEYS.filter((k) => f.modules[k]),
    limits: f.limits,
    updatesUntil: f.updatesUntil,
    whiteLabel: f.whiteLabel,
    revocationCheck: f.revocationCheck,
    warnDays: Number(f.warnDays),
    ...(f.directoryEnabled ? { directory: { enabled: true, ...(opt(f.directoryCode) ? { code: f.directoryCode.trim().toUpperCase() } : {}) } } : {}),
    ...(opt(f.notes) ? { notes: f.notes.trim() } : {}),
    ...(provider ? { provider } : {}),
  };
}

/* ---- re-issue ---- */

export const flagsOf = (modules: string[]): ModuleFlagMap => ({ ...noModules(), ...Object.fromEntries(modules.map((k) => [k, true])) }) as ModuleFlagMap;

export interface ReissueDraft { modules: ModuleFlagMap; limits: LimitMap; updatesUntil: string; whiteLabel: boolean; domains: string[]; note: string }
export const draftFromPayload = (p: LicensePayloadView): ReissueDraft => ({
  modules: flagsOf(p.modules), limits: { ...p.limits }, updatesUntil: p.updatesUntil, whiteLabel: p.whiteLabel, domains: [...p.domains], note: "",
});

/** What the draft takes away, as the server will compute it (null = unlimited counts as the highest). */
export function findReductions(before: LicensePayloadView, d: ReissueDraft): Reduction[] {
  const out: Reduction[] = MODULE_KEYS.filter((k) => before.modules.includes(k) && !d.modules[k]).map((key) => ({ kind: "module", key }));
  for (const key of LIMIT_KEYS) {
    const from = before.limits[key];
    const to = d.limits[key];
    if (to !== null && (from === null || to < from)) out.push({ kind: "limit", key, from, to });
  }
  // Settings the draft can change that the server also counts as a reduction (revocationCheck and warnDays are not editable here;
  // if the server reports them, they come back in the 409 and are shown from there).
  if (d.updatesUntil < before.updatesUntil) out.push({ kind: "setting", key: "updatesUntil", from: before.updatesUntil, to: d.updatesUntil });
  if (before.whiteLabel && !d.whiteLabel) out.push({ kind: "setting", key: "whiteLabel", from: true, to: false });
  for (const domain of before.domains) if (!d.domains.includes(domain)) out.push({ kind: "setting", key: "domain", from: domain, to: null });
  return out;
}

export interface Additions { modules: ModuleKey[]; limits: { key: LimitKey; from: number | null; to: number | null }[] }
/** What the draft adds: modules switched on and limits raised (a finite limit made unlimited counts as raised). */
export function findAdditions(before: LicensePayloadView, d: ReissueDraft): Additions {
  const modules = MODULE_KEYS.filter((k) => !before.modules.includes(k) && d.modules[k]);
  const limits: Additions["limits"] = [];
  for (const key of LIMIT_KEYS) {
    const from = before.limits[key];
    const to = d.limits[key];
    if (from !== null && (to === null || to > from)) limits.push({ key, from, to });
  }
  return { modules, limits };
}

/** Only the fields that changed (the server merges the rest). `reduce` is added only when confirmed. */
export function buildReissueBody(before: LicensePayloadView, d: ReissueDraft, reduce: boolean): ReissueBody {
  const body: ReissueBody = {};
  const nowOn = MODULE_KEYS.filter((k) => d.modules[k]);
  if (nowOn.join() !== MODULE_KEYS.filter((k) => before.modules.includes(k)).join()) body.modules = nowOn;
  const limits: Partial<LimitMap> = {};
  for (const k of LIMIT_KEYS) if (d.limits[k] !== before.limits[k]) limits[k] = d.limits[k];
  if (Object.keys(limits).length) body.limits = limits;
  if (d.updatesUntil !== before.updatesUntil) body.updatesUntil = d.updatesUntil;
  if (d.whiteLabel !== before.whiteLabel) body.whiteLabel = d.whiteLabel;
  if (d.domains.join() !== before.domains.join()) body.domains = d.domains;
  if (d.note.trim()) body.notes = d.note.trim();
  if (reduce) body.reduce = true;
  return body;
}
export const hasChanges = (b: ReissueBody) => Object.keys(b).some((k) => k !== "reduce" && k !== "notes");

export function reductionText(r: Reduction): string {
  if (r.kind === "module") return `${moduleName(r.key)} will be removed`;
  if (r.kind === "setting") {
    switch (r.key) {
      case "updatesUntil": return `Free updates will end earlier, on ${formatDay(String(r.to))} instead of ${formatDay(String(r.from))}`;
      case "whiteLabel": return "White-label will be switched off, so \"Powered by SmartCare\" will show again";
      case "domain": return `The web address ${String(r.from)} will be removed, so this copy will stop working there`;
      case "revocationCheck": return "The key will be checked for revocation, so it can be switched off remotely";
      case "warnDays": return `The warning time before a license problem locks the app will be shorter, ${String(r.to)} days instead of ${String(r.from)}`;
    }
  }
  const f = (v: number | null) => (v === null ? "Unlimited" : String(v));
  return `${limitLabel(r.key)} lowered from ${f(r.from)} to ${r.to}`;
}

export function versionLine(add: Additions, nextSeq: number): string {
  const parts: string[] = [];
  if (add.modules.length) parts.push(`unlock ${add.modules.length} more module${add.modules.length === 1 ? "" : "s"}`);
  if (add.limits.length) parts.push(`raise ${add.limits.length} limit${add.limits.length === 1 ? "" : "s"}`);
  return `Version ${nextSeq} will ${parts.length ? parts.join(" and ") : "keep the same modules and limits"}.`;
}

/* ---- register ---- */
export function currentVersion(d: LicenseDetail) { return d.versions.find((v) => v.state === "current") ?? d.versions[d.versions.length - 1]; }

export function statusLabel(status: "active" | "revoked", currentSeq: number): string {
  return status === "revoked" ? "Revoked" : `Active (v${currentSeq})`;
}
export function versionState(state: "current" | "superseded", nextSeq: number | undefined, revoked: boolean): string {
  if (state === "superseded") return nextSeq ? `Replaced by v${nextSeq}` : "Replaced";
  return revoked ? "Revoked" : "Current";
}
export const modulesCount = (modules: string[]) => `${modules.filter((m) => (MODULE_KEYS as string[]).includes(m)).length} of ${MODULE_KEYS.length}`;

/* ---- recovery token ---- */
export const RECOVERY_HOURS = 48;
export function recoveryValidText(expiresAtIso: string): string {
  const d = new Date(expiresAtIso);
  if (Number.isNaN(d.getTime())) return `Valid for ${RECOVERY_HOURS} hours. Works once.`;
  const when = d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  return `Valid until ${when} (${RECOVERY_HOURS} hours). Works once.`;
}

/* ---- errors ---- */
export const SIGNING_KEY_TITLE = "Signing key not set up on this server yet";
export const SIGNING_KEY_BODY = "Keys and recovery tokens cannot be created until the license signing key is added to this server. You can still fill in the form and review the summary. Contact the developer.";

export function issueErrorText(e: unknown): string {
  if (e instanceof MasterAdminApiError) {
    if (e.code === "DIRECTORY_CODE_TAKEN") return "That company code is already used by another license. Pick a different one, or leave it blank to generate one.";
    if (e.status === 403 && e.code === "PASSWORD_INCORRECT") return "Wrong password.";
    if (e.status === 429 && e.code === "RATE_LIMITED") return e.message;
    if (e.code === "LICENSE_REVOKED") return "This license is revoked, so it cannot be changed or given a recovery token.";
    if (e.code === "VERSION_CONFLICT") return "This license was changed by someone else while you were editing. Reload and try again.";
    if (e.status === 422 && e.code === "MODULE_DEPENDENCY") return "These modules depend on each other. Fix the feature list and try again.";
    if (e.status === 404) return "That license was not found.";
    const f = e.fields;
    if (f) return Object.entries(f).map(([k, v]) => `${k}: ${v}`).join(" ");
    return e.message;
  }
  return "Could not complete that. Nothing was saved. Try again.";
}
