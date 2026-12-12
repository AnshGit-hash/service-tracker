/**
 * What the product calls itself in documents and screens (ARCHITECTURE P2.9.2, "Branding"). One place, so the SaaS wording
 * stays identical and a single-firm install can show its own firm. Pure: the edition comes from `SMARTCARE_EDITION`
 * (default `saas`), and the firm and licence facts are passed in.
 */

import { edition } from "@/lib/edition";
import { licenseState } from "@/lib/license/state";
import type { Edition } from "@/lib/modules/registry";

export type { Edition };

export interface Brand {
    edition: Edition;
    /** Name for headers, fallbacks and titles. */
    name: string;
    /** Logo URL or public path. */
    logoUrl: string;
    /** Footer line, or null when the licence has `whiteLabel: true` (single-firm only). */
    poweredBy: string | null;
}

export interface BrandInput {
    /** The install's firm (single-firm). Ignored in the SaaS edition, where the platform brand is fixed. */
    firmName?: string | null;
    firmLogoUrl?: string | null;
    /** The licence's `whiteLabel` flag. Ignored in the SaaS edition. */
    whiteLabel?: boolean;
}

export const PLATFORM_NAME = "Smart Care";
export const PLATFORM_LOGO = "/logo.png";
export const POWERED_BY = `Powered by ${PLATFORM_NAME}`;

export function brand(input: BrandInput = {}, forced: Edition = edition()): Brand {
    if (forced === "saas") return { edition: forced, name: PLATFORM_NAME, logoUrl: PLATFORM_LOGO, poweredBy: POWERED_BY };
    return {
        edition: forced,
        name: input.firmName?.trim() || PLATFORM_NAME,
        logoUrl: input.firmLogoUrl?.trim() || PLATFORM_LOGO,
        poweredBy: input.whiteLabel ? null : POWERED_BY,
    };
}

/** The `whiteLabel` flag of the installed license. SaaS and an unlicensed install: false (the footer stays). */
export function isWhiteLabel(): boolean {
    const state = licenseState();
    return state.kind === "active" && state.license.payload.whiteLabel === true;
}

/** Text of the "Powered by" footer on PDFs, or null when it must not be printed (single-firm with `whiteLabel`). */
export function pdfFooterText(whiteLabel: boolean = isWhiteLabel()): string | null {
    return brand({ whiteLabel }).poweredBy;
}
