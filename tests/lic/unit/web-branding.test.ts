// Web side of branding, legal pages and the data export (PLAN T-193).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasOwnChrome } from "@/components/branding/brand-provider";
import {
    exportBrandName, getBrand, loadBrand, resetBrandForTests, snapshotFromInstance, subscribeBrand,
} from "@/components/branding/brand-store";
import { listExports, normalizeExports, startExport } from "@/components/data-export/api";
import { activeExport, canExportData, expiryLabel, formatBytes, isExpired, totalRecords } from "@/components/data-export/logic";

const ROOT = resolve(__dirname, "../../..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const asFetch = (fn: (...a: unknown[]) => Promise<Response>) => fn as unknown as typeof fetch;

const saved = process.env.SMARTCARE_EDITION;
beforeEach(() => {
    resetBrandForTests();
    (globalThis as { localStorage?: unknown }).localStorage = undefined;
});
afterEach(() => {
    if (saved === undefined) delete process.env.SMARTCARE_EDITION;
    else process.env.SMARTCARE_EDITION = saved;
    resetBrandForTests();
});

describe("brand store", () => {
    it("SaaS: fixed product wording, no logo, no Powered-by mark, nothing fetched", () => {
        process.env.SMARTCARE_EDITION = "saas";
        const fetchFn = vi.fn();
        loadBrand(fetchFn as unknown as typeof fetch);
        expect(fetchFn).not.toHaveBeenCalled();
        expect(getBrand()).toMatchObject({ singleFirm: false, name: "SmartCare", logoUrl: null, poweredBy: false });
        expect(exportBrandName()).toBe("Smart Care");
    });
    it("single-firm: the firm's name and logo, and the mark stays unless the server says white-label", () => {
        const acme = snapshotFromInstance({ firmName: " Acme Electronics ", logoUrl: "https://f.example/logo.png", poweredBy: true }, true);
        expect(acme).toMatchObject({ singleFirm: true, name: "Acme Electronics", logoUrl: "https://f.example/logo.png", poweredBy: true, loaded: true });
        expect(snapshotFromInstance({ firmName: "Acme", poweredBy: false }, true).poweredBy).toBe(false);
        // Anything but an explicit `false` keeps the mark (Q9: hidden only when whiteLabel).
        expect(snapshotFromInstance({ firmName: "Acme" }, true).poweredBy).toBe(true);
        expect(snapshotFromInstance({ firmName: "Acme", poweredBy: "no" }, true).poweredBy).toBe(true);
        // Missing name falls back to the product, never to an empty header.
        expect(snapshotFromInstance({}, true).name).toBe("SmartCare");
        expect(snapshotFromInstance(null, true).logoUrl).toBeNull();
        expect(snapshotFromInstance({ firmName: "A", contact: { phone: "99", email: " " } }, true).contact).toEqual({ phone: "99", email: undefined, address: undefined });
    });
    it("single-firm: loads /api/instance once, tells listeners, and Excel titles use the firm's name", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        const fetchFn = vi.fn(async () => json(200, { firmName: "Acme Electronics", logoUrl: null, poweredBy: false }));
        const seen = vi.fn();
        subscribeBrand(seen);
        expect(getBrand().loaded).toBe(false);
        loadBrand(fetchFn as unknown as typeof fetch);
        loadBrand(fetchFn as unknown as typeof fetch);
        await vi.waitFor(() => expect(getBrand().loaded).toBe(true));
        expect(fetchFn).toHaveBeenCalledTimes(1);
        expect((fetchFn.mock.calls as unknown as string[][])[0][0]).toBe("/api/instance");
        expect(seen).toHaveBeenCalled();
        expect(getBrand()).toMatchObject({ name: "Acme Electronics", poweredBy: false });
        expect(exportBrandName()).toBe("Acme Electronics");
    });
    it("single-firm: a failed instance call keeps the product name and marks it loaded", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        loadBrand(asFetch(async () => json(404, {})));
        await vi.waitFor(() => expect(getBrand().loaded).toBe(true));
        expect(getBrand().name).toBe("SmartCare");
    });
    it("pages that draw their own header do not get a second one", () => {
        for (const p of ["/privacy", "/terms", "/support", "/setup/step", "/license-problem"]) expect(hasOwnChrome(p)).toBe(true);
        for (const p of ["/", "/dashboard", "/track", null]) expect(hasOwnChrome(p)).toBe(false);
    });
});

describe("where the name appears", () => {
    it("Excel titles take the name from the brand, not a literal", () => {
        for (const f of ["lib/export-stock.ts", "lib/export-transport-challans.ts", "lib/export-service-requests.ts"]) {
            const src = read(f);
            expect(src, f).not.toMatch(/["'`]Smart Care/);
            expect(src, f).toContain("exportBrandName()");
        }
    });
    it("login: the title, toasts and footers follow the brand; SaaS keeps its own support text", () => {
        const src = read("components/login-form.tsx");
        expect(src).not.toMatch(/Welcome back to SmartCare/);
        expect(src).toContain("Welcome back to ${brand.name} Service Tracker.");
        expect(src).toContain("brand.singleFirm ? <FirmSupportFooter");
        expect(src).toContain("+91-9026154436"); // SaaS footer still there
        const firm = src.slice(src.indexOf("function FirmSupportFooter"));
        expect(firm).not.toMatch(/subscription|9026154436|smartcare471/i);
        expect(firm).toContain("<PoweredBy");
    });
    it("layout mounts the single-firm header, footer and title, which render nothing in SaaS", () => {
        const src = read("app/layout.tsx");
        expect(src).toContain("<BrandHeader />");
        expect(src).toContain("<BrandFooter />");
        expect(src).toContain("<BrandTitle />");
        expect(read("components/branding/brand-provider.tsx")).toMatch(/if \(!brand\.singleFirm \|\| !user \|\| hasOwnChrome\(pathname\)\) return null/);
    });
    it("owner branding save refreshes the open screens", () => {
        expect(read("components/owner/branding-panel.tsx")).toContain("refreshBrand()");
    });
});

describe("legal pages", () => {
    it("each page switches to the firm text in single-firm and keeps its SaaS text otherwise", () => {
        const map: Record<string, string> = {
            "app/privacy/page.tsx": "SingleFirmPrivacy", "app/privacy-policy/page.tsx": "SingleFirmPrivacy",
            "app/terms/page.tsx": "SingleFirmTerms", "app/terms-of-service/page.tsx": "SingleFirmTerms", "app/support/page.tsx": "SingleFirmSupport",
        };
        for (const [f, c] of Object.entries(map)) {
            const src = read(f);
            expect(src, f).toContain(`if (isSingleFirm()) return <${c} />`);
            expect(src, f).toContain("SmartCare");
        }
    });
    it("the single-firm texts name the firm as operator and carry no SaaS contact details", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        vi.doMock("next/link", () => ({ default: (p: { href: string; children?: unknown; className?: string }) => createElement("a", { href: p.href, className: p.className }, p.children as never) }));
        const mod = await import("@/components/branding/single-firm-legal");
        for (const C of [mod.SingleFirmPrivacy, mod.SingleFirmTerms, mod.SingleFirmSupport]) {
            const html = renderToStaticMarkup(createElement(C));
            expect(html).not.toMatch(/smarttcare|9598412412|9026154436|Gorakhpur|Golghar|App Store/i);
            expect(html).toMatch(/Ask your administrator for contact details|Contact/);
        }
        vi.doUnmock("next/link");
    });
    it("legal page header uses the brand link and ends with the Powered-by mark", () => {
        const src = read("components/legal-page.tsx");
        expect(src).toContain("<BrandLink />");
        expect(src).toContain("<PoweredBy");
    });
});

describe("data export", () => {
    const ready = { id: "e1", status: "ready", bytes: 2_500_000, downloadUrl: "/dl/e1", expiresAt: "2026-12-18T00:00:00Z", createdAt: "2026-12-11T00:00:00Z", counts: { requests: 10, products: 5 } };
    it("owner and firm admin only", () => {
        expect(canExportData("owner")).toBe(true);
        expect(canExportData("firmAdmin")).toBe(true);
        for (const r of ["employee", "customer", "engineer", "masterAdmin", undefined]) expect(canExportData(r)).toBe(false);
    });
    it("reads an array, a wrapped list or one export, newest first, and drops junk", () => {
        const older = { ...ready, id: "e0", createdAt: "2026-12-01T00:00:00Z" };
        expect(normalizeExports([older, ready]).map((e) => e.id)).toEqual(["e1", "e0"]);
        expect(normalizeExports({ items: [ready] })[0].downloadUrl).toBe("/dl/e1");
        expect(normalizeExports({ exports: [ready] })[0].downloadUrl).toBe("/dl/e1");
        expect(normalizeExports(ready)).toHaveLength(1);
        expect(normalizeExports([{ id: "x", status: "weird" }, null, 5])).toEqual([]);
        expect(normalizeExports(null)).toEqual([]);
    });
    it("knows which export is still running", () => {
        expect(activeExport(normalizeExports([ready, { id: "r", status: "running" }]))?.id).toBe("r");
        expect(activeExport(normalizeExports([ready]))).toBeNull();
    });
    it("formats size, records and expiry", () => {
        expect(formatBytes(500)).toBe("500 B");
        expect(formatBytes(2_500_000)).toBe("2.4 MB");
        expect(totalRecords({ a: 3, b: 4 })).toBe(7);
        const now = new Date("2026-12-12T00:00:00Z");
        expect(expiryLabel("2026-12-18T00:00:00Z", now)).toBe("Link expires in 6 days");
        expect(expiryLabel("2026-12-12T10:00:00Z", now)).toBe("Link expires within a day");
        expect(expiryLabel("2026-12-01T00:00:00Z", now)).toBe("Link expired");
        expect(isExpired(normalizeExports(ready)[0], now)).toBe(false);
    });
    it("calls the list and start routes; 404 is 'not available yet', 409 means one is running", async () => {
        const calls: string[] = [];
        const mk = (status: number, body: unknown) => asFetch(async (url: unknown, init?: unknown) => { calls.push(`${(init as RequestInit)?.method} ${url}`); return json(status, body); });
        expect(await listExports(mk(200, [ready]))).toMatchObject({ ok: true });
        expect(await startExport(mk(202, { id: "n", status: "queued" }))).toEqual({ ok: true, data: { id: "n", status: "queued" } });
        expect(calls).toEqual(["GET /api/firm-admin/exports", "POST /api/firm-admin/exports"]);
        expect(await listExports(mk(404, { error: "x" }))).toMatchObject({ ok: false, unavailable: true });
        expect(await startExport(mk(409, { error: "An export is already running." }))).toMatchObject({ ok: false, conflict: true, unavailable: false });
        expect(await listExports(mk(500, { error: "Boom" }))).toMatchObject({ ok: false, unavailable: false, message: "Boom" });
        expect(await listExports(asFetch(async () => { throw new TypeError("offline"); }))).toMatchObject({ ok: false, unavailable: false });
    });
    it("is never gated by plan state, and is mounted for firm admin and owner", () => {
        const panel = read("components/data-export/data-export-panel.tsx");
        expect(panel).not.toMatch(/useWriteGate|useIsReadOnly|Gated/);
        expect(panel).toContain("canExportData(user?.role)");
        expect(read("components/dashboards/firm-admin-dashboard.tsx")).toContain("<ExportDialogButton />");
        expect(read("components/owner/owner-administration.tsx")).toContain("<DataExportPanel />");
    });
    it("every export call lives in one module", () => {
        for (const f of ["components/data-export/data-export-panel.tsx", "components/data-export/export-dialog-button.tsx"]) expect(read(f)).not.toMatch(/fetch\(/);
    });
});

describe("R2 review web items", () => {
    it("WhatsApp media never navigates: inline tags for image/audio/video, download for the rest, no iframe or object", async () => {
        const { attachmentView } = await import("@/components/whatsapp-inbox-view");
        expect(attachmentView("image", "/m/1")).toBe("image");
        expect(attachmentView("audio", "/m/1")).toBe("audio");
        expect(attachmentView("video", "/m/1")).toBe("video");
        expect(attachmentView("sticker", "/m/1")).toBe("image");
        for (const k of ["document", "other"]) expect(attachmentView(k, "/m/1")).toBe("download");
        expect(attachmentView("image", null)).toBeNull();
        const src = read("components/whatsapp-inbox-view.tsx");
        expect(src).not.toMatch(/<iframe|<object|<embed/);
        // Only files we sent (stored on the storage domain) open in a tab; what a customer sent is only ever downloaded.
        expect(src.match(/target="_blank"/g)).toHaveLength(1);
        expect(src).toMatch(/out && att\.link\s*\? <a href=\{href\} target="_blank" rel="noopener noreferrer"/);
        expect(src).toMatch(/download=\{att\.filename \|\| true\} rel="noopener noreferrer"/);
    });
    it("sign-in code messages follow the channel and show the server's own text", async () => {
        const { otpSentDescription, serverErrorText } = await import("@/components/auth/otp-message");
        expect(otpSentDescription({}, "login")).toBe("Check WhatsApp for your login code.");
        expect(otpSentDescription({ channel: "email", maskedEmail: "a***@x.com" }, "verification")).toBe("Check your email (a***@x.com) for your verification code.");
        expect(serverErrorText({ error: "Ask your administrator to connect WhatsApp or email." }, "Failed")).toBe("Ask your administrator to connect WhatsApp or email.");
        expect(serverErrorText({}, "Failed")).toBe("Failed");
        const src = read("components/login-form.tsx");
        expect(src.match(/serverErrorText\(/g)!.length).toBeGreaterThanOrEqual(3);
    });
    it("contract types carry the new instance fields and the template map shape", () => {
        const api = read("components/license/api.ts");
        for (const f of ["customerSignup", "contact", "licenseProblem", "provider", "instanceCert", "apiVersion"]) expect(api).toContain(f);
        expect(read("components/owner/types.ts")).toContain("templateMap?: Record<string, { name: string; language: string }>");
    });
    it("/register follows the instance's customerSignup", () => {
        expect(read("app/register/page.tsx")).toContain("info.customerSignup === false");
    });
});

describe("R2 fix-round web follow-ups", () => {
    it("recovery token form sends the master admin's password, shows the two errors inline, and clears the field", async () => {
        const src = read("components/master-admin/licenses/recovery.tsx");
        expect(src).toMatch(/verifiedHow: how\.trim\(\), password,/);
        expect(src).toContain('type="password"');
        expect(src).toMatch(/finally \{ setBusy\(false\); setPassword\(""\); \}/);
        expect(src).toContain("!password");
        expect(read("components/master-admin/licenses/api.ts")).toContain("{ verifiedHow: string; password: string; domain?: string }");
        const { issueErrorText } = await import("@/components/master-admin/licenses/logic");
        const { MasterAdminApiError } = await import("@/components/master-admin/errors");
        expect(issueErrorText(new MasterAdminApiError(403, "PASSWORD_INCORRECT", "x"))).toBe("Wrong password.");
        expect(issueErrorText(new MasterAdminApiError(429, "RATE_LIMITED", "Too many recovery tokens today."))).toBe("Too many recovery tokens today.");
    });
    it("setting reductions read in plain words", async () => {
        const { reductionText, findReductions } = await import("@/components/master-admin/licenses/logic");
        const t = (key: string, from: unknown, to: unknown) => reductionText({ kind: "setting", key, from, to } as never);
        expect(t("updatesUntil", "2027-12-10", "2027-06-01")).toBe("Free updates will end earlier, on 01 Jun 2027 instead of 10 Dec 2027");
        expect(t("whiteLabel", true, false)).toMatch(/White-label will be switched off/);
        expect(t("domain", "a.example", null)).toBe("The web address a.example will be removed, so this copy will stop working there");
        expect(t("revocationCheck", false, true)).toMatch(/checked for revocation/);
        expect(t("warnDays", 7, 3)).toMatch(/3 days instead of 7/);
        const before = { modules: [], limits: {}, updatesUntil: "2027-12-10", whiteLabel: true, domains: ["a.example", "b.example"] } as never;
        const draft = { modules: {}, limits: {}, updatesUntil: "2027-01-01", whiteLabel: false, domains: ["a.example"], note: "" } as never;
        expect(findReductions(before, draft).map((r) => (r.kind === "setting" ? r.key : r.kind)).sort()).toEqual(["domain", "updatesUntil", "whiteLabel"]);
        expect(read("components/master-admin/licenses/addon.tsx")).toContain("key={`${r.kind}-${r.key}-${i}`}");
    });
    it("host warning shows the start date and the lock date (start + warnDays, default 7)", async () => {
        const { hostWarning, recoveryText } = await import("@/components/owner/license-notices");
        const now = new Date("2026-12-12T00:00:00Z");
        const w = hostWarning("2026-12-10T08:00:00Z", undefined, now)!;
        expect(w.startedText).toBe("10 Dec 2026");
        expect(w.lockText).toBe("17 Dec 2026");
        expect(w.locked).toBe(false);
        expect(hostWarning("2026-12-10T08:00:00Z", 2, new Date("2026-12-13T00:00:00Z"))).toMatchObject({ lockText: "12 Dec 2026", locked: true });
        expect(hostWarning(null, 7, now)).toBeNull();
        expect(hostWarning("garbage", 7, now)).toBeNull();
        expect(recoveryText("2026-12-10T08:30:00Z")).toMatch(/^10 Dec 2026 at \d\d:\d\d$/);
        expect(recoveryText(null)).toBeNull();
    });
    it("the banners are mounted on the owner dashboard and the license page, and the recovery one can be dismissed", () => {
        expect(read("components/dashboards/owner-dashboard.tsx")).toContain("<OwnerLicenseNotices />");
        expect(read("components/license/license-view.tsx")).toContain("<LicenseNotices view={v} inline role=");
        const src = read("components/owner/license-notices.tsx");
        expect(src).toContain('aria-label="Dismiss this notice"');
        expect(src).toContain("contact your provider");
        for (const f of ["hostProblemSince", "recoveryNotice", "warnDays"]) expect(read("components/license/api.ts")).toContain(f);
    });
});

describe("R2 review follow-ups (round 2)", () => {
    it("labels recovery.notify", async () => {
        const { auditActionLabel } = await import("@/components/master-admin/logic");
        expect(auditActionLabel("recovery.notify")).toBe("Owner notified of recovery");
    });
    it("superseded key and wrong clock are notices with no lock date; the clock banner reaches the firm admin too", async () => {
        const { noticeFlags, SUPERSEDED_TEXT, CLOCK_TEXT } = await import("@/components/owner/license-notices");
        expect(noticeFlags({ problem: { code: "SUPERSEDED", lockoutOn: null }, clock: null })).toEqual({ superseded: true, clock: false });
        expect(noticeFlags({ problem: { code: "REVOKED" }, clock: { suspect: true, reason: "BEHIND_LAST_SEEN" } })).toEqual({ superseded: false, clock: true });
        expect(noticeFlags(null)).toEqual({ superseded: false, clock: false });
        expect(SUPERSEDED_TEXT).toBe("A newer license key exists for this install. Paste it on the License page.");
        expect(CLOCK_TEXT).toMatch(/clock looks wrong.*check the server time/);
        const lv = read("components/license/license-view.tsx");
        expect(lv).toContain('v.problem?.code === "SUPERSEDED"');
        expect(read("components/dashboards/firm-admin-dashboard.tsx")).toContain('isSingleFirm() && user?.role !== "owner" && <OwnerLicenseNotices />');
        const { hostWarning } = await import("@/components/owner/license-notices");
        expect(hostWarning("2026-12-10T08:00:00Z", null, new Date("2026-12-11T00:00:00Z"))?.lockText).toBe("17 Dec 2026");
    });
    it("issue and re-issue ask for the password, send it, clear it, and re-issue warns about reductions", () => {
        const api = read("components/master-admin/licenses/api.ts");
        expect(api).toContain("issue: (body: IssueBody, password: string) => post<IssueResult>(base, { ...body, password })");
        expect(api).toContain("reissue: (lid: string, body: ReissueBody, password: string)");
        expect(api).toMatch(/preview: async \(body: IssueBody\)/); // preview is not password-gated
        for (const f of ["new-license.tsx", "addon.tsx"]) {
            const src = read(`components/master-admin/licenses/${f}`);
            expect(src, f).toContain("<PasswordField");
            expect(src, f).toContain('setPassword("")');
            expect(src, f).toContain("!password");
        }
        const addon = read("components/master-admin/licenses/addon.tsx");
        expect(addon).toContain("The firm keeps its current key. Going back to it is only detected if this license has revocation checking on, and even then it only shows a warning. Reductions rely on your contract.");
    });
});

describe("provider contact before sign-in", () => {
    it("links only well-formed email and phone, and notes an unverified contact", async () => {
        const m = await import("@/components/license/messages");
        expect(m.isPlainEmail("help@acme.example")).toBe(true);
        expect(m.isPlainEmail('x"onmouseover=@a.com')).toBe(false);
        expect(m.isPlainEmail("javascript:alert(1)")).toBe(false);
        expect(m.isPlainPhone("+91 90000 00000")).toBe(true);
        expect(m.isPlainPhone("javascript:alert(1)")).toBe(false);
        expect(m.readProvider({ provider: { name: "S", email: "a@b.co" }, providerVerified: false }).verified).toBe(false);
        expect(m.readProvider({ provider: { name: "S" } }).verified).toBeUndefined();
        expect(m.UNVERIFIED_CONTACT_NOTE).toBe("Contact details from the stored license (not verified)");
        const ui = read("components/license/ui.tsx");
        expect(ui).toContain("isPlainEmail(provider.email)");
        expect(ui).toContain("provider.verified === false");
        expect(read("components/license/license-problem-view.tsx")).toContain("readProvider(inst.data)");
    });
});
