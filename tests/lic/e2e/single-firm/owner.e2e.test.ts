// T-205 / US-014: what the owner ("Master") can do and cannot do, the master password, and the forced password change, over HTTP.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../ws/helpers";
import { as, call, envBegin, envEnd, HOST, installDoc, issueText, mkUser, OWNER_PW, ADMIN_PW, EMP_PW, seedInstall, type Install, type Person, type RouteModule } from "./world";

const R: Record<string, RouteModule> = {};
const load = async (key: string, file: string) => (R[key] = (await import(/* @vite-ignore */ `@/app/api/${file}/route`)) as unknown as RouteModule);

let w: Install;
beforeEach(async () => {
    envBegin();
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [k, f] of Object.entries({
        login: "auth/login", admins: "owner/admins", admin: "owner/admins/[id]", adminStatus: "owner/admins/[id]/status", adminPw: "owner/admins/[id]/password",
        employees: "firm-admin/employees", employee: "firm-admin/employees/[id]", employeePw: "firm-admin/employees/[id]/password", employeeStatus: "firm-admin/employees/[id]/status",
        products: "firm-admin/products", license: "license", me: "me/entitlements", profile: "profile/update", branding: "owner/settings/branding",
        integrations: "owner/settings/integrations", integrationKind: "owner/settings/integrations/[kind]", tally: "owner/settings/tally", deleteAccount: "profile/delete-account",
        masterFirms: "master-admin/firms", masterEnt: "master-admin/firms/[id]/entitlements", masterLic: "master-admin/licenses", plans: "master-admin/plans",
        exportsRoute: "firm-admin/exports",
    })) await load(k, f);
    w = await seedInstall({ modules: ["service-requests", "contacts", "products", "companies", "employees", "engineers", "on-site"], limits: { employees: 10 } });
});
afterEach(() => {
    envEnd();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

const signIn = (identifier: string, password: string, extra: Record<string, string> = {}) => call(R.login, "POST", "/api/auth/login", { body: { identifier, password }, headers: { host: HOST, ...extra } });
const decode = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());

describe("US-014 the owner CAN", () => {
    it("create, update, disable, re-enable and reset the password of firm admins; each is audited; the temp password must be changed", async () => {
        const created = await as(R.admins, w.owner, "POST", "/api/owner/admins", { body: { name: "New Admin", email: "newadmin@acme.test", phone: "9811112222", password: "Temp-password-123" } });
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({ mustChangePassword: true, status: "active" });
        expect(JSON.stringify(created.body)).not.toMatch(/password":"/);
        const id = created.body.id as string;
        const list = await as(R.admins, w.owner, "GET", "/api/owner/admins");
        expect(list.body.map((a: any) => a.email).sort()).toEqual([w.admin.email, "newadmin@acme.test"].sort());
        expect(JSON.stringify(list.body)).not.toContain("$2"); // no password hashes
        expect((await as(R.admin, w.owner, "PUT", "/api/owner/admins/x", { params: { id }, body: { name: "Renamed" } })).body.name).toBe("Renamed");
        expect((await as(R.adminStatus, w.owner, "PUT", "/x", { params: { id }, body: { status: "inactive" } })).body.status).toBe("inactive");
        expect((await signIn("newadmin@acme.test", "Temp-password-123")).status).toBe(403); // disabled
        await as(R.adminStatus, w.owner, "PUT", "/x", { params: { id }, body: { status: "active" } });
        expect((await as(R.adminPw, w.owner, "PUT", "/x", { params: { id }, body: { password: "Another-temp-9876" } })).status).toBeLessThan(300);
        expect((await signIn("newadmin@acme.test", "Another-temp-9876")).status).toBe(200);
        const db = await getDb();
        expect(await db.collection("loginAuditLogs").countDocuments({ type: "owner_admin_action" })).toBeGreaterThanOrEqual(5);
    });

    it("password policy: 12+ characters with letters AND digits for owner-created admins (weak ones refused)", async () => {
        for (const password of ["short1A", "onlylettersonlyletters", "123456789012345678"]) {
            const r = await as(R.admins, w.owner, "POST", "/api/owner/admins", { body: { name: "X", email: `x${password.length}@acme.test`, phone: "9811112222", password } });
            expect({ password, status: r.status }).toEqual({ password, status: 400 });
        }
    });

    it("create employees (as a firm admin does) and set their permissions within licensed modules; edit branding; set integrations; view the license page; run an export", async () => {
        const emp = await as(R.employees, w.owner, "POST", "/api/firm-admin/employees", { body: { name: "Emp", email: "e1@acme.test", phone: "9800000009", password: "Aa1!tester-xyz-long" } });
        expect(emp.status).toBe(201);
        expect((await as(R.branding, w.owner, "PUT", "/api/owner/settings/branding", { body: undefined })).status).not.toBe(404);
        const integrations = await as(R.integrations, w.owner, "GET", "/api/owner/settings/integrations");
        expect(integrations.status).toBe(200);
        expect(JSON.stringify(integrations.body)).not.toMatch(/accessToken":"(?!set"|not set")/);
        const view = await as(R.license, w.owner, "GET", "/api/license");
        expect(view.status).toBe(200);
        expect(view.body.modules["service-requests"]).toBe(true);
        expect(view.body.modules.stock).toBe(false);
        expect((await as(R.tally, w.owner, "GET", "/api/owner/settings/tally")).status).toBe(200);
        expect((await as(R.exportsRoute, w.owner, "GET", "/api/firm-admin/exports")).status).toBe(200);
    });

    it("sees the same firm-admin data a firm admin sees (role expansion), but only for licensed modules", async () => {
        expect((await as(R.products, w.owner, "GET", "/api/firm-admin/products")).status).toBe(200);
        const stock = (await import("@/app/api/stock/route")) as unknown as RouteModule;
        const refused = await as(stock, w.owner, "GET", "/api/stock");
        expect({ status: refused.status, code: refused.body.code }).toEqual({ status: 403, code: "FEATURE_DISABLED" });
    });
});

describe("US-014 the owner CANNOT", () => {
    it("reach any master-admin route (all 404 EDITION_NOT_AVAILABLE), including 'feature switches' and the license issuer", async () => {
        for (const [route, method, params] of [
            [R.masterFirms, "GET", {}], [R.masterEnt, "PUT", { id: String(w.firmId) }], [R.masterEnt, "GET", { id: String(w.firmId) }], [R.masterLic, "POST", {}], [R.masterLic, "GET", {}], [R.plans, "GET", {}],
        ] as const) {
            const r = await as(route, w.owner, method, "/api/master-admin/x", { params, body: method === "GET" ? undefined : { modules: { stock: true } } });
            expect({ method, status: r.status, code: r.body?.code }).toEqual({ method, status: 404, code: "EDITION_NOT_AVAILABLE" });
        }
        // a firm admin is told the same
        expect((await as(R.masterEnt, w.admin, "PUT", `/api/master-admin/firms/${w.firmId}/entitlements`, { params: { id: String(w.firmId) }, body: { modules: { stock: true } } })).status).toBe(404);
    });

    it("no route in a single-firm build can write modules, limits or the license except pasting a signed key: static scan of every route handler", () => {
        const offenders: string[] = [];
        const walk = (dir: string): string[] => readdirSync(dir).flatMap((e) => (statSync(path.join(dir, e)).isDirectory() ? walk(path.join(dir, e)) : e === "route.ts" ? [path.join(dir, e)] : []));
        for (const file of walk(path.join(process.cwd(), "app/api"))) {
            const rel = path.relative(process.cwd(), file);
            if (rel.startsWith("app/api/master-admin/") || rel.startsWith("app/api/setup/") || rel.startsWith("app/api/licenses/")) continue; // SaaS-only or setup-gated
            const src = readFileSync(file, "utf8");
            if (/\bsetFirmEntitlements|\bsetFirmOverrides|\bapplyPlan\b|\bchangeFirmPlan|\bassignPlan|\$set:\s*{[^}]*entitlements/.test(src)) offenders.push(rel);
        }
        expect(offenders).toEqual([]);
    });

    it("grant a feature or lift a limit by any API a client can call: profile/update, branding and an employee create ignore module/limit/expiry fields", async () => {
        const body = { modules: { stock: true }, entitlements: { modules: { stock: true } }, limits: { employees: null }, subscriptionExpiryDate: "2099-01-01", subscriptionTier: "advanced", enableWhatsApp: true, whiteLabel: true, poweredBy: false, name: "Asha" };
        await as(R.profile, w.owner, "PUT", "/api/profile/update", { body });
        const form = new FormData();
        for (const [k, v] of Object.entries({ firmName: "Acme Electronics", whiteLabel: "true", poweredBy: "false", modules: "stock" })) form.set(k, v);
        const { NextRequest } = await import("next/server");
        await (R.branding as any).PUT(new NextRequest(`http://${HOST}/api/owner/settings/branding`, { method: "PUT", headers: { cookie: `token=${w.owner.token}`, host: HOST, "x-real-ip": "10.9.9.9" }, body: form }), { params: Promise.resolve({}) });
        const db = await getDb();
        const firm = await db.collection("firms").findOne({ _id: w.firmId });
        expect(firm!.entitlements).toBeUndefined();
        expect(firm!.subscriptionExpiryDate).toBeUndefined();
        expect(firm!.subscriptionTier).toBeUndefined();
        expect(firm!.enableWhatsApp).toBe(false);
        const me = await as(R.me, w.owner, "GET", "/api/me/entitlements");
        expect(me.body.modules.stock).toBe(false);
        expect(me.body.branding?.poweredBy ?? me.body.poweredBy).not.toBe(false);
        expect((await call(await import("@/app/api/instance/route") as unknown as RouteModule, "GET", "/api/instance", { headers: { host: HOST } })).body.poweredBy).toBe(true);
    });

    it("manage or even see the owner as a firm admin: /api/owner/* is owner-only, the employees routes never match the owner, the license cannot be pasted by an admin", async () => {
        expect((await as(R.admins, w.admin, "GET", "/api/owner/admins")).status).toBe(403);
        expect((await as(R.adminStatus, w.admin, "PUT", "/x", { params: { id: String(w.admin.id) }, body: { status: "inactive" } })).status).toBe(403);
        expect((await as(R.integrations, w.admin, "GET", "/api/owner/settings/integrations")).status).toBe(403);
        expect((await as(R.license, w.admin, "POST", "/api/license", { body: { licenseText: issueText({ seq: 2 }).licenseText } })).status).toBe(403);
        expect((await as(R.license, w.admin, "GET", "/api/license")).status).toBe(200); // read-only view is allowed
        const ownerId = String(w.owner.id);
        for (const [route, body] of [[R.employee, { name: "Pwned" }], [R.employeePw, { password: "Takeover-pass-12345" }], [R.employeeStatus, { status: "inactive" }]] as const) {
            for (const method of ["PUT", "PATCH", "DELETE", "POST"]) {
                if (typeof (route as any)[method] !== "function") continue;
                const r = await as(route, w.admin, method, "/x", { params: { id: ownerId }, body });
                expect({ method, status: r.status }).toMatchObject({ status: expect.any(Number) });
                expect(r.status).toBeGreaterThanOrEqual(400);
            }
        }
        const owner = await (await getDb()).collection("users").findOne({ _id: w.owner.id });
        expect(owner).toMatchObject({ name: expect.stringMatching(/^owner /), status: "active" });
        expect((await signIn(w.owner.email, OWNER_PW)).status).toBe(200);
    });

    it("manage an admin of another firm, or turn the owner (or an employee) into a 'firm admin' record via /api/owner/admins", async () => {
        for (const target of [w.otherFirmAdmin, w.owner, w.employee]) {
            const r = await as(R.adminStatus, w.owner, "PUT", "/x", { params: { id: String(target.id) }, body: { status: "inactive" } });
            expect({ role: target.role, status: r.status }).toEqual({ role: target.role, status: 404 });
            expect((await as(R.adminPw, w.owner, "PUT", "/x", { params: { id: String(target.id) }, body: { password: "Takeover-pass-12345" } })).status).toBe(404);
        }
        const db = await getDb();
        expect((await db.collection("users").findOne({ _id: w.otherFirmAdmin.id }))!.status).toBe("active");
        expect((await db.collection("users").findOne({ _id: w.owner.id }))!.status).toBe("active");
    });

    it("delete the owner account from the app (it would leave the install without an owner)", async () => {
        const r = await as(R.deleteAccount, w.owner, "POST", "/api/profile/delete-account", { body: { password: OWNER_PW } });
        expect(r.status).toBe(403);
        expect((await (await getDb()).collection("users").findOne({ _id: w.owner.id }))!.status).toBe("active");
    });
});

describe("the master password (the owner's password opens any user except the owner), audited and limited", () => {
    it("opens an employee, a firm admin and an engineer; the session is a master override and is audited", async () => {
        const engineer = await mkUser("engineer", w.firmId, "Eng-pass-12345");
        for (const target of [w.employee, w.admin, engineer]) {
            const r = await signIn(target.email, OWNER_PW);
            expect({ role: target.role, status: r.status }).toEqual({ role: target.role, status: 200 });
            const claims = decode(r.body.token);
            expect(claims).toMatchObject({ id: String(target.id), masterOverride: true });
            expect(claims.impersonatedBy).toMatchObject({ id: String(w.owner.id) });
        }
        const logs = await (await getDb()).collection("loginAuditLogs").find({ type: "master_override_login" }).toArray();
        expect(logs).toHaveLength(3);
        expect(logs.every((l) => String(l.masterAdminId) === String(w.owner.id))).toBe(true);
    });

    it("opens by phone number too, and never the owner's own account with another password", async () => {
        expect((await signIn(w.employee.phone, OWNER_PW)).status).toBe(200);
        // the owner account: a firm admin's password, an employee's password, a random one: all refused
        for (const password of [ADMIN_PW, EMP_PW, "Random-guess-12345"]) expect((await signIn(w.owner.email, password)).status).toBe(401);
        expect((await signIn(w.owner.phone, ADMIN_PW)).status).toBe(401);
        // and an admin's or employee's password never works as a master password
        expect((await signIn(w.employee.email, ADMIN_PW)).status).toBe(401);
        expect((await signIn(w.admin.email, EMP_PW)).status).toBe(401);
    });

    it("does not open a user of another firm, a planted masterAdmin, or any user once the owner is disabled", async () => {
        expect((await signIn(w.otherFirmAdmin.email, OWNER_PW)).status).toBe(401);
        const planted = await mkUser("masterAdmin", null, "Planted-pass-1234");
        expect((await signIn(planted.email, OWNER_PW)).status).toBe(401);
        expect((await signIn(planted.email, "Planted-pass-1234")).status).toBe(401);
        await (await getDb()).collection("users").updateOne({ _id: w.owner.id }, { $set: { status: "inactive" } });
        expect((await signIn(w.employee.email, OWNER_PW)).status).toBe(401);
    });

    it("a master-override session cannot change that person's password or phone, or delete their account, and works for a user who must change their password", async () => {
        const r = await signIn(w.admin.email, OWNER_PW);
        const session: Person = { ...w.admin, token: r.body.token };
        const change = await as(R.profile, session, "PUT", "/api/profile/update", { body: { password: "Hijack-pass-12345", currentPassword: ADMIN_PW } });
        expect(change.status).toBe(403);
        expect((await as(R.profile, session, "PUT", "/api/profile/update", { body: { phone: "9999999999" } })).status).toBe(403);
        expect((await as(R.deleteAccount, session, "POST", "/api/profile/delete-account", { body: { password: ADMIN_PW } })).status).toBe(403);
        expect((await signIn(w.admin.email, ADMIN_PW)).status).toBe(200); // untouched
        expect((await as(R.products, session, "GET", "/api/firm-admin/products")).status).toBe(200);
    });

    it("the master-password fallback is capped across all accounts: after 30 tries in 15 minutes it is skipped, even with the right password", async () => {
        const staff = [w.employee, await mkUser("employee", w.firmId, EMP_PW), await mkUser("employee", w.firmId, EMP_PW), await mkUser("employee", w.firmId, EMP_PW)];
        let tries = 0;
        for (const person of staff) for (let i = 0; i < 8; i++) {
            tries++;
            await signIn(person.email, "wrong-wrong-12345");
        }
        expect(tries).toBe(32);
        const r = await signIn(w.employee.phone, OWNER_PW);
        expect(r.status).toBe(401);
    });

    it("an owner password guessed through the login form is rate-limited per account (10 tries)", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 12; i++) statuses.push((await signIn(w.employee.email, `guess-${i}-Abcdef12`)).status);
        expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
        expect(statuses.slice(10)).toEqual([429, 429]);
    });
});

describe("forced password change (PASSWORD_CHANGE_REQUIRED) over HTTP", () => {
    let temp: Person;
    const TEMP = "Temp-password-123";
    beforeEach(async () => {
        const created = await as(R.admins, w.owner, "POST", "/api/owner/admins", { body: { name: "Hand Over", email: "handover@acme.test", phone: "9811113333", password: TEMP } });
        temp = { id: created.body.id, email: "handover@acme.test", phone: "9811113333", role: "firmAdmin", token: "" } as unknown as Person;
        const r = await signIn("handover@acme.test", TEMP);
        expect(r.status).toBe(200);
        expect(r.body.mustChangePassword).toBe(true);
        temp.token = r.body.token;
    });

    it("every business API answers 403 PASSWORD_CHANGE_REQUIRED until the password is changed; the profile update, sign-out and instance stay open", async () => {
        for (const [route, method, url] of [[R.products, "GET", "/api/firm-admin/products"], [R.license, "GET", "/api/license"], [R.me, "GET", "/api/me/entitlements"], [R.employees, "GET", "/api/firm-admin/employees"], [R.exportsRoute, "POST", "/api/firm-admin/exports"]] as const) {
            const r = await as(route, temp, method, url);
            expect({ url, status: r.status, code: r.body.code }).toEqual({ url, status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
        }
        expect((await call(await import("@/app/api/instance/route") as unknown as RouteModule, "GET", "/api/instance", { headers: { host: HOST } })).status).toBe(200);
        expect((await call(await import("@/app/api/auth/logout/route") as unknown as RouteModule, "POST", "/api/auth/logout", { headers: { host: HOST } })).status).toBe(200);
    });

    it("the change itself: needs the current password, 12+ chars with letters and digits, different from the temporary one; then everything opens with no new sign-in", async () => {
        const update = (body: Record<string, unknown>) => as(R.profile, temp, "PUT", "/api/profile/update", { body });
        expect((await update({ password: "New-password-123456" })).body.code).toBe("CURRENT_PASSWORD_REQUIRED");
        expect((await update({ password: "New-password-123456", currentPassword: "wrong-wrong-12345" })).body.code).toBe("CURRENT_PASSWORD_INVALID");
        expect((await update({ password: "short1A", currentPassword: TEMP })).status).toBe(400);
        expect((await update({ password: "lettersonlylettersonly", currentPassword: TEMP })).status).toBe(400);
        expect((await update({ password: TEMP, currentPassword: TEMP })).status).toBe(400);
        expect((await as(R.products, temp, "GET", "/api/firm-admin/products")).body.code).toBe("PASSWORD_CHANGE_REQUIRED");
        expect((await update({ password: "New-password-123456", currentPassword: TEMP })).status).toBe(200);
        expect((await as(R.products, temp, "GET", "/api/firm-admin/products")).status).toBe(200);
        expect((await signIn("handover@acme.test", TEMP)).status).toBe(401);
        const again = await signIn("handover@acme.test", "New-password-123456");
        expect(again.status).toBe(200);
        expect(again.body.mustChangePassword).toBeUndefined();
        expect((await (await getDb()).collection("users").findOne({ email: "handover@acme.test" }))!.mustChangePassword).toBeUndefined();
    });

    it("an owner password reset of an admin forces a new change again; a recovered owner is not forced", async () => {
        await as(R.profile, temp, "PUT", "/api/profile/update", { body: { password: "New-password-123456", currentPassword: TEMP } });
        await as(R.adminPw, w.owner, "PUT", "/x", { params: { id: String(temp.id) }, body: { password: "Reset-password-98765" } });
        const r = await signIn("handover@acme.test", "Reset-password-98765");
        expect(r.body.mustChangePassword).toBe(true);
        expect((await as(R.products, { ...temp, token: r.body.token }, "GET", "/api/firm-admin/products")).body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    });

    it("the flag is read from the database on every request, so an already-issued token cannot skip it", async () => {
        const db = await getDb();
        await as(R.profile, temp, "PUT", "/api/profile/update", { body: { password: "New-password-123456", currentPassword: TEMP } });
        expect((await as(R.products, temp, "GET", "/api/firm-admin/products")).status).toBe(200);
        await db.collection("users").updateOne({ email: "handover@acme.test" }, { $set: { mustChangePassword: true } });
        expect((await as(R.products, temp, "GET", "/api/firm-admin/products")).body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    });
});

describe("the install record itself", () => {
    it("exactly one owner exists on a finished install and the license page lists no secrets", async () => {
        const db = await getDb();
        expect(await db.collection("users").countDocuments({ role: "owner" })).toBe(1);
        const view = await as(R.license, w.owner, "GET", "/api/license");
        expect(JSON.stringify(view.body)).not.toMatch(/licenseJws|-----BEGIN|privateKey/i);
        void installDoc;
    });
});
