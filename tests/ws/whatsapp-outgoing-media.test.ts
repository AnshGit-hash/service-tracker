// Files we send over WhatsApp (RMA slips, challans, FSRs, invoices) are uploaded to WhatsApp at send time and named by media
// id, so delivery no longer depends on WhatsApp fetching the link from our storage (error #131053). Whatever goes wrong with
// the upload, the message still goes out with the link, as it did before. Nothing here reaches WhatsApp or real storage.
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ getObject: vi.fn() }));

// tests/ws/setup.ts replaces whatsapp-utils for the other suites; this one is about the real thing.
vi.mock("@/lib/whatsapp-utils", async () => await vi.importActual<typeof import("@/lib/whatsapp-utils")>("@/lib/whatsapp-utils"));
vi.mock("@/lib/storage/client", () => ({ getMinioClient: () => ({ getObject: hoisted.getObject }) }));

import { getStorageConfig } from "@/lib/storage/config";
import { withUploadedMedia } from "@/lib/whatsapp-outgoing-media";
import { sendWhatsAppMessageDetailed } from "@/lib/whatsapp-utils";
import { getDb, resetAll } from "./helpers";

const PDF = Buffer.from("%PDF-1.4 test slip");
const OBJECT = "slips/firm1/2026-ABC123-0123456789abcdef0123456789abcdef.pdf";
const LINK = `${getStorageConfig().publicBase}/${OBJECT}`;
const CONFIG = { accessToken: "env-token", phoneNumberId: "111222333" };
const SAVED_ENV = ["SMARTCARE_EDITION", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BUSINESS_ACCOUNT_ID"] as const;
const savedEnv: Record<string, string | undefined> = {};

let fetchMock: ReturnType<typeof vi.fn>;
let mediaResponse: () => Response;

const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(part));
const sentBody = () => JSON.parse(calls("/messages")[0][1].body);
const slipTemplate = (link: string) => ({
    recipient_mobile_number: "9876543210",
    messages: [{
        kind: "template",
        template: {
            name: "rma_generation",
            language: "en",
            components: [
                { type: "header", parameters: [{ type: "document", document: { link, filename: "RMA_2026-ABC123.pdf" } }] },
                { type: "body", parameters: [{ type: "text", text: "Asha" }, { type: "text", text: "2026-ABC123" }] },
            ],
        },
    }],
});

beforeEach(async () => {
    for (const name of SAVED_ENV) savedEnv[name] = process.env[name];
    for (const name of SAVED_ENV) delete process.env[name];
    process.env.WHATSAPP_ACCESS_TOKEN = CONFIG.accessToken;
    process.env.WHATSAPP_PHONE_NUMBER_ID = CONFIG.phoneNumberId;
    hoisted.getObject.mockReset().mockImplementation(async () => Readable.from([PDF.subarray(0, 8), PDF.subarray(8)]));
    mediaResponse = () => new Response(JSON.stringify({ id: "MEDIA-77" }), { status: 200 });
    fetchMock = vi.fn(async (url: string) =>
        String(url).endsWith("/media") ? mediaResponse() : new Response(JSON.stringify({ messages: [{ id: "wamid.TEST" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await resetAll();
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const name of SAVED_ENV) {
        if (savedEnv[name] === undefined) delete process.env[name];
        else process.env[name] = savedEnv[name];
    }
});

describe("a template with a PDF from our storage", () => {
    it("uploads the PDF to WhatsApp first, then sends the message with the media id and no link", async () => {
        const result = await sendWhatsAppMessageDetailed(slipTemplate(LINK));

        expect(result).toEqual({ ok: true, wamid: "wamid.TEST", error: null });
        expect(hoisted.getObject).toHaveBeenCalledWith(getStorageConfig().bucket, OBJECT);

        expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
            "https://graph.facebook.com/v23.0/111222333/media",
            "https://graph.facebook.com/v23.0/111222333/messages",
        ]);
        const [, upload] = calls("/media")[0];
        expect(upload.method).toBe("POST");
        expect(upload.headers.Authorization).toBe("Bearer env-token");
        const form = upload.body as FormData;
        expect(form.get("messaging_product")).toBe("whatsapp");
        expect(form.get("type")).toBe("application/pdf");
        const file = form.get("file") as File;
        expect(file.name).toBe("RMA_2026-ABC123.pdf");
        expect(file.type).toBe("application/pdf");
        expect(Buffer.from(await file.arrayBuffer()).equals(PDF)).toBe(true);

        expect(sentBody().template.components[0]).toEqual({
            type: "header",
            parameters: [{ type: "document", document: { id: "MEDIA-77", filename: "RMA_2026-ABC123.pdf" } }],
        });
        expect(sentBody().template.components[1].parameters).toHaveLength(2); // the body is untouched
    });

    it("keeps the storage link on the saved message, so the inbox can still open the file", async () => {
        await sendWhatsAppMessageDetailed(slipTemplate(LINK));

        const saved = await (await getDb()).collection("whatsapp_messages").findOne({ wamid: "wamid.TEST" });
        expect(saved?.status).toBe("sent");
        expect(saved?.attachment).toMatchObject({ kind: "document", filename: "RMA_2026-ABC123.pdf", link: LINK, mediaId: "MEDIA-77" });
    });

    it("sends the link, as before, when WhatsApp does not accept the upload", async () => {
        mediaResponse = () => new Response(JSON.stringify({ error: { message: "nope", code: 131000 } }), { status: 500 });

        const result = await sendWhatsAppMessageDetailed(slipTemplate(LINK));

        expect(result.ok).toBe(true);
        expect(sentBody().template.components[0].parameters[0].document).toEqual({ link: LINK, filename: "RMA_2026-ABC123.pdf" });
    });

    it("sends the link when the upload answers without a media id, or cannot be reached at all", async () => {
        mediaResponse = () => new Response("{}", { status: 200 });
        await sendWhatsAppMessageDetailed(slipTemplate(LINK));
        expect(sentBody().template.components[0].parameters[0].document.link).toBe(LINK);

        fetchMock.mockClear();
        mediaResponse = () => { throw new Error("socket hang up"); };
        expect((await sendWhatsAppMessageDetailed(slipTemplate(LINK))).ok).toBe(true);
        expect(sentBody().template.components[0].parameters[0].document).toEqual({ link: LINK, filename: "RMA_2026-ABC123.pdf" });
    });

    it("sends the link when the file cannot be read from storage, without trying to upload", async () => {
        hoisted.getObject.mockRejectedValue(new Error("NoSuchKey"));

        const result = await sendWhatsAppMessageDetailed(slipTemplate(LINK));

        expect(result.ok).toBe(true);
        expect(calls("/media")).toHaveLength(0);
        expect(sentBody().template.components[0].parameters[0].document.link).toBe(LINK);
    });
});

describe("what is left alone", () => {
    it("a link that is not into our storage is neither read nor uploaded", async () => {
        const elsewhere = "https://files.example.test/smart-care/slips/x.pdf";

        await sendWhatsAppMessageDetailed(slipTemplate(elsewhere));

        expect(hoisted.getObject).not.toHaveBeenCalled();
        expect(calls("/media")).toHaveLength(0);
        expect(sentBody().template.components[0].parameters[0].document.link).toBe(elsewhere);
    });

    it("a message without a file makes one call, with the body as written", async () => {
        await sendWhatsAppMessageDetailed({ recipient_mobile_number: "9876543210", messages: [{ kind: "template", template: { name: "service_closure_otp", language: "en", components: [{ type: "body", parameters: [{ type: "text", text: "123456" }] }] } }] });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(sentBody().template.components).toEqual([{ type: "body", parameters: [{ type: "text", text: "123456" }] }]);
    });

    it("a file type WhatsApp does not take from us, and a file already named by media id, keep what they have", async () => {
        const zip = { messaging_product: "whatsapp", to: "919876543210", type: "document", document: { link: `${getStorageConfig().publicBase}/uploads/firm1/archive.zip` } };
        expect((await withUploadedMedia(zip, CONFIG)).sendBody).toEqual(zip);

        const already = { messaging_product: "whatsapp", to: "919876543210", type: "document", document: { id: "MEDIA-1", filename: "a.pdf" } };
        expect((await withUploadedMedia(already, CONFIG)).sendBody).toBe(already);

        expect(hoisted.getObject).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe("withUploadedMedia", () => {
    it("handles a free-form document message, and never changes the body it was given", async () => {
        const body = { messaging_product: "whatsapp", to: "919876543210", type: "document", document: { link: LINK, filename: "slip.pdf", caption: "Your slip" } };
        const before = structuredClone(body);

        const { sendBody, recordBody } = await withUploadedMedia(body, CONFIG);

        expect(body).toEqual(before);
        expect(sendBody.document).toEqual({ id: "MEDIA-77", filename: "slip.pdf", caption: "Your slip" });
        expect(recordBody.document).toEqual({ link: LINK, id: "MEDIA-77", filename: "slip.pdf", caption: "Your slip" });
    });

    it("ignores a query string on the link when finding the stored file", async () => {
        await withUploadedMedia({ type: "document", document: { link: `${LINK}?v=2` } }, CONFIG);

        expect(hoisted.getObject).toHaveBeenCalledWith(getStorageConfig().bucket, OBJECT);
        expect((calls("/media")[0][1].body as FormData).get("file")).toMatchObject({ name: OBJECT.split("/").pop() });
    });
});
