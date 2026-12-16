// components/auth/change-password-api.ts
// The one call the forced-change screen makes: PUT /api/profile/update { currentPassword, password } (docs/API.md L4).

export type ChangePasswordResult =
    | { ok: true }
    | { ok: false; message: string; field?: "currentPassword" | "newPassword" };

export async function submitPasswordChange(
    input: { currentPassword: string; newPassword: string },
    fetchFn: typeof fetch = fetch,
): Promise<ChangePasswordResult> {
    let res: Response;
    try {
        res = await fetchFn("/api/profile/update", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ currentPassword: input.currentPassword, password: input.newPassword }),
        });
    } catch {
        return { ok: false, message: "Could not reach the server. Check your connection and try again." };
    }
    if (res.ok) return { ok: true };
    let body: { error?: string; code?: string; fields?: Record<string, string> } = {};
    try {
        body = await res.json();
    } catch {
        /* keep the generic message */
    }
    if (body.code === "CURRENT_PASSWORD_INVALID") return { ok: false, field: "currentPassword", message: "That is not the temporary password. Check it and try again." };
    if (body.fields?.password) return { ok: false, field: "newPassword", message: body.fields.password };
    if (res.status === 400 && body.error) return { ok: false, field: "newPassword", message: body.error };
    if (res.status === 429) return { ok: false, message: "Too many attempts. Wait a few minutes and try again." };
    return { ok: false, message: body.error || "Could not change the password. Please try again." };
}
