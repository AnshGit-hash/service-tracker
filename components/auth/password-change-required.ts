// components/auth/password-change-required.ts
// Detects "this account must set a new password first": the login response flag, and the 403 every API returns until the
// password is changed (`{ code: "PASSWORD_CHANGE_REQUIRED" }`, docs/API.md L4). /api/auth/* and /api/profile/update stay open.

export const PASSWORD_CHANGE_REQUIRED = "PASSWORD_CHANGE_REQUIRED";

/** True when a login response (or a user object in it) says the password must change. */
export function loginRequiresPasswordChange(data: unknown): boolean {
    if (!data || typeof data !== "object") return false;
    const d = data as { mustChangePassword?: unknown; user?: { mustChangePassword?: unknown } | null };
    return d.mustChangePassword === true || d.user?.mustChangePassword === true;
}

/**
 * Whether the app must show only the change-password screen: a user is signed in and either their session says so (login flag,
 * stored on the user) or an API has answered PASSWORD_CHANGE_REQUIRED.
 */
export function mustChangeNow(user: { mustChangePassword?: boolean } | null | undefined, apiDemandsChange: boolean): boolean {
    return !!user && (user.mustChangePassword === true || apiDemandsChange);
}

/** True when a response body carries the PASSWORD_CHANGE_REQUIRED code. */
export function isPasswordChangeRequiredBody(body: unknown): boolean {
    return !!body && typeof body === "object" && (body as { code?: unknown }).code === PASSWORD_CHANGE_REQUIRED;
}

/** True when `res` is the 403 PASSWORD_CHANGE_REQUIRED answer. Reads a clone, so the caller can still read the body. */
export async function isPasswordChangeRequiredResponse(res: Response): Promise<boolean> {
    if (res.status !== 403) return false;
    try {
        return isPasswordChangeRequiredBody(await res.clone().json());
    } catch {
        return false;
    }
}

type FetchFn = typeof fetch;

/**
 * Wraps `window.fetch` so any API answer of PASSWORD_CHANGE_REQUIRED calls `onRequired`. Returns a function that undoes it.
 * Calls to /api/auth/* and /api/profile/update are never reported (the change form itself uses them).
 */
export function installPasswordChangeInterceptor(target: { fetch: FetchFn }, onRequired: () => void): () => void {
    const original = target.fetch;
    const wrapped: FetchFn = async (input, init) => {
        const res = await original.call(target, input, init);
        try {
            const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : (input as Request).url;
            const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
            const open = path.startsWith("/api/auth/") || path === "/api/profile/update";
            if (!open && (await isPasswordChangeRequiredResponse(res))) onRequired();
        } catch {
            /* never let detection break a request */
        }
        return res;
    };
    target.fetch = wrapped;
    return () => {
        if (target.fetch === wrapped) target.fetch = original;
    };
}
