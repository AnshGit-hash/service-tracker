import { getMinioClient } from "@/lib/storage/client";
import { getStorageConfig, objectNameFromUrl } from "@/lib/storage/config";
import { GRAPH_API_VERSION, GRAPH_BASE_URL } from "@/lib/services/whatsappInbox.service";

// A message that carries a file (RMA slip, delivery challan, FSR, invoice) used to hand WhatsApp a link into our storage.
// WhatsApp then downloads the file on its own, some time after accepting the message, and when that download does not get
// through the message fails with #131053 ("Media upload error: Your server hosting media content did not respond back in
// time"), minutes later and with nothing for us to retry. So files in our own storage are uploaded to WhatsApp at send
// time and the message names the uploaded file by its media id. Anything that goes wrong here leaves the link in place:
// the message is then sent exactly as before.

const MEDIA_KINDS = new Set(["document", "image", "video"]);

/** The types WhatsApp accepts that this app stores. A file of any other type keeps its link. */
const MIME_BY_EXTENSION: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    mp4: "video/mp4",
};

/** Larger files keep their link (WhatsApp's own limit for a document is 100 MB; ours are a few hundred KB at most). */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 20_000;

type Body = Record<string, unknown>;

const isRecord = (value: unknown): value is Body => typeof value === "object" && value !== null && !Array.isArray(value);
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * Every media object of a Cloud API message body (the object that holds `link` / `id`): the `document` of a template
 * header parameter, or the media of a free-form message.
 */
function mediaSlots(body: Body): Body[] {
    const slots: Body[] = [];
    const kind = body.type;
    if (kind === "template" && isRecord(body.template)) {
        for (const component of asArray(body.template.components)) {
            for (const parameter of asArray(isRecord(component) ? component.parameters : null)) {
                if (!isRecord(parameter) || typeof parameter.type !== "string" || !MEDIA_KINDS.has(parameter.type)) continue;
                const media = parameter[parameter.type];
                if (isRecord(media)) slots.push(media);
            }
        }
    } else if (typeof kind === "string" && MEDIA_KINDS.has(kind)) {
        const media = body[kind];
        if (isRecord(media)) slots.push(media);
    }
    return slots;
}

async function readStoredObject(objectName: string): Promise<Buffer | null> {
    const stream = await getMinioClient().getObject(getStorageConfig().bucket, objectName);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
        size += chunk.length;
        if (size > MAX_UPLOAD_BYTES) {
            stream.destroy();
            return null;
        }
        chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
}

/** Uploads one stored file to WhatsApp and returns its media id, or null when it has to stay a link. Never throws. */
async function uploadStoredFile(link: string, filename: string | null, config: { accessToken: string; phoneNumberId: string }): Promise<string | null> {
    try {
        const objectName = objectNameFromUrl(link)?.split(/[?#]/)[0];
        if (!objectName) return null; // not a file of ours
        const mime = MIME_BY_EXTENSION[objectName.split(".").pop()?.toLowerCase() ?? ""];
        if (!mime) return null;

        const bytes = await readStoredObject(decodeURIComponent(objectName));
        if (!bytes?.length) return null;

        const form = new FormData();
        form.append("messaging_product", "whatsapp");
        form.append("type", mime);
        form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), filename || objectName.split("/").pop() || "file");

        const response = await fetch(`${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${config.phoneNumberId}/media`, {
            method: "POST",
            headers: { Authorization: `Bearer ${config.accessToken}` },
            body: form,
            signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data?.id) {
            console.warn(`WhatsApp media upload was not accepted (status ${response.status}); sending the link instead. ${JSON.stringify(data?.error ?? {})}`);
            return null;
        }
        return String(data.id);
    } catch (error) {
        console.warn("WhatsApp media upload failed; sending the link instead:", error);
        return null;
    }
}

/**
 * Uploads the files of a Cloud API message that live in our own storage and returns two copies of the body:
 *  - `sendBody` names each uploaded file by media id only (the API takes an id or a link, not both);
 *  - `recordBody` keeps the link and adds the id, so the inbox can still open the file from storage.
 * Files that are not ours, and files whose upload fails, keep their link in both.
 */
export async function withUploadedMedia<T extends Body>(apiBody: T, config: { accessToken: string; phoneNumberId: string }): Promise<{ sendBody: T; recordBody: T }> {
    const pending = mediaSlots(apiBody).some((media) => typeof media.link === "string" && !media.id);
    if (!pending) return { sendBody: apiBody, recordBody: apiBody };

    const sendBody = structuredClone(apiBody);
    const recordBody = structuredClone(apiBody);
    const recordSlots = mediaSlots(recordBody);

    await Promise.all(mediaSlots(sendBody).map(async (media, index) => {
        if (typeof media.link !== "string" || media.id) return;
        const id = await uploadStoredFile(media.link, typeof media.filename === "string" ? media.filename : null, config);
        if (!id) return;
        delete media.link;
        media.id = id;
        recordSlots[index].id = id;
    }));

    return { sendBody, recordBody };
}
