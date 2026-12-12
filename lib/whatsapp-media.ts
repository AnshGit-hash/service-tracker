import { NextResponse } from "next/server";

// WhatsApp attachments come from anyone who can message the business number, and they are served from the app's own origin.
// So the sender's content type is never trusted: only a short list of passive types may be shown inline; everything else is
// sent as a download. Applies to the SaaS master-admin route and the single-firm inbox alike.

const INLINE_TYPES = new Set([
    "image/jpeg", "image/png", "image/webp", "image/gif",
    "audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/amr", // the audio types WhatsApp delivers
    "video/mp4", "video/3gpp",
    "application/pdf",
]);

/** The bare media type ("text/html; charset=x" -> "text/html"), lower case, or "" when it is not a plain type. */
function bareType(raw: string | null | undefined): string {
    const type = (raw ?? "").split(";")[0].trim().toLowerCase();
    return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type : "";
}

export function isInlineSafe(type: string): boolean {
    return INLINE_TYPES.has(type);
}

/** Response headers for an attachment of the claimed type. */
export function mediaHeaders(claimed: string | null | undefined): Record<string, string> {
    const type = bareType(claimed);
    const inline = isInlineSafe(type);
    return {
        "Content-Type": inline ? type : "application/octet-stream",
        "Content-Disposition": inline ? "inline" : "attachment",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, max-age=3600",
    };
}

/** The attachment as a response. `meta` is Meta's media info, `file` the download. */
export function mediaResponse(file: Response, metaMime: string | null | undefined): NextResponse {
    return new NextResponse(file.body, { headers: mediaHeaders(metaMime || file.headers.get("content-type")) });
}
