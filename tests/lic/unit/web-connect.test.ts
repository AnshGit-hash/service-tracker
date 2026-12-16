// Web side of the mobile-connect landing page and the license version line (PLAN T-225).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { hasOwnChrome } from "@/components/branding/brand-provider";
import type { LoadState, OwnerResult } from "@/components/owner/api";
import { ConnectMobile, ConnectMobileView, connectLoadState, PUBLIC_URL_MISSING_MESSAGE, type ConnectQr } from "@/components/owner/connect-mobile";
import ConnectPage, { metadata } from "@/app/connect/page";

const read = (f: string) => readFileSync(resolve(__dirname, "../../..", f), "utf8");

describe("/connect landing page", () => {
    const html = renderToStaticMarkup(createElement(ConnectPage));
    it("shows the scan instruction and store link placeholders", () => {
        expect(html).toContain("Open the SmartCare app and scan this code");
        expect(html).toContain("Google Play");
        expect(html).toContain("App Store");
    });
    it("is static: no fetch, no auth, no tracking, no client code", () => {
        const src = read("app/connect/page.tsx");
        expect(src).not.toMatch(/fetch\(|use client|useEffect|document\.cookie|analytics|gtag/);
        expect(metadata.robots).toMatchObject({ index: false });
    });
});

describe("license view version line", () => {
    it("renders 'Version X · Feature line Y'", () => {
        const src = read("components/license/license-view.tsx");
        expect(src).toContain("Version ${v.version ?? v.appVersion} · Feature line ${v.featureLine");
    });
});

describe("connect-mobile panel states", () => {
    const view = (state: LoadState<ConnectQr>, qrImage?: string) => renderToStaticMarkup(createElement(ConnectMobileView, { state, qrImage }));
    const fail = (status: number, code?: string): OwnerResult<ConnectQr> => ({ ok: false, status, unavailable: false, message: "x", code });

    it("loading", () => {
        const html = view({ kind: "loading" });
        expect(html).toContain("panel-loading");
        expect(html).not.toContain("Company code");
    });
    it("SaaS: QR and address, no company code", () => {
        const html = view({ kind: "ready", data: { qrText: "https://smarttcare.com/connect?s=https%3A%2F%2Fsmarttcare.com", directoryCode: null } }, "data:image/png;base64,AAA");
        expect(html).toContain("data:image/png;base64,AAA");
        expect(html).toContain("https://smarttcare.com");
        expect(html).not.toContain("Company code");
        expect(html).toContain("alt=");
    });
    it("single-firm: shows the company code", () => {
        const html = view({ kind: "ready", data: { qrText: "https://s.acme.example/connect?s=x&c=ACME7Q", origin: "https://s.acme.example", directoryCode: "ACME7Q" } }, "data:image/png;base64,AAA");
        expect(html).toContain("Company code");
        expect(html).toContain("ACME7Q");
    });
    it("503 PUBLIC_URL_MISSING gives the owner-facing message", () => {
        const st = connectLoadState(fail(503, "PUBLIC_URL_MISSING"));
        expect(st).toEqual({ kind: "error", message: PUBLIC_URL_MISSING_MESSAGE });
        const html = view(st);
        expect(html).toContain("Set the public web address for this server");
        expect(html).toContain("set during install");
        expect(html).not.toContain("<img");
    });
    it("other failures keep their generic error", () => {
        expect(connectLoadState(fail(500)).kind).toBe("error");
    });
    it("/connect is own-chrome", () => {
        expect(hasOwnChrome("/connect")).toBe(true);
    });
});

describe("connect-mobile edition gate", () => {
    const saved = process.env.SMARTCARE_EDITION;
    afterEach(() => { if (saved === undefined) delete process.env.SMARTCARE_EDITION; else process.env.SMARTCARE_EDITION = saved; });
    it("SaaS renders no card", () => {
        delete process.env.SMARTCARE_EDITION;
        expect(renderToStaticMarkup(createElement(ConnectMobile))).toBe("");
    });
    it("single-firm renders the card", () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        expect(renderToStaticMarkup(createElement(ConnectMobile))).toContain("Connect the mobile app");
    });
});
