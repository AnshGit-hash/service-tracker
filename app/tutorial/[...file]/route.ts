// GET /tutorial/tours.js and /tutorial/a/NNN.webp: the tutorial's data and screenshot sheets (lib/tutorial.ts).
// Public, SaaS edition only. Only those names are served; anything else is 404.

import { isSingleFirm } from "@/lib/edition";
import { readTutorialAsset } from "@/lib/tutorial";
import { sendTutorialFile, tutorialNotFound } from "../respond";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ file: string[] }> }) {
    if (isSingleFirm()) return tutorialNotFound();
    const name = (await context.params).file.join("/");
    const file = await readTutorialAsset(name);
    if (!file) return tutorialNotFound();
    // The page asks for these with ?v=<id of the tutorial build>. Under that address the content never changes, so it can be
    // kept for long, but only when this really is that build's file: while a new tutorial is being copied over an old one, a
    // file that has not been replaced yet must not be stored under the new build's address.
    const asked = new URL(request.url).searchParams.get("v");
    const settled = file.build !== undefined && asked === file.build;
    return sendTutorialFile(request, file, settled ? "public, max-age=2592000, immutable" : "no-cache");
}
