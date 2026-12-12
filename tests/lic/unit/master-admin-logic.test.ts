import { describe, expect, it } from "vitest";
import { MODULE_KEYS, validateModuleSet } from "@/lib/modules";
import {
    MODULE_GROUPS, applyServerPrompt, buildEntitlementsPatch, dependencyErrorToPrompt, describeAuditChange, diffSnapshots,
    formatLimitValue, needsLine, overLimitWarnings, overrideMarkers, overrideSummary, parseLimitInput, planImpactText, planToggle,
    previewAccess, reactivationIds, slugifyPlanKey, templateBaseOf, usageLevel,
} from "@/components/master-admin/logic";
import { auditToCsv } from "./master-admin-fixtures";
import type { AuditEntry, FirmEntitlements, LimitMap, ModuleFlagMap, ModuleKey } from "@/components/master-admin/types";

const flags = (on: ModuleKey[]): ModuleFlagMap => Object.fromEntries(MODULE_KEYS.map((k) => [k, on.includes(k)])) as ModuleFlagMap;
const ALL = flags(MODULE_KEYS);
const noLimits: LimitMap = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };
const LC = { graceDays: 5, readOnlyDays: 30 };

describe("module groups", () => {
    it("cover each of the 20 modules exactly once", () => {
        const all = MODULE_GROUPS.flatMap((g) => g.modules);
        expect([...all].sort()).toEqual([...MODULE_KEYS].sort());
        expect(all).toHaveLength(20);
    });
    it("formats the Needs line from the registry", () => {
        expect(needsLine("transport-challans")).toBe("Needs: Service Centers, Stock");
        expect(needsLine("engineers")).toBe("Needs: On-Site Service or Installation");
        expect(needsLine("companies")).toBe("");
    });
});

describe("planToggle (dependency prompts)", () => {
    it("turning on a module with missing requirements asks to turn on the rest, transitively", () => {
        const { prompt, result } = planToggle(flags([]), "transport-challans", true);
        expect(prompt?.kind).toBe("enable");
        // transport-challans -> service-centers -> service-requests -> contacts, products -> companies; stock
        expect(prompt?.others).toEqual(expect.arrayContaining(["service-centers", "stock", "service-requests", "contacts", "products", "companies"]));
        expect(prompt?.others).not.toContain("transport-challans");
        expect(validateModuleSet(result).ok).toBe(true);
        expect(result["transport-challans"]).toBe(true);
    });
    it("turning on a module whose needs are already on needs no prompt", () => {
        const { prompt, result } = planToggle(flags(["contacts", "companies", "products"]), "stock", true);
        expect(prompt).toBeNull();
        expect(result.stock).toBe(true);
    });
    it("turning off a module others need lists them (transitively) and keeps the set valid", () => {
        const { prompt, result } = planToggle(ALL, "service-requests", false);
        expect(prompt?.kind).toBe("disable");
        expect(prompt?.others).toEqual(expect.arrayContaining(["customer-portal", "public-tracking", "service-centers", "transport-challans", "reports", "deleted-logs"]));
        expect(result["service-requests"]).toBe(false);
        expect(validateModuleSet(result).ok).toBe(true);
    });
    it("turning off a module nobody needs has no prompt", () => {
        const { prompt, result } = planToggle(ALL, "tally-billing", false);
        expect(prompt).toBeNull();
        expect(result["tally-billing"]).toBe(false);
    });
    it("an anyOf requirement stays satisfied by the other option (engineers keep working)", () => {
        const { prompt } = planToggle(ALL, "on-site", false);
        expect(prompt?.others).toContain("branches");
        expect(prompt?.others).not.toContain("engineers");
    });
    it("is a no-op when the flag already has that value", () => {
        expect(planToggle(ALL, "stock", true)).toEqual({ result: ALL, prompt: null });
    });
});

describe("server 422 body", () => {
    it("turns missing/dependants into Enable required / Turn these off too", () => {
        const body = {
            missing: [{ module: "transport-challans", requires: ["service-centers"] }],
            dependants: [{ module: "stock", requiredBy: ["branches", "transport-challans"] }],
        };
        const p = dependencyErrorToPrompt(body);
        expect(p.enable).toEqual(["service-centers"]);
        expect(p.disable).toEqual(["branches", "transport-challans"]);
        expect(p.lines[0]).toBe("Transport Challans needs Service Centers.");
    });
    it("accepts the registry shape for requires (string or anyOf) and ignores unknown keys", () => {
        const p = dependencyErrorToPrompt({ missing: [{ module: "engineers", requires: { anyOf: ["on-site", "installation"] } }, { module: "x", requires: "nope" }], dependants: [] });
        expect(p.enable).toEqual(["on-site"]);
    });
    it("applies Enable required and Turn these off too to a draft so it validates", () => {
        const draft = flags(["transport-challans"]);
        const p = dependencyErrorToPrompt({ missing: [{ module: "transport-challans", requires: ["service-centers"] }], dependants: [] });
        expect(validateModuleSet(applyServerPrompt(draft, p, "enable")).ok).toBe(true);
        const off = applyServerPrompt(draft, { enable: [], disable: ["transport-challans"], lines: [] }, "disable");
        expect(off["transport-challans"]).toBe(false);
    });
});

describe("override markers and summary", () => {
    const base = { modules: flags(["service-requests", "contacts", "products", "companies"]), limits: { ...noLimits, employees: 5 }, lifecycle: LC };
    it("finds modules, limits and lifecycle that differ from the template", () => {
        const draft = { modules: { ...base.modules, "tally-billing": true }, limits: { ...base.limits, employees: 10 }, lifecycle: { graceDays: 7, readOnlyDays: 30 } };
        const m = overrideMarkers(draft, base);
        expect(m).toMatchObject({ modules: ["tally-billing"], limits: ["employees"], lifecycle: true, count: 3 });
    });
    it("is zero when the draft equals the template", () => {
        expect(overrideMarkers(base, base).count).toBe(0);
        expect(overrideSummary("Pro", 0)).toBe("Matches Pro exactly.");
        expect(overrideSummary("Pro", 1)).toBe("1 item differs from Pro.");
        expect(overrideSummary("Pro", 3)).toBe("3 items differ from Pro.");
    });
    it("rebuilds the template values from the firm's values plus templateValues", () => {
        const ent = {
            modules: { ...base.modules, "tally-billing": true }, limits: { ...base.limits, employees: 10 }, lifecycle: LC,
            overrides: { modules: ["tally-billing"], limits: ["employees"], lifecycle: false },
            templateValues: { modules: { "tally-billing": false }, limits: { employees: 5 } },
        } as unknown as FirmEntitlements;
        expect(templateBaseOf(ent)).toEqual(base);
    });
});

describe("limits", () => {
    it("parses whole numbers (0 allowed), blank as unlimited, rejects the rest", () => {
        expect(parseLimitInput("0")).toBe(0);
        expect(parseLimitInput(" 15 ")).toBe(15);
        expect(parseLimitInput("")).toBeNull();
        expect(parseLimitInput("Unlimited")).toBeNull();
        for (const bad of ["-1", "1.5", "abc", "1e3", "10 GB"]) expect(parseLimitInput(bad)).toBeUndefined();
    });
    it("formats values", () => {
        expect(formatLimitValue("employees", null)).toBe("Unlimited");
        expect(formatLimitValue("storageGb", 50)).toBe("50 GB");
        expect(formatLimitValue("employees", 0)).toBe("0");
    });
    it("warns only when a new limit is below current use", () => {
        const usage = [{ resource: "employees" as const, limit: 10, used: 12, percent: 120 }, { resource: "products" as const, limit: 5, used: 5, percent: 100 }, { resource: "branches" as const, limit: null, used: 9, percent: null }];
        const w = overLimitWarnings({ ...noLimits, employees: 10, products: 5, branches: null }, usage);
        expect(w).toEqual([{ resource: "employees", used: 12, limit: 10 }]);
        expect(overLimitWarnings({ ...noLimits, employees: 0 }, [{ resource: "employees", limit: 0, used: 1, percent: 100 }])).toHaveLength(1);
    });
    it("usage level: warn from 80%, full at 100%, 0 limit with use is full", () => {
        expect(usageLevel(79, 100)).toBe("ok");
        expect(usageLevel(80, 100)).toBe("warn");
        expect(usageLevel(100, 100)).toBe("full");
        expect(usageLevel(1, 0)).toBe("full");
        expect(usageLevel(500, null)).toBe("ok");
    });
});

describe("diffSnapshots (old -> new)", () => {
    const before = { templateKey: "pro", templateName: "Pro", modules: ALL, limits: { ...noLimits, employees: 10 }, lifecycle: LC };
    it("lists plan, module, limit and lifecycle changes in order with readable values", () => {
        const after = { templateKey: "basic", templateName: "Basic", modules: { ...ALL, stock: false }, limits: { ...noLimits, employees: 15, storageGb: 5 }, lifecycle: { graceDays: 5, readOnlyDays: 0 } };
        expect(diffSnapshots(before, after).map((d) => `${d.label}: ${d.from} -> ${d.to}`)).toEqual([
            "Plan: Pro -> Basic",
            "Stock: On -> Off",
            "Employees limit: 10 -> 15",
            "File storage limit: Unlimited -> 5 GB",
            "Read-only days: 30 -> 0",
        ]);
    });
    it("is empty when nothing changed", () => expect(diffSnapshots(before, { ...before })).toEqual([]));
});

describe("buildEntitlementsPatch", () => {
    const ent = {
        firmId: "f1", modules: { ...flags(["service-requests", "contacts", "products", "companies"]), "tally-billing": true }, limits: { ...noLimits, employees: 10 },
        lifecycle: LC, overrides: { modules: ["tally-billing"], limits: ["employees"], lifecycle: false }, version: 7,
    } as unknown as FirmEntitlements;
    const base = { modules: flags(["service-requests", "contacts", "products", "companies"]), limits: { ...noLimits, employees: 5 }, lifecycle: LC };
    const draftOf = () => ({ modules: { ...ent.modules }, limits: { ...ent.limits }, lifecycle: { ...ent.lifecycle } });

    it("returns null when nothing differs", () => expect(buildEntitlementsPatch(ent, draftOf(), base)).toBeNull());
    it("sends only changed items and the expected version", () => {
        const d = draftOf(); d.limits.employees = 15; d.modules.stock = true;
        expect(buildEntitlementsPatch(ent, d, base, { note: " Upgraded " })).toEqual({ modules: { stock: true }, limits: { employees: 15 }, note: "Upgraded", expectedVersion: 7 });
    });
    it("sends clearOverrides when an overridden item goes back to the template value", () => {
        const d = draftOf(); d.modules["tally-billing"] = false; d.limits.employees = 5;
        expect(buildEntitlementsPatch(ent, d, base)).toEqual({ clearOverrides: { modules: ["tally-billing"], limits: ["employees"] }, expectedVersion: 7 });
    });
    it("sends null for Unlimited and 0 for none", () => {
        const d = draftOf(); d.limits.employees = null; d.limits.branches = 0;
        expect(buildEntitlementsPatch(ent, d, base)?.limits).toEqual({ employees: null, branches: 0 });
    });
});

describe("plans and renewal helpers", () => {
    it("slugifies plan names to the key pattern", () => {
        expect(slugifyPlanKey("Pro Plus (2027)!")).toBe("pro-plus-2027");
        expect(slugifyPlanKey("  ")).toBe("");
    });
    it("explains the impact of saving a plan", () => {
        expect(planImpactText(4, 1).newOnly).toBe("The 4 firms already on this plan stay as they are.");
        expect(planImpactText(4, 1).update).toContain("1 firm with overrides keep their overridden items");
        expect(planImpactText(0, 0).newOnly).toBe("No firm is on this plan yet.");
    });
    it("reactivates only ticked users that are on the legacy list; nobody by default", () => {
        expect(reactivationIds({}, ["u1", "u2"])).toEqual([]);
        expect(reactivationIds({ u1: true, u2: false, u9: true }, ["u1", "u2"])).toEqual(["u1"]);
    });
    it("previews the access state like the server lifecycle", () => {
        expect(previewAccess(null, LC, "2026-12-11")).toEqual({ state: "active" });
        expect(previewAccess("2026-12-05", LC, "2026-12-05").state).toBe("active");
        expect(previewAccess("2026-12-05", LC, "2026-12-06").state).toBe("grace");
        expect(previewAccess("2026-12-05", LC, "2026-12-10")).toMatchObject({ state: "grace", graceEndsOn: "2026-12-10", readOnlyEndsOn: "2027-01-09" });
        expect(previewAccess("2026-12-05", LC, "2026-12-11").state).toBe("readOnly");
        expect(previewAccess("2026-12-05", LC, "2027-01-10").state).toBe("blocked");
    });
});

describe("audit helpers", () => {
    const entry: AuditEntry = { id: "1", at: "2026-12-11T05:30:00Z", actor: { id: "a", name: "Raj", role: "masterAdmin" }, firmId: "f", firmName: "Acme, Inc", action: "limit.set", item: "employees", before: 5, after: 10, note: 'Said "ok"', internalNote: null, source: "web" };
    it("describes a change", () => {
        expect(describeAuditChange(entry)).toBe("Employees limit 5 -> 10");
        expect(describeAuditChange({ ...entry, action: "module.set", item: "tally-billing", before: false, after: true })).toBe("Tally Billing Off -> On");
        expect(describeAuditChange({ ...entry, item: "employees", before: 5, after: null })).toBe("Employees limit 5 -> Unlimited");
    });
    it("describes switched-back-on staff as a count", () => {
        const on = { ...entry, action: "users.reactivate", item: "users", before: { status: "inactive", userIds: ["a", "b", "c"] } };
        expect(describeAuditChange({ ...on, after: { status: "active", reactivated: 3 } })).toBe("3 people switched back on");
        expect(describeAuditChange({ ...on, after: { status: "active", reactivated: 1 } })).toBe("1 person switched back on");
        expect(describeAuditChange({ ...on, after: null })).toBe("3 people switched back on");
    });
    it("exports CSV with the API.md columns and escapes quotes and commas", () => {
        const csv = auditToCsv([entry]);
        const [head, row] = csv.split("\r\n");
        expect(head).toBe("at,firm,actor,action,item,before,after,note,internalNote");
        expect(row).toBe('2026-12-11T05:30:00Z,"Acme, Inc",Raj,limit.set,employees,5,10,"Said ""ok""",');
    });
});
