// Web side of the owner role and single-firm edition (PLAN T-190): edition switches, owner routing, the forced password change,
// the owner's Administration area, and "no literal firmAdmin comparisons left in components/".
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submitPasswordChange } from "@/components/auth/change-password-api";
import { ForcedPasswordChange } from "@/components/auth/forced-password-change";
import {
    installPasswordChangeInterceptor, isPasswordChangeRequiredBody, isPasswordChangeRequiredResponse, loginRequiresPasswordChange, mustChangeNow,
} from "@/components/auth/password-change-required";
import { FIRM_ADMIN_PASSWORD_POLICY, passwordPolicyFor, validatePassword, validatePasswordChange } from "@/components/auth/password-policy";
import { isUnavailableStatus, ownerRequest, toLoadState } from "@/components/owner/api";
import {
    connectionState, effectiveSecure, emailSaveBody, isOwnerAdminTab, OWNER_ADMIN_TABS, ownerAreaFromParam, tallySelection, validateAdminForm, validateResetPassword,
} from "@/components/owner/logic";
import { emailValues } from "@/components/owner/integrations-panel";
import { dashboardKeyFor } from "@/components/owner/routing";

const ROOT = resolve(__dirname, "../../..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");
function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
    return out;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("owner routing", () => {
    it("single-firm: the owner gets the owner dashboard, master admin gets nothing", () => {
        expect(dashboardKeyFor("owner", true)).toBe("owner");
        expect(dashboardKeyFor("masterAdmin", true)).toBeNull();
    });
    it("SaaS: today's mapping, no owner", () => {
        expect(dashboardKeyFor("masterAdmin", false)).toBe("master-admin");
        expect(dashboardKeyFor("owner", false)).toBeNull();
    });
    it("every other role maps the same in both editions", () => {
        const expected: Record<string, string> = {
            firmAdmin: "firm-admin", employee: "employee", customer: "customer", "service-center": "service-center", engineer: "engineer", branchManager: "branch-manager",
        };
        for (const [role, key] of Object.entries(expected)) {
            expect(dashboardKeyFor(role, true)).toBe(key);
            expect(dashboardKeyFor(role, false)).toBe(key);
        }
        expect(dashboardKeyFor("nobody", true)).toBeNull();
        expect(dashboardKeyFor(undefined, false)).toBeNull();
    });
    it("both pages route through dashboardKeyFor and render OwnerDashboard for the owner", () => {
        for (const page of ["app/page.tsx", "app/dashboard/page.tsx"]) {
            const src = read(page);
            expect(src).toContain("dashboardKeyFor(user.role, isSingleFirm())");
            expect(src).toMatch(/case "owner":\s*return <OwnerDashboard \/>/);
            expect(src).not.toMatch(/case "firmAdmin"/);
        }
    });
});

describe("edition switches", () => {
    const saved = process.env.SMARTCARE_EDITION;
    afterEach(() => {
        if (saved === undefined) delete process.env.SMARTCARE_EDITION;
        else process.env.SMARTCARE_EDITION = saved;
        vi.resetModules();
    });

    it("/home redirects away in single-firm and shows the marketing page in SaaS", async () => {
        vi.doMock("next/navigation", () => ({
            redirect: (to: string) => {
                throw new Error(`NEXT_REDIRECT:${to}`);
            },
        }));
        process.env.SMARTCARE_EDITION = "single-firm";
        const single = await import("@/app/home/page");
        expect(() => single.default()).toThrow("NEXT_REDIRECT:/");
        process.env.SMARTCARE_EDITION = "saas";
        const saas = await import("@/app/home/page");
        expect(() => saas.default()).not.toThrow();
        vi.doUnmock("next/navigation");
    });

    it("/register: no firm or service-center sign-up in single-firm, unchanged in SaaS", async () => {
        vi.doMock("next/navigation", () => ({ useRouter: () => ({ replace() {}, push() {} }) }));
        process.env.SMARTCARE_EDITION = "single-firm";
        const single = await import("@/app/register/page");
        const singleHtml = renderToStaticMarkup(createElement(single.default));
        expect(singleHtml).toContain("Create Customer Account");
        expect(singleHtml).not.toContain("Distributor/Firm");
        expect(singleHtml).not.toContain("Service Center");
        expect(singleHtml).not.toContain("Partner with SmartCare");
        vi.resetModules();
        vi.doMock("next/navigation", () => ({ useRouter: () => ({ replace() {}, push() {} }) }));
        process.env.SMARTCARE_EDITION = "saas";
        const saas = await import("@/app/register/page");
        const saasHtml = renderToStaticMarkup(createElement(saas.default));
        expect(saasHtml).toContain("Distributor/Firm");
        expect(saasHtml).toContain("Service Center");
        vi.doUnmock("next/navigation");
    });

    it("the firm-admin dashboard hides the SaaS plan UI in single-firm", () => {
        const src = read("components/dashboards/firm-admin-dashboard.tsx");
        expect(src).toContain('entitlements.edition === "saas" && <Button');
        expect(src).toContain('entitlements.edition === "saas" && <TabsContent value="plan"');
        expect(src).toContain('entitlements.edition === "saas" && <Card');
    });

    it("password rule follows the edition: strict for owner and firm admin in single-firm only", () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        expect(passwordPolicyFor("owner").minLength).toBe(12);
        expect(passwordPolicyFor("firmAdmin").requireLettersAndDigits).toBe(true);
        expect(passwordPolicyFor("employee").minLength).toBe(6);
        process.env.SMARTCARE_EDITION = "saas";
        expect(passwordPolicyFor("firmAdmin").minLength).toBe(6);
        expect(passwordPolicyFor("owner").requireLettersAndDigits).toBe(false);
    });
});

describe("password policy", () => {
    const strict = FIRM_ADMIN_PASSWORD_POLICY;
    it("needs 12+ characters with letters and digits", () => {
        expect(validatePassword("short1", strict)).toMatch(/at least 12/);
        expect(validatePassword("onlyletterslonglong", strict)).toMatch(/letters and digits/);
        expect(validatePassword("123456789012345", strict)).toMatch(/letters and digits/);
        expect(validatePassword("goodpassword12", strict)).toBeNull();
    });
    it("checks the change form: current, rule, difference, confirmation", () => {
        const errs = validatePasswordChange({ currentPassword: "", newPassword: "abc", confirmPassword: "x" }, strict);
        expect(errs.currentPassword).toBeTruthy();
        expect(errs.newPassword).toMatch(/12/);
        expect(errs.confirmPassword).toMatch(/do not match/);
        expect(validatePasswordChange({ currentPassword: "temporary12345", newPassword: "temporary12345", confirmPassword: "temporary12345" }, strict).newPassword).toMatch(/different/);
        expect(validatePasswordChange({ currentPassword: "temporary12345", newPassword: "brandnew12345", confirmPassword: "brandnew12345" }, strict)).toEqual({});
    });
});

describe("forced password change", () => {
    it("reads the login flag at the top level or on the user", () => {
        expect(loginRequiresPasswordChange({ token: "t", user: {}, mustChangePassword: true })).toBe(true);
        expect(loginRequiresPasswordChange({ token: "t", user: { mustChangePassword: true } })).toBe(true);
        expect(loginRequiresPasswordChange({ token: "t", user: {} })).toBe(false);
        expect(loginRequiresPasswordChange(null)).toBe(false);
    });
    it("takes over the app for a signed-in user only", () => {
        expect(mustChangeNow({ mustChangePassword: true }, false)).toBe(true);
        expect(mustChangeNow({}, true)).toBe(true);
        expect(mustChangeNow({}, false)).toBe(false);
        expect(mustChangeNow(null, true)).toBe(false);
    });
    it("recognises the 403 PASSWORD_CHANGE_REQUIRED answer and leaves the body readable", async () => {
        expect(isPasswordChangeRequiredBody({ code: "PASSWORD_CHANGE_REQUIRED" })).toBe(true);
        expect(isPasswordChangeRequiredBody({ code: "FEATURE_DISABLED" })).toBe(false);
        const res = json(403, { error: "You must set a new password before you continue.", code: "PASSWORD_CHANGE_REQUIRED" });
        expect(await isPasswordChangeRequiredResponse(res)).toBe(true);
        expect((await res.json()).code).toBe("PASSWORD_CHANGE_REQUIRED");
        expect(await isPasswordChangeRequiredResponse(json(403, { code: "FEATURE_DISABLED" }))).toBe(false);
        expect(await isPasswordChangeRequiredResponse(json(200, { code: "PASSWORD_CHANGE_REQUIRED" }))).toBe(false);
    });
    it("the fetch interceptor reports any API that demands the change, except /api/auth and /api/profile/update", async () => {
        const answer = json(403, { code: "PASSWORD_CHANGE_REQUIRED" });
        const calls: string[] = [];
        const target = { fetch: (async (input: RequestInfo | URL) => { calls.push(String(input)); return answer.clone(); }) as typeof fetch };
        const original = target.fetch;
        const onRequired = vi.fn();
        const restore = installPasswordChangeInterceptor(target, onRequired);
        await target.fetch("/api/firm-admin/employees");
        expect(onRequired).toHaveBeenCalledTimes(1);
        await target.fetch("/api/profile/update", { method: "PUT" });
        await target.fetch("/api/auth/logout", { method: "POST" });
        await target.fetch("https://x.example/api/auth/login");
        expect(onRequired).toHaveBeenCalledTimes(1);
        await target.fetch("/api/me/entitlements?x=1");
        expect(onRequired).toHaveBeenCalledTimes(2);
        restore();
        expect(target.fetch).toBe(original);
        expect(calls).toHaveLength(5);
    });
    it("does not report other failures", async () => {
        const target = { fetch: (async () => json(403, { code: "FEATURE_DISABLED" })) as unknown as typeof fetch };
        const onRequired = vi.fn();
        installPasswordChangeInterceptor(target, onRequired);
        await target.fetch("/api/anything");
        expect(onRequired).not.toHaveBeenCalled();
    });
    it("AuthProvider swaps the whole app for the change screen and sets the flag from login", () => {
        const src = read("components/auth-provider.tsx");
        expect(src).toMatch(/mustChangePassword && user \? \(\s*<ForcedPasswordChange/);
        expect(src).toContain("installPasswordChangeInterceptor(window");
        expect(src).toContain("loginRequiresPasswordChange(data)");
        expect(src).toContain("EntitlementsProvider key={sessionEpoch}"); // entitlements load again after the change
    });
    it("the screen shows the rule, has no navigation but Sign out, and no link", () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        const html = renderToStaticMarkup(createElement(ForcedPasswordChange, { role: "firmAdmin", name: "Asha", onChanged() {}, onSignOut() {} }));
        expect(html).toContain("Set a new password");
        expect(html).toContain("At least 12 characters, with both letters and digits.");
        expect(html).toContain("Sign out");
        expect(html).not.toContain("<a ");
        delete process.env.SMARTCARE_EDITION;
    });
    it("submits to PUT /api/profile/update and maps the server's answers", async () => {
        const seen: { url: string; init?: RequestInit }[] = [];
        const make = (res: Response) => (async (url: RequestInfo | URL, init?: RequestInit) => { seen.push({ url: String(url), init }); return res; }) as typeof fetch;
        expect(await submitPasswordChange({ currentPassword: "old", newPassword: "newer12345678" }, make(json(200, { message: "ok" })))).toEqual({ ok: true });
        expect(seen[0].url).toBe("/api/profile/update");
        expect(seen[0].init?.method).toBe("PUT");
        expect(JSON.parse(String(seen[0].init?.body))).toEqual({ currentPassword: "old", password: "newer12345678" });
        const wrong = await submitPasswordChange({ currentPassword: "x", newPassword: "newer12345678" }, make(json(400, { code: "CURRENT_PASSWORD_INVALID", error: "Your current password is incorrect." })));
        expect(wrong).toMatchObject({ ok: false, field: "currentPassword" });
        const weak = await submitPasswordChange({ currentPassword: "x", newPassword: "newer12345678" }, make(json(400, { code: "VALIDATION", error: "Password must be at least 12 characters." })));
        expect(weak).toMatchObject({ ok: false, field: "newPassword", message: "Password must be at least 12 characters." });
        const offline = await submitPasswordChange({ currentPassword: "x", newPassword: "y" }, (async () => { throw new TypeError("offline"); }) as typeof fetch);
        expect(offline).toMatchObject({ ok: false });
    });
});

describe("owner Administration", () => {
    it("lists the agreed sections and nothing about modules, plans or limits", () => {
        expect(OWNER_ADMIN_TABS.map((t) => t.value)).toEqual(["firm-admins", "users", "branding", "integrations", "tally", "inquiries", "export"]);
        for (const t of OWNER_ADMIN_TABS) expect(`${t.value} ${t.label}`).not.toMatch(/module|plan|limit|subscri|entitle|licen[cs]e|expir/i);
        expect(isOwnerAdminTab("users")).toBe(true);
        expect(isOwnerAdminTab("modules")).toBe(false);
    });
    it("no owner screen calls an API that changes modules, plans, limits or the Founder's licenses", () => {
        const files = [...walk(resolve(ROOT, "components/owner")), resolve(ROOT, "components/dashboards/owner-dashboard.tsx")];
        const paths = new Set<string>();
        for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/["'`](\/api\/[^"'`\s]*)["'`]/g)) paths.add(m[1].replace(/\$\{[^}]*\}/g, ":id"));
        expect([...paths].sort()).toEqual([
            "/api/firm-admin/connect-qr", "/api/firm-admin/employees", "/api/firm-admin/employees/:id/status", "/api/firm-admin/inquiries", "/api/firm-admin/inquiries/:id",
            "/api/instance", "/api/owner/admins", "/api/owner/admins/:id", "/api/owner/admins/:id/password", "/api/owner/admins/:id/status",
            "/api/owner/settings/branding", "/api/owner/settings/integrations", "/api/owner/settings/tally", "/api/owner/settings/tally/connection",
        ].sort());
        for (const p of paths) expect(p).not.toMatch(/master-admin|entitlements|plans|limits|modules|licen[cs]es?\b/);
    });
    it("owner files have no module switches or limit editors", () => {
        for (const f of [...walk(resolve(ROOT, "components/owner")), resolve(ROOT, "components/dashboards/owner-dashboard.tsx")]) {
            const src = readFileSync(f, "utf8");
            expect(src, f).not.toMatch(/from "@\/components\/master-admin/);
            expect(src, f).not.toMatch(/ModuleChecklist|LimitsEditor|PlanEditor|ui\/switch/);
        }
    });
    it("opens on Operations unless asked for Administration", () => {
        expect(ownerAreaFromParam(null)).toBe("operations");
        expect(ownerAreaFromParam("administration")).toBe("administration");
        expect(ownerAreaFromParam("bogus")).toBe("operations");
    });
    it("validates the firm-admin forms with the strict password rule", () => {
        expect(validateAdminForm({ name: "", email: "", phone: "", password: "" }, true)).toMatchObject({ name: expect.any(String), email: expect.any(String), phone: expect.any(String), password: expect.any(String) });
        expect(validateAdminForm({ name: "A", email: "a@x", phone: "99", password: "short1" }, true).password).toMatch(/12/);
        expect(validateAdminForm({ name: "A", email: "a@x", phone: "99" }, false)).toEqual({});
        expect(validateResetPassword("longpassword123")).toBeNull();
        expect(validateResetPassword("longpasswordonly")).toMatch(/letters and digits/);
    });
    it("shows 'Setup needed' until an integration is configured", () => {
        expect(connectionState(null, "whatsapp")).toBe("setup-needed");
        const status = { whatsapp: { configured: false }, email: { configured: true }, storage: { ok: true } };
        expect(connectionState(status, "whatsapp")).toBe("setup-needed");
        expect(connectionState(status, "email")).toBe("connected");
        expect(connectionState(status, "storage")).toBe("connected");
    });
    it("sends 'all' when every Tally collection is ticked", () => {
        expect(tallySelection(["a", "b"], ["a", "b"])).toBe("all");
        expect(tallySelection(["a"], ["a", "b"])).toEqual(["a"]);
    });
    it("a missing endpoint is 'unavailable', not an error and not fake data", async () => {
        for (const s of [404, 405, 501]) expect(isUnavailableStatus(s)).toBe(true);
        expect(isUnavailableStatus(500)).toBe(false);
        const missing = await ownerRequest("GET", "/api/owner/settings/tally", undefined, (async () => json(404, { error: "Not found" })) as unknown as typeof fetch);
        expect(toLoadState(missing)).toEqual({ kind: "unavailable" });
        const broken = await ownerRequest("GET", "/api/owner/admins", undefined, (async () => json(500, { error: "Failed to load firm admins." })) as unknown as typeof fetch);
        expect(toLoadState(broken)).toEqual({ kind: "error", message: "Failed to load firm admins." });
        const offline = await ownerRequest("GET", "/api/owner/admins", undefined, (async () => { throw new TypeError("x"); }) as unknown as typeof fetch);
        expect(toLoadState(offline)).toMatchObject({ kind: "error" });
        const ok = await ownerRequest("GET", "/api/owner/admins", undefined, (async () => json(200, [{ id: "1" }])) as unknown as typeof fetch);
        expect(toLoadState(ok)).toEqual({ kind: "ready", data: [{ id: "1" }] });
    });
    it("the panels render their loading state first", async () => {
        vi.doMock("@/hooks/use-toast", () => ({ useToast: () => ({ toast() {} }) }));
        const { FirmAdminsPanel } = await import("@/components/owner/firm-admins-panel");
        const { IntegrationsPanel } = await import("@/components/owner/integrations-panel");
        const { TallyPanel } = await import("@/components/owner/tally-panel");
        const { InquiriesPanel } = await import("@/components/owner/inquiries-panel");
        const { BrandingPanel } = await import("@/components/owner/branding-panel");
        for (const Panel of [FirmAdminsPanel, IntegrationsPanel, TallyPanel, InquiriesPanel, BrandingPanel]) {
            const html = renderToStaticMarkup(createElement(Panel));
            expect(html).toContain('data-testid="panel-loading"');
        }
        expect(renderToStaticMarkup(createElement(FirmAdminsPanel))).toContain("Add firm admin");
        vi.doUnmock("@/hooks/use-toast");
    });
});

describe("owner role in components/", () => {
    it("no literal firmAdmin role comparison is left (isFirmAdminRole is used instead)", () => {
        const offenders: string[] = [];
        for (const f of walk(resolve(ROOT, "components"))) {
            for (const line of readFileSync(f, "utf8").split("\n")) {
                // `role === "firmAdmin"`, `role !== 'firmAdmin'`, `"firmAdmin" === role`. Role arrays and unrelated names are fine,
                // and so is a line that names the owner too (components/entitlements: `role === "firmAdmin" || role === "owner"`).
                const compares = /role\s*[!=]==?\s*["']firmAdmin["']/.test(line) || /["']firmAdmin["']\s*[!=]==?\s*[\w.?]*role\b/.test(line);
                if (compares && !/["']owner["']/.test(line)) offenders.push(`${f.replace(`${ROOT}/`, "")}: ${line.trim()}`);
            }
        }
        expect(offenders).toEqual([]);
    });
    it("every listed file imports isFirmAdminRole", () => {
        for (const f of [
            "components/transport-challan-view.tsx", "components/modals/profile-settings-modal.tsx", "components/modals/on-site-details-modal.tsx",
            "components/modals/edit-transport-challan-modal.tsx", "components/modals/edit-engineer-modal.tsx", "components/modals/create-engineer-modal.tsx",
            "components/modals/create-service-request-modal.tsx", "components/modals/on-site-ticket-form-modal.tsx",
            "components/serial-anchor/anchor-correct-button.tsx", "components/serial-anchor/grandfathered-note.tsx",
        ]) expect(read(f), f).toContain('import { isFirmAdminRole } from "@/lib/auth/roles"');
    });
    it("auth-provider accepts the owner role", () => {
        expect(read("components/auth-provider.tsx")).toMatch(/role: "masterAdmin" \| "firmAdmin" \| "owner"/);
    });
});

beforeEach(() => {
    delete process.env.SMARTCARE_EDITION;
});

describe("single-firm bundle hygiene (T-190 follow-up)", () => {
    it("the master-admin dashboard is a dynamic import behind a literal edition check, and no page imports it statically", () => {
        const lazy = read("components/dashboards/master-admin-lazy.tsx");
        expect(lazy).toContain('process.env.SMARTCARE_EDITION === "single-firm"');
        expect(lazy).toMatch(/\?\s*null\s*:\s*dynamic\(\(\) => import\("@\/components\/dashboards\/master-admin-dashboard"\)/);
        for (const page of ["app/page.tsx", "app/dashboard/page.tsx"]) {
            const src = read(page);
            expect(src).not.toContain('from "@/components/dashboards/master-admin-dashboard"');
            expect(src).toContain('from "@/components/dashboards/master-admin-lazy"');
            expect(src).toContain("MasterAdminDashboard ? <MasterAdminDashboard /> : <LoginForm />");
        }
    });
    it("only the lazy wrapper imports the master-admin dashboard", () => {
        const importers = walk(resolve(ROOT, "components")).concat(walk(resolve(ROOT, "app")))
            .filter((f) => /from "@\/components\/dashboards\/master-admin-dashboard"|import\("@\/components\/dashboards\/master-admin-dashboard"\)/.test(readFileSync(f, "utf8")))
            .map((f) => f.replace(`${ROOT}/`, ""));
        expect(importers).toEqual(["components/dashboards/master-admin-lazy.tsx"]);
    });
    it("the firm-admin dashboard asks for subscription payments only in SaaS", () => {
        const src = read("components/dashboards/firm-admin-dashboard.tsx");
        expect(src).toContain('if (entitlements.edition === "saas") fetchTransactions();');
        expect(src.match(/fetchTransactions\(\)/g)).toHaveLength(1);
    });
});

describe("email card: secure connection", () => {
    it("a newly typed port decides, else the saved value, else the saved port", () => {
        expect(effectiveSecure(false, 587, 465)).toBe(true);
        expect(effectiveSecure(true, 465, 587)).toBe(false);
        expect(effectiveSecure(true, 587, 587)).toBe(true);
        expect(effectiveSecure(true, 587)).toBe(true);
        expect(effectiveSecure(true, 587, NaN)).toBe(true);
        expect(effectiveSecure(false, 465)).toBe(false);
        expect(effectiveSecure(null, 465)).toBe(true);
        expect(effectiveSecure(null, 587)).toBe(false);
        expect(effectiveSecure(null, null, 465)).toBe(true);
        expect(effectiveSecure(undefined, null)).toBe(false);
    });
    it("sends the shown value with the typed fields and never invents a password", () => {
        expect(emailSaveBody({ port: 465 }, true)).toEqual({ port: 465, secure: true });
        const body = emailSaveBody({ host: "mail.x.test" }, false);
        expect(body).toEqual({ host: "mail.x.test", secure: false });
        expect("password" in body).toBe(false);
    });
    it("the card has a labelled checkbox, only on the email card, loaded from the saved value", () => {
        const src = read("components/owner/integrations-panel.tsx");
        expect(src).toMatch(/<label htmlFor=\{`\$\{id\}-secure`\}[\s\S]*?type="checkbox" checked=\{secure\}/);
        expect(src).toContain("Use a secure connection (SSL/TLS)");
        expect(src).toContain("savedSecure={state.data.email.secure ?? null}");
        expect(src).toContain("secureChoice ?? effectiveSecure(savedSecure, savedPort,");
        expect(src).toContain("setSecureChoice(null)");
        expect(src).toContain("hasSecure ? emailSaveBody(body, secure) : body");
    });
});

describe("email card pre-fill and wizard follow-the-port", () => {
    it("pre-fills host, port, user and from; never a password", () => {
        const v = emailValues({ configured: true, host: "mail.x.test", port: 465, secure: true, user: "me", from: "a@x.test" });
        expect(v).toEqual({ host: "mail.x.test", port: "465", user: "me", from: "a@x.test" });
        expect(emailValues({ configured: false })).toEqual({ host: "", port: "", user: "", from: "" });
    });
    it("a pre-filled port equals the saved port, so the saved secure value stays until the port is edited", () => {
        expect(effectiveSecure(false, 587, 587)).toBe(false);
        expect(effectiveSecure(false, 587, 465)).toBe(true);
    });
    it("the wizard email form follows the port until the box is clicked", () => {
        expect(effectiveSecure(null, null, 587)).toBe(false);
        expect(effectiveSecure(null, null, 465)).toBe(true);
        const src = read("components/license/wizard.tsx");
        expect(src).toContain("emSecureTouched ? em.secure : effectiveSecure(null, null, Number(em.port))");
        expect(src).toContain("secure: emSecure,");
        expect(src.match(/className="h-4 w-4 shrink-0"/g)?.length).toBe(2);
    });
});
