// GET /tutorial: the public product tutorial, a self-playing walkthrough of the features (lib/tutorial.ts).
// Public, SaaS edition only: a single-firm install has no marketing pages (docs/ARCHITECTURE.md P2.9.2).

import { isSingleFirm } from "@/lib/edition";
import { readTutorialPage } from "@/lib/tutorial";
import { sendTutorialFile, tutorialNotFound, tutorialNotHere } from "./respond";

// Read from disk on each request: the files are not part of the build and can be replaced without a deploy.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
    // Like any other address a single-firm install does not have: no SmartCare name, no "try again later".
    if (isSingleFirm()) return tutorialNotFound();
    const page = await readTutorialPage();
    if (!page) return tutorialNotHere();
    // The page is small and names the build its files belong to, so it is always checked with the server.
    return sendTutorialFile(request, page, "no-cache");
}
