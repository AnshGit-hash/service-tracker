"use client";

// components/dashboards/owner-dashboard.tsx
// The owner ("Master") of a single-firm install (docs/ARCHITECTURE.md P2.9.3). Two areas under one slim switch bar:
//  - Operations: the firm-admin dashboard, unchanged (the owner can do everything a firm admin can)
//  - Administration: firm admins, users and permissions, branding, integrations, Tally collections, inquiries
// The owner has no control for modules or limits anywhere; those come from the signed license.

import { useState } from "react";
import { FirmAdminDashboard } from "@/components/dashboards/firm-admin-dashboard";
import { OwnerLicenseNotices } from "@/components/owner/license-notices";
import { OwnerAdministration } from "@/components/owner/owner-administration";
import { ownerAreaFromParam, type OwnerArea } from "@/components/owner/logic";

function initialArea(): OwnerArea {
    if (typeof window === "undefined") return "operations";
    return ownerAreaFromParam(new URLSearchParams(window.location.search).get("area"));
}

export function OwnerDashboard() {
    const [area, setArea] = useState<OwnerArea>(initialArea);

    const go = (next: OwnerArea) => {
        setArea(next);
        const url = new URL(window.location.href);
        url.search = "";
        if (next === "administration") url.searchParams.set("area", "administration");
        window.history.replaceState(null, "", url);
    };

    const tab = (value: OwnerArea, label: string) => (
        <button
            type="button"
            onClick={() => go(value)}
            aria-current={area === value ? "page" : undefined}
            className={`px-4 py-2 text-sm font-medium rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 ${area === value ? "bg-red-600 text-white" : "text-gray-300 hover:text-white hover:bg-gray-700"}`}
        >
            {label}
        </button>
    );

    return (
        <div className="bg-gray-900">
            <nav aria-label="Owner areas" className="bg-black border-b border-gray-800 px-4 sm:px-6 lg:px-8 py-2 flex gap-2">
                {tab("operations", "Operations")}
                {tab("administration", "Administration")}
            </nav>
            <OwnerLicenseNotices />
            {area === "administration" ? <OwnerAdministration onBack={() => go("operations")} /> : <FirmAdminDashboard />}
        </div>
    );
}
