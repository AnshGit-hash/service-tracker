"use client";

// components/brand-warranty/warranty-check.tsx
// The public warranty page. No sign-in (docs/BRAND_WARRANTY.md).

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import type { PublicBrand } from "@/lib/services/brandWarranty.service";
import { WarrantyLookup } from "./warranty-lookup";

export function WarrantyCheck() {
    const params = useSearchParams();
    const [brand, setBrand] = useState<PublicBrand>();
    return (
        <main className="min-h-screen bg-gray-900 px-4 py-12 text-white">
            <div className="mx-auto w-full max-w-xl space-y-8">
                <div className="text-center">
                    {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded picture on the storage address */}
                    {brand?.logoUrl && <img src={brand.logoUrl} alt={`${brand.name} logo`} className="mx-auto mb-6 h-16 max-w-56 rounded bg-white object-contain p-2" />}
                    <h1 className="mb-2 text-3xl font-bold sm:text-4xl">Check your warranty</h1>
                    <p className="text-gray-400">Choose the brand and enter the serial number printed on your product or its box.</p>
                </div>
                <WarrantyLookup
                    url="/api/public/warranty/lookup"
                    initialBrand={params.get("brand")?.trim().toLowerCase()}
                    initialSerial={params.get("serial")?.trim()}
                    onBrand={setBrand}
                />
            </div>
        </main>
    );
}
