// app/tutorial/respond.ts
// Shared answers for the two tutorial routes (the page, and its files).

import type { TutorialFile } from "@/lib/tutorial";

/**
 * Whether the browser (or a cache in front of us) already has this version. A cache that compresses the answer marks the tag
 * as weak (W/"...") or adds "-gzip" to it, and several tags may be listed, so an exact comparison would never match there.
 */
function alreadyHas(header: string | null, etag: string): boolean {
    if (!header) return false;
    const bare = etag.slice(1, -1);
    return header.split(",").some((entry) => {
        const tag = entry.trim().replace(/^W\//, "");
        return tag === "*" || tag === etag || tag === `"${bare}-gzip"`;
    });
}

/** Sends a tutorial file, or 304 when the browser already has this exact version (the file is then not read at all). */
export async function sendTutorialFile(request: Request, file: TutorialFile, cacheControl: string): Promise<Response> {
    const headers = { ETag: file.etag, "Cache-Control": cacheControl, "X-Content-Type-Options": "nosniff" };
    if (alreadyHas(request.headers.get("if-none-match"), file.etag)) return new Response(null, { status: 304, headers });
    const body = await file.read();
    // Replaced on disk since it was found: a new tutorial is being copied in. The player asks again by itself.
    if (!body) return tutorialNotFound();
    return new Response(new Uint8Array(body), { status: 200, headers: { ...headers, "Content-Type": file.contentType } });
}

/** A plain 404: for a name that is not a file of the tutorial build on this server, and for everything on an edition that has no tutorial. */
export function tutorialNotFound(): Response {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

/** Shown on the SaaS site when no whole tutorial build is on this server (never uploaded, or an upload is running). */
export function tutorialNotHere(): Response {
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Tutorial | SmartCare</title></head>`
        + `<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#111827;color:#e5e7eb;font-family:system-ui,sans-serif;text-align:center;padding:24px">`
        + `<div><h1 style="font-size:22px;margin:0 0 8px">The tutorial is not available right now</h1><p style="margin:0 0 20px;color:#9ca3af">Please try again later.</p><a href="/" style="color:#f87171">Back to SmartCare</a></div></body></html>`;
    return new Response(html, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
