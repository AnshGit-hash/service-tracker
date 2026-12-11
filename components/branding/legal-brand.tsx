"use client";

// components/branding/legal-brand.tsx
// The client pieces of the legal pages: the header link (the product name in SaaS, the firm's logo and name in single-firm) and
// the firm's contact lines for the single-firm texts.

import Link from "next/link";
import { BrandMark, useBrand } from "./brand-provider";

export function BrandLink() {
    const brand = useBrand();
    return (
        <Link href="/" className="text-lg font-bold text-white">
            {brand.singleFirm ? <BrandMark size={32} /> : "SmartCare"}
        </Link>
    );
}

/** Who to contact: the firm's own details from the instance, never the Founder's. */
export function FirmContactLines() {
    const { name, contact } = useBrand();
    const lines = [contact.address, contact.phone && `Phone: ${contact.phone}`, contact.email && `Email: ${contact.email}`].filter(Boolean) as string[];
    return (
        <p>
            <strong className="text-white">{name}</strong>
            {lines.map((l) => (
                <span key={l}><br />{l}</span>
            ))}
            {lines.length === 0 && <><br />Ask your administrator for contact details.</>}
        </p>
    );
}

/** The firm's name inline, for sentences. */
export function FirmName() {
    return <>{useBrand().name}</>;
}
