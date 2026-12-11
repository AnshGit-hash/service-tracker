import type { OnSitePhotoKind } from "@/lib/models/onSiteRequest.model";

/** Folder in storage that on-site photos (and later invoices / payment screenshots) go to. */
export const ONSITE_UPLOAD_TYPE = "onsite";

export const ONSITE_PHOTO_KINDS: OnSitePhotoKind[] = ["serial", "product", "issue", "other"];

/** These three are needed before work can start; "other" is optional extra. */
export const REQUIRED_VISIT_PHOTO_KINDS: OnSitePhotoKind[] = ["serial", "product", "issue"];

export const VISIT_PHOTO_LABELS: Record<OnSitePhotoKind, string> = {
    serial: "Serial number",
    product: "Product",
    issue: "Issue / fault",
    other: "Other",
};

export const MAX_PHOTOS_PER_VISIT = 20;

export const ONSITE_UPLOAD_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const ONSITE_UPLOAD_MAX_BYTES = 12 * 1024 * 1024;

/** One storage base (`https://host/bucket`) or several: the configured one plus any legacy bases that must keep validating. */
export type StorageBases = string | readonly string[];

function isOnsiteUploadUrl(url: string, bases: StorageBases): boolean {
    return (typeof bases === "string" ? [bases] : bases).some((base) => url.startsWith(`${base}/${ONSITE_UPLOAD_TYPE}/`));
}

export type IncomingPhoto = { kind?: unknown; url?: unknown };

/**
 * Checks the photos an engineer sends when checking in. Only files that were
 * uploaded through our own storage (the `onsite/` folder) are accepted, so a
 * request can't point at some other site. Returns the cleaned list, or throws
 * an Error whose message is safe to show the engineer.
 */
export function validateVisitPhotos(photos: unknown, publicUrlBase: StorageBases): { kind: OnSitePhotoKind; url: string }[] {
    if (!Array.isArray(photos) || photos.length === 0) {
        throw new Error("Upload the serial number, product and issue photos before starting work.");
    }
    if (photos.length > MAX_PHOTOS_PER_VISIT) {
        throw new Error(`At most ${MAX_PHOTOS_PER_VISIT} photos can be added.`);
    }

    const clean: { kind: OnSitePhotoKind; url: string }[] = [];
    for (const raw of photos as IncomingPhoto[]) {
        const kind = String(raw?.kind ?? "") as OnSitePhotoKind;
        const url = String(raw?.url ?? "");
        if (!ONSITE_PHOTO_KINDS.includes(kind)) {
            throw new Error("Each photo needs a valid type (serial, product, issue or other).");
        }
        if (!isOnsiteUploadUrl(url, publicUrlBase) || url.length > 500 || /\s/.test(url)) {
            throw new Error("A photo was not uploaded through the app. Please upload it again.");
        }
        clean.push({ kind, url });
    }

    const missing = REQUIRED_VISIT_PHOTO_KINDS.filter((k) => !clean.some((p) => p.kind === k));
    if (missing.length > 0) {
        throw new Error(`Add a photo of: ${missing.map((k) => VISIT_PHOTO_LABELS[k].toLowerCase()).join(", ")}.`);
    }
    return clean;
}

/** A single file URL that must come from our own `onsite/` storage folder (photos, invoices, payment screenshots). */
export function assertOnsiteUploadUrl(url: unknown, publicUrlBase: StorageBases, what = "file"): string {
    const value = String(url ?? "");
    if (!isOnsiteUploadUrl(value, publicUrlBase) || value.length > 500 || /\s/.test(value)) {
        throw new Error(`The ${what} was not uploaded through the app. Please upload it again.`);
    }
    return value;
}
