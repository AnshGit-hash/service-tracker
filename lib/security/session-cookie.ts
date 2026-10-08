import type { NextResponse } from "next/server";

const COOKIE_NAME = "token";
const ONE_DAY_SECONDS = 86400;

/**
 * The session cookie. `secure` only in production so http://localhost still works in development;
 * `sameSite: "lax"` stops other sites from making the browser attach it to cross-site POSTs while
 * still letting a normal link into the app arrive signed in.
 */
function cookieOptions(maxAge: number) {
    return {
        name: COOKIE_NAME,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax" as const,
        path: "/",
        maxAge,
    };
}

export function setSessionCookie(response: NextResponse, token: string) {
    response.cookies.set({ ...cookieOptions(ONE_DAY_SECONDS), value: token });
}

export function clearSessionCookie(response: NextResponse) {
    response.cookies.set({ ...cookieOptions(0), value: "" });
}
