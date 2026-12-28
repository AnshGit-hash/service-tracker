"use client";

// components/brand-warranty/warranty-check-button.tsx
// "Check warranty" in the header of every dashboard: any brand registered in SmartCare, for every firm and role, over whatever
// is on screen (docs/BRAND_WARRANTY.md).

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { WarrantyLookup } from "./warranty-lookup";

/** `compact`: only the icon, for the engineer's phone-sized header. */
export function WarrantyCheckButton({ compact, className }: { compact?: boolean; className?: string }) {
    const [brand, setBrand] = useState(""); // the brand checked last, kept for the next unit
    return (
        <Dialog>
            <DialogTrigger asChild>
                {compact ? (
                    <Button size="icon" variant="outline" className={className} title="Check warranty" aria-label="Check warranty"><ShieldCheck className="h-4 w-4 text-white" /></Button>
                ) : (
                    <Button variant="outline" className={className ?? "border-gray-600 text-white hover:bg-gray-700 bg-transparent"}><ShieldCheck className="mr-2 h-4 w-4" />Check warranty</Button>
                )}
            </DialogTrigger>
            <DialogContent
                // Not on the close button: a scanner ends with Enter, which would close this.
                onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    (event.currentTarget as HTMLElement).focus();
                }}
                className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto border-gray-700 bg-gray-900 text-white focus:outline-none"
            >
                <DialogHeader>
                    <DialogTitle>Check a warranty</DialogTitle>
                    <DialogDescription className="text-gray-400">Any brand registered in SmartCare. Choose it and enter or scan the serial number.</DialogDescription>
                </DialogHeader>
                <WarrantyLookup url="/api/warranty/lookup" initialBrand={brand} onBrand={(chosen) => setBrand(chosen?.slug ?? "")} many />
            </DialogContent>
        </Dialog>
    );
}
