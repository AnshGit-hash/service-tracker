// proxy.ts (Next 16's renamed middleware, Node runtime)
// First-run redirect (docs/ARCHITECTURE.md P2.11.2): on a single-firm install whose setup is not finished, every page goes to
// /setup. APIs are not touched here: `withAuth` answers 503 SETUP_REQUIRED for them. SaaS is never affected.

import { NextResponse, type NextRequest } from "next/server";
import { isSetupComplete } from "@/lib/services/setup.service";

/** Pages that must open before setup is finished: the wizard itself, and the static `/connect` landing page a phone camera opens (US-020). */
const OPEN_BEFORE_SETUP = ["/setup", "/connect"];

const isOpenBeforeSetup = (pathname: string) => OPEN_BEFORE_SETUP.some((base) => pathname === base || pathname.startsWith(`${base}/`));

export async function proxy(request: NextRequest) {
    if (process.env.SMARTCARE_EDITION !== "single-firm") return NextResponse.next();
    if (isOpenBeforeSetup(request.nextUrl.pathname)) return NextResponse.next();
    try {
        if (await isSetupComplete()) return NextResponse.next();
    } catch (error) {
        // A database that cannot answer must not hide the sign-in pages of a finished install: let the request through.
        console.error(`[setup] first-run check failed: ${error instanceof Error ? error.message : "unknown error"}`);
        return NextResponse.next();
    }
    return NextResponse.redirect(new URL("/setup", request.url));
}

export const config = {
    // Pages only: not the API, Next's own files, or anything with a file extension (images, fonts, the logo).
    matcher: ["/((?!api|_next/static|_next/image|.*\\..*).*)"],
};
