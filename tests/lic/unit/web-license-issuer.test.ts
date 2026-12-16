import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MODULE_KEYS } from "@/lib/modules";
import { issueInputSchema, reissueInputSchema } from "@/lib/license/issuer";
import { MasterAdminApiError } from "@/components/master-admin/errors";
import { planToggle } from "@/components/master-admin/logic";
import {
  addMonthsIso, buildIssueBody, buildReissueBody, domainProblem, draftFromPayload, emptyForm, findAdditions, findReductions, flagsOf,
  hasChanges, issueErrorText, normalizeDomain, recoveryValidText, reductionText, validateForm, versionLine, versionState,
} from "@/components/master-admin/licenses/logic";
import { isReductionNotConfirmed, isSigningKeyMissing, reductionsOf } from "@/components/master-admin/licenses/api";
import type { LicensePayloadView } from "@/components/master-admin/licenses/types";

const ROOT = resolve(__dirname, "../../..");
const NOW = new Date("2026-12-11T10:00:00Z");

const valid = () => {
  const f = emptyForm(NOW);
  f.legalName = "Acme Electronics Pvt Ltd";
  f.domains = ["service.acme.example"];
  f.modules = { ...f.modules, "service-requests": true, contacts: true, products: true };
  return f;
};

const payload = (over: Partial<LicensePayloadView> = {}): LicensePayloadView => ({
  seq: 1, issuedAt: "2026-12-01", firm: { legalName: "Acme" }, domains: ["a.example"], hosting: "self",
  modules: ["service-requests", "contacts", "products", "stock"],
  limits: { employees: 25, engineers: null, monthlyServiceRequests: 100, products: null, storageGb: 10, branches: null },
  whiteLabel: false, updatesUntil: "2027-12-01", revocationCheck: false, warnDays: 7, ...over,
});

describe("issue form (US-012)", () => {
  it("defaults updates-until to today plus 12 months", () => {
    expect(emptyForm(NOW).updatesUntil).toBe("2027-12-11");
    expect(addMonthsIso("2028-02-29", 12)).toBe("2029-02-28");
  });
  it("needs a legal name, a domain and a real future date", () => {
    const e = validateForm(emptyForm(NOW), NOW);
    expect(e.legalName).toBeTruthy();
    expect(e.domains).toBe("Add at least one domain.");
    const f = valid(); f.updatesUntil = "2026-12-10";
    expect(validateForm(f, NOW).updatesUntil).toBe("Must not be in the past.");
    expect(validateForm(valid(), NOW)).toEqual({});
  });
  it("validates domains like the signed schema and explains in plain words", () => {
    expect(domainProblem("service.acme.example", [])).toBeNull();
    expect(domainProblem("https://Service.Acme.example/path", [])).toBeNull();
    expect(normalizeDomain("HTTPS://Service.Acme.example/x")).toBe("service.acme.example");
    expect(domainProblem("not a domain", [])).toContain("service.firm.com");
    expect(domainProblem("localhost", [])).toBeNull();
    expect(domainProblem("a.example", ["a.example"])).toContain("already");
  });
  it("checks directory code, warn days, email and the optional contact", () => {
    const f = valid();
    f.directoryEnabled = true; f.directoryCode = "ABC0O1"; f.warnDays = "120"; f.email = "bad"; f.providerEmail = "x@y.example";
    const e = validateForm(f, NOW);
    expect(e.directoryCode).toBeTruthy();
    expect(e.warnDays).toBeTruthy();
    expect(e.email).toBeTruthy();
    expect(e.providerName).toBeTruthy();
  });
  it("builds a body the server schema accepts, with modules as an array in registry order", () => {
    const f = valid();
    f.directoryEnabled = true; f.notes = " internal ";
    const body = buildIssueBody(f);
    expect(body.modules).toEqual(MODULE_KEYS.filter((k) => ["service-requests", "contacts", "products"].includes(k)));
    expect(body.directory).toEqual({ enabled: true });
    expect(body.notes).toBe("internal");
    expect(issueInputSchema.safeParse(body).success).toBe(true);
  });
  it("omits empty optional fields and never invents a provider", () => {
    const body = buildIssueBody(valid());
    expect(body.provider).toBeUndefined();
    expect(body.firm).toEqual({ legalName: "Acme Electronics Pvt Ltd" });
    expect(JSON.parse(JSON.stringify(body)).firm.email).toBeUndefined();
    const f = valid(); f.providerName = "Support"; f.providerPhone = "123";
    expect(buildIssueBody(f).provider).toEqual({ name: "Support", email: null, phone: "123" });
  });
  it("applies dependency rules client-side (turning on a module pulls in what it needs)", () => {
    const f = emptyForm(NOW);
    const r = planToggle(f.modules, "customer-portal", true);
    expect(r.prompt?.others).toContain("service-requests");
    expect(r.result["service-requests"]).toBe(true);
    expect(r.result.contacts).toBe(true);
  });
});

describe("re-issue and reductions (US-016)", () => {
  it("sends only what changed", () => {
    const p = payload();
    const d = draftFromPayload(p);
    expect(buildReissueBody(p, d, false)).toEqual({});
    d.limits = { ...d.limits, employees: 40 };
    d.updatesUntil = "2028-12-01";
    const b = buildReissueBody(p, d, false);
    expect(b).toEqual({ limits: { employees: 40 }, updatesUntil: "2028-12-01" });
    expect(hasChanges(b)).toBe(true);
    expect(reissueInputSchema.safeParse(b).success).toBe(true);
  });
  it("lists removed modules and lowered limits, and treats unlimited as the highest", () => {
    const p = payload();
    const d = draftFromPayload(p);
    d.modules = { ...d.modules, stock: false };
    d.limits = { ...d.limits, employees: 10, engineers: 5, products: null };
    const r = findReductions(p, d);
    expect(r.map(reductionText)).toEqual(["Stock will be removed", "Employees lowered from 25 to 10", "Engineers lowered from Unlimited to 5"]);
  });
  it("finds additions: new modules and raised limits (finite to unlimited counts as raised)", () => {
    const p = payload();
    const d = draftFromPayload(p);
    d.modules = { ...d.modules, "on-site": true };
    d.limits = { ...d.limits, employees: 30, storageGb: null, monthlyServiceRequests: 50 };
    const a = findAdditions(p, d);
    expect(a.modules).toEqual(["on-site"]);
    expect(a.limits.map((l) => l.key)).toEqual(["employees", "storageGb"]);
    expect(versionLine(a, 2)).toBe("Version 2 will unlock 1 more module and raise 2 limits.");
    expect(versionLine({ modules: [], limits: [] }, 3)).toContain("Version 3");
  });
  it("adds reduce:true only when the Founder confirmed", () => {
    const p = payload();
    const d = draftFromPayload(p);
    d.modules = { ...d.modules, stock: false };
    expect(buildReissueBody(p, d, false).reduce).toBeUndefined();
    expect(buildReissueBody(p, d, true).reduce).toBe(true);
  });
  it("flags map round-trips", () => {
    expect(Object.values(flagsOf(["stock"])).filter(Boolean)).toHaveLength(1);
  });
});

describe("register and errors", () => {
  it("names version states", () => {
    expect(versionState("superseded", 2, false)).toBe("Replaced by v2");
    expect(versionState("current", undefined, true)).toBe("Revoked");
    expect(versionState("current", undefined, false)).toBe("Current");
  });
  it("recognises SIGNING_KEY_MISSING and the reduction refusal", () => {
    const missing = new MasterAdminApiError(503, "SIGNING_KEY_MISSING", "x", {});
    expect(isSigningKeyMissing(missing)).toBe(true);
    expect(isSigningKeyMissing(new MasterAdminApiError(503, undefined, "x"))).toBe(false);
    const red = new MasterAdminApiError(409, "REDUCTION_NOT_CONFIRMED", "x", { reduced: [{ kind: "module", key: "stock" }] });
    expect(isReductionNotConfirmed(red)).toBe(true);
    expect(reductionsOf(red)).toEqual([{ kind: "module", key: "stock" }]);
  });
  it("gives plain messages for the 409s and 422", () => {
    expect(issueErrorText(new MasterAdminApiError(409, "DIRECTORY_CODE_TAKEN", "x"))).toContain("company code");
    expect(issueErrorText(new MasterAdminApiError(409, "LICENSE_REVOKED", "x"))).toContain("revoked");
    expect(issueErrorText(new MasterAdminApiError(409, "VERSION_CONFLICT", "x"))).toContain("changed by someone else");
    expect(issueErrorText(new MasterAdminApiError(422, "MODULE_DEPENDENCY", "x"))).toContain("depend");
  });
  it("states the recovery token validity in IST", () => {
    expect(recoveryValidText("2026-12-12T11:00:00Z")).toContain("Valid until 12 Dec 2026");
    expect(recoveryValidText("2026-12-12T11:00:00Z")).toContain("48 hours");
  });
});

describe("SaaS-only mounting", () => {
  it("the dashboard mounts the licenses tab through components that render nothing outside the SaaS build", () => {
    const view = readFileSync(resolve(ROOT, "components/master-admin/licenses/licenses-view.tsx"), "utf8");
    expect(view).toMatch(/export function LicensesTabTrigger\(\) \{\s*if \(!isSaas\(\)\) return null;/);
    expect(view).toMatch(/export function LicensesTabContent\(\) \{\s*if \(!isSaas\(\)\) return null;/);
    const dash = readFileSync(resolve(ROOT, "components/dashboards/master-admin-dashboard.tsx"), "utf8");
    expect(dash).toMatch(/isSaas\(\) && <TabsTrigger value="licenses"/);
    expect(dash).toContain("<LicensesTabContent />");
  });
  it("no prices appear in the issuer screens", () => {
    for (const f of ["new-license.tsx", "addon.tsx", "register.tsx", "recovery.tsx", "summary-card.tsx"]) {
      expect(readFileSync(resolve(ROOT, "components/master-admin/licenses", f), "utf8")).not.toMatch(/[₹$]\s?\d|\bRs\.?\s?\d|per month|\/month/i);
    }
  });
});

describe("revocation check default (new licenses only)", () => {
  const base = () => buildIssueBody(valid());
  it("the empty form has it on, and an explicit off is sent as false", () => {
    expect(emptyForm(NOW).revocationCheck).toBe(true);
    expect(base().revocationCheck).toBe(true);
    const f = valid(); f.revocationCheck = false;
    expect(buildIssueBody(f).revocationCheck).toBe(false);
  });
  it("the API schema defaults a left-out field to true and respects an explicit false", () => {
    const rest: Record<string, unknown> = { ...base() };
    delete rest.revocationCheck;
    expect(issueInputSchema.parse(rest).revocationCheck).toBe(true);
    expect(issueInputSchema.parse({ ...rest, revocationCheck: false }).revocationCheck).toBe(false);
  });
  it("the re-issue schema does not inject the default, and the re-issue form never sends the field", () => {
    expect("revocationCheck" in reissueInputSchema.parse({})).toBe(false);
    expect("revocationCheck" in reissueInputSchema.parse({ limits: { employees: 40 } })).toBe(false);
    expect(reissueInputSchema.parse({ revocationCheck: false }).revocationCheck).toBe(false);
    const p = payload({ revocationCheck: false });
    const d = draftFromPayload(p);
    expect(buildReissueBody(p, d, false)).toEqual({});
    expect(findReductions(p, d)).toEqual([]);
  });
});
