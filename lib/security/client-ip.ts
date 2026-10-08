/**
 * Best-effort client address for rate limiting.
 *
 * Set CLIENT_IP_HEADER to the header your reverse proxy / CDN overwrites with the real address
 * (for example `x-real-ip` for nginx or `cf-connecting-ip` for Cloudflare). Otherwise the LAST entry of
 * `x-forwarded-for` is used: a proxy appends the address it saw, so the first entries are client-controlled
 * and can be spoofed to dodge a per-IP limit.
 */
let warnedAboutProxy = false;

export function getClientIp(request: Request): string {
    if (!warnedAboutProxy && process.env.NODE_ENV === "production" && !process.env.CLIENT_IP_HEADER) {
        warnedAboutProxy = true;
        console.warn(
            "[security] CLIENT_IP_HEADER is not set. Per-IP rate limits trust x-real-ip / the last x-forwarded-for entry, which are only safe " +
            "if your reverse proxy overwrites them. Set CLIENT_IP_HEADER to the header your proxy controls (e.g. x-real-ip, cf-connecting-ip). " +
            "Per-account and per-phone limits do not depend on it."
        );
    }
    const configured = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
    const named = configured ? request.headers.get(configured) : null;
    if (named) return named.split(",")[0].trim().slice(0, 64);

    const realIp = request.headers.get("x-real-ip");
    if (realIp) return realIp.trim().slice(0, 64);

    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
        const parts = forwarded.split(",").map((p) => p.trim()).filter(Boolean);
        if (parts.length > 0) return parts[parts.length - 1].slice(0, 64);
    }
    return "unknown";
}
