import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/security/session-cookie";

/**
 * Ends the browser session by expiring the httpOnly `token` cookie, which page scripts cannot remove themselves.
 * Needs no session: it only ever clears the caller's own cookie. (Bearer tokens used by the mobile app are
 * stateless and simply stop being sent; they remain valid until their one-day expiry.)
 */
export async function POST() {
    const response = NextResponse.json({ message: "Logged out." });
    clearSessionCookie(response);
    return response;
}
