// GET /tutorial/tours.js and /tutorial/a/NNN.webp: the tutorial's data and screenshot sheets (lib/tutorial.ts).
// Public, SaaS edition only. Only those names are served, and only with the content the tutorial build lists; anything else is 404.

import { isSingleFirm } from "@/lib/edition";
import { readTutorialAsset } from "@/lib/tutorial";
import { sendTutorialFile, tutorialNotFound } from "../respond";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ file: string[] }> }) {
    if (isSingleFirm()) return tutorialNotFound();
    const name = (await context.params).file.join("/");
    const file = await readTutorialAsset(name);
    if (!file) return tutorialNotFound();
    // The page asks for these with ?v=<id of the tutorial build>. A page of an earlier build that is still open asks with that
    // build's id: it gets a 404 and shows "still loading", not this build's picture cut up with the old build's positions.
    const asked = new URL(request.url).searchParams.get("v");
    if (asked !== null && asked !== file.build) return tutorialNotFound();
    // A file is only ever served with the content its build lists, so under the build's address it never changes and can be
    // kept for long. Without ?v it is checked with the server each time.
    return sendTutorialFile(request, file, asked === null ? "no-cache" : "public, max-age=2592000, immutable");
}
