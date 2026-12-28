import type { Metadata } from "next";
import { Suspense } from "react";
import { WarrantyCheck } from "@/components/brand-warranty/warranty-check";

export const metadata: Metadata = {
    title: "Check your warranty",
    description: "Choose the brand, enter the serial number on your product, and see its warranty.",
};

/** Public. `?brand=<slug>` chooses the brand and `&serial=<serial>` checks it at once, so a QR label can open the answer. */
export default function WarrantyPage() {
    return (
        <Suspense>
            <WarrantyCheck />
        </Suspense>
    );
}
