"use client";

// components/branding/brand-provider.tsx
// `useBrand()` for screens, `BrandMark` (logo + name), `PoweredBy`, and the single-firm page chrome:
// a slim header with the firm's name and logo, a footer with "Powered by SmartCare" (unless white-label) and the browser title.
// In SaaS none of the chrome renders and `useBrand()` returns the product's own name, so SaaS is visually unchanged.

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { getBrand, getServerBrand, loadBrand, POWERED_BY_TEXT, PRODUCT_NAME, subscribeBrand, type BrandSnapshot } from "./brand-store";

export function useBrand(): BrandSnapshot {
    const brand = useSyncExternalStore(subscribeBrand, getBrand, getServerBrand);
    useEffect(() => loadBrand(), []);
    return brand;
}

/** Logo (when there is one) and name. `alt` is empty because the name beside it says it already. */
export function BrandMark({ className = "", size = 32, showName = true }: { className?: string; size?: number; showName?: boolean }) {
    const brand = useBrand();
    return (
        <span className={`inline-flex items-center gap-2 ${className}`}>
            {brand.logoUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brand.logoUrl} alt={showName ? "" : `${brand.name} logo`} width={size} height={size} style={{ height: size, width: size }} className="rounded object-contain" />
            )}
            {showName && <span>{brand.name}</span>}
        </span>
    );
}

/** The small mark. Renders nothing in SaaS or when the license is white-label. */
export function PoweredBy({ className = "text-xs text-gray-500" }: { className?: string }) {
    const brand = useBrand();
    if (!brand.singleFirm || !brand.poweredBy) return null;
    return <p className={className} data-testid="powered-by">{POWERED_BY_TEXT}</p>;
}

/** Routes that draw their own branded header, or run before sign-in. */
const OWN_CHROME = ["/privacy", "/privacy-policy", "/terms", "/terms-of-service", "/support", "/delete-account", "/data-deletion", "/setup", "/license-problem", "/recover", "/connect"];
export function hasOwnChrome(pathname: string | null | undefined): boolean {
    return !!pathname && OWN_CHROME.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Single-firm only: header strip for signed-in users. */
export function BrandHeader() {
    const brand = useBrand();
    const { user } = useAuth();
    const pathname = usePathname();
    if (!brand.singleFirm || !user || hasOwnChrome(pathname)) return null;
    return (
        <header className="bg-gray-950 border-b border-gray-800 px-4 sm:px-6 lg:px-8 py-2" data-testid="brand-header">
            <BrandMark className="text-sm font-semibold text-white" />
        </header>
    );
}

/** Single-firm only: footer with the "Powered by" mark for signed-in users. */
export function BrandFooter() {
    const brand = useBrand();
    const { user } = useAuth();
    const pathname = usePathname();
    if (!brand.singleFirm || !user || hasOwnChrome(pathname) || !brand.poweredBy) return null;
    return (
        <footer className="bg-gray-950 border-t border-gray-800 px-4 py-2 text-center">
            <PoweredBy />
        </footer>
    );
}

/** Replaces the product name in the browser title with the firm's (single-firm only). */
export function BrandTitle() {
    const brand = useBrand();
    useEffect(() => {
        if (!brand.singleFirm || !brand.loaded) return;
        const apply = () => {
            const next = document.title.replace(/Smart ?Care/g, brand.name);
            if (next !== document.title) document.title = next;
        };
        apply();
        const el = document.querySelector("title");
        if (!el) return;
        const obs = new MutationObserver(apply);
        obs.observe(el, { childList: true, characterData: true, subtree: true });
        return () => obs.disconnect();
    }, [brand.singleFirm, brand.loaded, brand.name]);
    return null;
}

export { PRODUCT_NAME };
