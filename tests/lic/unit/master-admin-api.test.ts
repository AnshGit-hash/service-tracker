import { describe, expect, it } from "vitest";
import { normalizeFirm, USE_FIXTURES } from "@/components/master-admin/api";
import { fixtureApi } from "@/components/master-admin/fixtures";
import { isConflict, isDependencyError } from "@/components/master-admin/errors";
import { dependencyErrorToPrompt } from "@/components/master-admin/logic";

describe("normalizeFirm (older server without L2 fields)", () => {
    it("defaults to the Legacy plan, everything on, no override", () => {
        const f = normalizeFirm({ id: "1", name: "Old Firm", subscriptionTier: "advanced", subscriptionExpiryDate: "2027-01-02T18:29:59.999Z" });
        expect(f.plan).toEqual({ templateKey: "legacy-advanced", name: "Legacy (Advanced)" });
        expect(f).toMatchObject({ modulesOn: 20, modulesTotal: 20, overridden: false, limitAlerts: 0 });
        expect(f.access.state).toBe("active");
    });
    it("keeps L2 fields when present", () => {
        const f = normalizeFirm({ id: "1", name: "X", plan: { templateKey: "pro", name: "Pro" }, modulesOn: 12, overridden: true });
        expect(f).toMatchObject({ plan: { templateKey: "pro" }, modulesOn: 12, overridden: true });
    });
});

describe("fixtures behave like the L2 server", () => {
    it("is off unless the env flag is set", () => expect(USE_FIXTURES).toBe(false));

    it("returns a 422 MODULE_DEPENDENCY body the UI can turn into prompts", async () => {
        const ent = await fixtureApi.getEntitlements("fx-lakshmi");
        const err = await fixtureApi.putEntitlements("fx-lakshmi", { modules: { "transport-challans": true }, expectedVersion: ent.version }).catch((e) => e);
        expect(isDependencyError(err)).toBe(true);
        const p = dependencyErrorToPrompt(err.body);
        expect(p.enable).toContain("service-centers");
    });

    it("409s on a stale expectedVersion and marks overrides after a change", async () => {
        const ent = await fixtureApi.getEntitlements("fx-lakshmi");
        const stale = await fixtureApi.putEntitlements("fx-lakshmi", { limits: { employees: 9 }, expectedVersion: ent.version + 5 }).catch((e) => e);
        expect(isConflict(stale)).toBe(true);
        const after = await fixtureApi.putEntitlements("fx-lakshmi", { limits: { employees: 9 }, expectedVersion: ent.version });
        expect(after.overrides.limits).toEqual(["employees"]);
        expect(after.templateValues.limits).toEqual({ employees: 3 });
        const cleared = await fixtureApi.putEntitlements("fx-lakshmi", { clearOverrides: { limits: ["employees"] }, expectedVersion: after.version });
        expect(cleared.limits.employees).toBe(3);
        expect(cleared.overrides.limits).toEqual([]);
    });

    it("renewal changes no user except the ticked ones, and only from the legacy list", async () => {
        const bad = await fixtureApi.putAccess("fx-oldtown", { expiryDate: "2027-12-31", reactivateUserIds: ["not-listed"] }).catch((e) => e);
        expect(bad.status).toBe(400);
        const before = await fixtureApi.getAccess("fx-oldtown");
        expect(before.legacyExpiryDeactivation?.users).toHaveLength(3);
        const res = await fixtureApi.putAccess("fx-oldtown", { expiryDate: "2027-12-31", reactivateUserIds: ["u1"] });
        expect(res).toMatchObject({ reactivated: 1, access: { state: "active" } });
    });

    it("refuses an archived template and writes audit entries", async () => {
        const err = await fixtureApi.applyTemplate("fx-acme", { templateKey: "starter-2025", clearOverrides: true }).catch((e) => e);
        expect(err.status).toBe(422);
        const log = await fixtureApi.audit({ firmId: "fx-lakshmi" });
        expect(log.items.some((e) => e.action === "limit.set")).toBe(true);
    });

    it("provider contact round-trips", async () => {
        await fixtureApi.putProvider({ name: "Help desk", email: null, phone: "+91 1" });
        expect((await fixtureApi.getProvider()).provider).toEqual({ name: "Help desk", email: null, phone: "+91 1" });
    });
});
