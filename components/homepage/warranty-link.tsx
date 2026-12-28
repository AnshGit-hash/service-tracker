"use client";

// components/homepage/warranty-link.tsx
// A link to the public warranty page, shown only when at least one brand can be checked there.

import { useEffect, useState, type ReactNode } from "react";

let check: Promise<boolean> | null = null;
/** Asked once per page load, however many links the page has. */
const hasBrands = () =>
    (check ??= fetch("/api/public/warranty/brands")
        .then((res) => (res.ok ? res.json() : null))
        .then((body) => Array.isArray(body?.brands) && body.brands.length > 0)
        .catch(() => false));

export function WarrantyLink({ className, children }: { className?: string; children: ReactNode }) {
    const [shown, setShown] = useState(false);
    useEffect(() => {
        let live = true;
        void hasBrands().then((yes) => { if (live) setShown(yes); });
        return () => { live = false; };
    }, []);
    return shown ? <a href="/warranty" className={className}>{children}</a> : null;
}
