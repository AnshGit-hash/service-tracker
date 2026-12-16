// How the master admin inbox shows attachments: customer media plays inline or downloads and is never opened as a page;
// files we sent (RMA slips, challans) open from the storage domain in a new tab.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Attachment, attachmentView } from "@/components/whatsapp-inbox-view";

const PROXY = "/api/master-admin/whatsapp/media/12345";
const STORED = "https://storage.smarttcare.com/smart-care/slips/f/RMA-1.pdf";

const inbound = (kind: string, filename: string | null = null) =>
    renderToStaticMarkup(createElement(Attachment, { att: { kind, filename, link: null, mediaId: "12345" }, href: PROXY, out: false }));
const outbound = (kind: string, filename: string | null = null) =>
    renderToStaticMarkup(createElement(Attachment, { att: { kind, filename, link: STORED, mediaId: null }, href: STORED, out: true }));

describe("what a customer sent", () => {
    it("is never opened in a tab, framed or embedded, whatever its kind", () => {
        for (const kind of ["image", "sticker", "audio", "video", "document", "anything"]) {
            const html = inbound(kind, "file.bin");
            expect(html, kind).not.toMatch(/target=|<iframe|<object|<embed/);
            if (kind !== "sticker") expect(html, kind).toMatch(new RegExp(`<a href="${PROXY}" download="file.bin"[^>]*>Download</a>`));
        }
    });

    it("shows photos and stickers as images with a fixed height, so the chat does not jump when they load", () => {
        expect(inbound("image")).toMatch(/<img src="[^"]+"[^>]*class="h-64 /);
        const sticker = inbound("sticker");
        expect(sticker).toMatch(/<img src="[^"]+"[^>]*class="h-32 /);
        expect(sticker).not.toContain("Download");
    });

    it("gives voice notes and videos a download link next to the player", () => {
        expect(inbound("audio")).toMatch(/<audio [^>]*src="\/api\/master-admin[^>]*><\/audio>.*<a [^>]*download[^>]*>Download<\/a>/);
        // The bubble shrinks to its contents, so a full-width player would collapse and hide its play button.
        expect(inbound("audio")).toMatch(/<audio [^>]*class="w-72 max-w-full"/);
        expect(inbound("video")).toMatch(/<video [^>]*src="\/api\/master-admin[^>]*><\/video>.*<a [^>]*download[^>]*>Download<\/a>/);
    });
});

describe("what we sent", () => {
    it("opens PDFs in a new tab instead of replacing the inbox", () => {
        const html = outbound("document", "RMA-1.pdf");
        expect(html).toContain("RMA-1.pdf");
        expect(html).toMatch(new RegExp(`<a href="${STORED}" target="_blank" rel="noopener noreferrer"[^>]*>Open</a>`));
        expect(html).not.toContain("download");
    });

    it("wraps a long file name, keeps the full name on hover and never lets it squeeze the link", () => {
        const name = `Invoice_${"x".repeat(150)}_FINAL.pdf`;
        const html = outbound("document", name);
        expect(html).toMatch(new RegExp(`<span title="${name}" class="line-clamp-3 min-w-0 break-words[^"]*">${name}</span>`));
        expect(html).toMatch(/<a [^>]*class="[^"]*shrink-0[^"]*">Open<\/a>/);
    });

    it("shows just the name when there is no file to link to", () => {
        const html = renderToStaticMarkup(createElement(Attachment, { att: { kind: "document", filename: "slip.pdf" }, href: null, out: true }));
        expect(html).toContain("slip.pdf");
        expect(html).not.toContain("<a ");
    });
});

describe("attachmentView", () => {
    it("maps each kind to its tag and everything unknown to a download", () => {
        expect(["image", "sticker", "audio", "video", "document", "other"].map((k) => attachmentView(k, "/m/1"))).toEqual(["image", "image", "audio", "video", "download", "download"]);
        expect(attachmentView("image", null)).toBeNull();
    });
});
