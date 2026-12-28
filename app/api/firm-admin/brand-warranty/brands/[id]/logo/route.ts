import { brandRoute } from "@/lib/brand-warranty/http";
import { HttpError } from "@/lib/security/validation";
import { assertOwnBrand, setBrandLogo } from "@/lib/services/brandWarranty.service";
import { deleteFile, uploadFile } from "@/lib/services/upload.service";

const MAX_BYTES = 2 * 1024 * 1024;

/** The picture type from the file's first bytes, not from what the browser says. SVG is refused: it can carry scripts. */
function pictureType(bytes: Uint8Array): { mime: string; extension: string } | null {
    const at = (offset: number, ...expected: number[]) => expected.every((value, i) => bytes[offset + i] === value);
    if (at(0, 0x89, 0x50, 0x4e, 0x47)) return { mime: "image/png", extension: "png" };
    if (at(0, 0xff, 0xd8, 0xff)) return { mime: "image/jpeg", extension: "jpg" };
    if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { mime: "image/webp", extension: "webp" };
    return null;
}

/** Multipart form with one `file`: the logo shown on the public warranty page. */
export const POST = brandRoute(async ({ actor, id, request }) => {
    await assertOwnBrand(actor, id);
    const file = (await request.formData().catch(() => null))?.get("file");
    if (!(file instanceof File)) throw new HttpError("Choose a picture.");
    if (file.size > MAX_BYTES) throw new HttpError("The logo can be at most 2 MB.");
    const buffer = await file.arrayBuffer();
    const type = pictureType(new Uint8Array(buffer));
    if (!type) throw new HttpError("The logo must be a PNG, JPG or WebP picture.");
    const url = await uploadFile(new File([buffer], `logo.${type.extension}`, { type: type.mime }), "brand-logos", String(actor.firmId));
    const { brand, previous } = await setBrandLogo(actor, id, url);
    if (previous) await deleteFile(previous);
    return { brand };
}, { admin: true });

export const DELETE = brandRoute(async ({ actor, id }) => {
    const { brand, previous } = await setBrandLogo(actor, id, null);
    if (previous) await deleteFile(previous);
    return { brand };
}, { admin: true });
