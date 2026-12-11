// components/master-admin/licenses/types.ts: shapes of the license issuer routes (API.md L3, lib/services/licenseIssuer.service.ts).
import type { LimitMap, ModuleFlagMap } from "../types";

export type Hosting = "self" | "founder";
export interface FirmInput { legalName: string; contactName?: string; email?: string; phone?: string; address?: string }
export interface ProviderInput { name: string; email?: string | null; phone?: string | null }

/** Body of POST /api/master-admin/licenses (issueInputSchema). Modules are an array of keys here, not a flag map. */
export interface IssueBody {
  firm: FirmInput;
  domains: string[];
  hosting: Hosting;
  modules: string[];
  limits: LimitMap;
  updatesUntil: string;
  whiteLabel: boolean;
  revocationCheck: boolean;
  warnDays: number;
  directory?: { enabled: boolean; code?: string };
  notes?: string;
  provider?: ProviderInput | null;
}
/** Any subset of the issue fields plus `reduce` (reissueInputSchema). `limits` and `firm` merge field by field. */
export type ReissueBody = Partial<Omit<IssueBody, "firm" | "limits">> & { firm?: Partial<FirmInput>; limits?: Partial<LimitMap>; reduce?: boolean };

export interface Summary {
  lid: string | null; seq: number; firmLegalName: string; domains: string[]; hosting: Hosting;
  modules: { key: string; code: string; name: string }[];
  limits: { resource: string; label: string; limit: number | null }[];
  updatesUntil: string; whiteLabel: boolean; revocationCheck: boolean; warnDays: number; directoryCode: string | null;
}
export interface IssueResult { lid: string; seq: number; licenseText: string; summary: Summary; reduced?: Reduction[] }
/** Settings that make a key worth less or stricter (docs/API.md L3, `reduced` entries). */
export type SettingReduction = {
  kind: "setting";
  key: "updatesUntil" | "whiteLabel" | "domain" | "revocationCheck" | "warnDays";
  from: string | number | boolean;
  to: string | number | boolean | null;
};
export type Reduction = { kind: "module"; key: string } | { kind: "limit"; key: string; from: number | null; to: number } | SettingReduction;

export interface LicenseListItem {
  lid: string; firmLegalName: string; domains: string[]; hosting: Hosting; status: "active" | "revoked";
  currentSeq: number; issuedAt: string; updatesUntil: string; directoryCode: string | null;
}
export interface LicensePayloadView {
  seq: number; issuedAt: string; firm: FirmInput; domains: string[]; hosting: Hosting; modules: string[]; limits: LimitMap;
  whiteLabel: boolean; updatesUntil: string; revocationCheck: boolean; warnDays: number; directoryCode?: string; provider?: ProviderInput | null;
}
export interface LicenseVersionView { seq: number; issuedAt: string; issuedBy: { id: string; name: string }; state: "current" | "superseded"; payload: LicensePayloadView; note: string | null }
export interface LicenseDetail {
  lid: string; firm: FirmInput; domains: string[]; hosting: Hosting; status: "active" | "revoked"; directoryCode: string | null; versions: LicenseVersionView[];
}
export type { LimitMap, ModuleFlagMap };
