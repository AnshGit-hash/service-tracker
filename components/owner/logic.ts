// components/owner/logic.ts
// Pure rules for the owner's Administration area, kept apart from the React so they can be tested directly.

import { FIRM_ADMIN_PASSWORD_POLICY, validatePassword } from "@/components/auth/password-policy";
import type { IntegrationsStatus } from "./types";

/**
 * The Administration tabs, in order. There is deliberately no "Modules", "Plan" or "Limits" tab: the owner manages people and
 * settings, never features (US-014). `components/owner` tests assert this list.
 */
export const OWNER_ADMIN_TABS = [
    { value: "firm-admins", label: "Firm admins" },
    { value: "users", label: "Users and permissions" },
    { value: "branding", label: "Branding" },
    { value: "integrations", label: "Integrations" },
    { value: "tally", label: "Tally collections" },
    { value: "inquiries", label: "Inquiries" },
    { value: "export", label: "Data export" },
] as const;
export type OwnerAdminTab = (typeof OWNER_ADMIN_TABS)[number]["value"];

export function isOwnerAdminTab(value: string | null | undefined): value is OwnerAdminTab {
    return OWNER_ADMIN_TABS.some((t) => t.value === value);
}

export type OwnerArea = "operations" | "administration";
export function ownerAreaFromParam(value: string | null | undefined): OwnerArea {
    return value === "administration" ? "administration" : "operations";
}

export interface AdminFormInput {
    name: string;
    email: string;
    phone: string;
    password?: string;
}

/** Field messages for the add / edit firm-admin form. `needPassword` is true when adding. */
export function validateAdminForm(input: AdminFormInput, needPassword: boolean): Partial<Record<keyof AdminFormInput, string>> {
    const errors: Partial<Record<keyof AdminFormInput, string>> = {};
    if (!input.name.trim()) errors.name = "Enter a name.";
    if (!input.email.trim()) errors.email = "Enter a username or email.";
    if (!input.phone.trim()) errors.phone = "Enter a mobile number.";
    if (needPassword) {
        const problem = validatePassword(input.password ?? "", FIRM_ADMIN_PASSWORD_POLICY);
        if (problem) errors.password = problem;
    }
    return errors;
}

export function validateResetPassword(password: string): string | null {
    return validatePassword(password, FIRM_ADMIN_PASSWORD_POLICY);
}

export type Connection = "connected" | "setup-needed";
export function connectionState(status: IntegrationsStatus | null | undefined, key: keyof IntegrationsStatus): Connection {
    const entry = status?.[key];
    if (!entry) return "setup-needed";
    return ("configured" in entry ? entry.configured : entry.ok) ? "connected" : "setup-needed";
}

/** Tally choice -> request body. `selected` all ticked means "all". */
export function tallySelection(selected: string[], available: string[]): string[] | "all" {
    const everything = available.length > 0 && available.every((c) => selected.includes(c));
    return everything ? "all" : selected;
}

export function formatDate(iso?: string): string {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString();
}

/**
 * The secure-connection value to show: a newly typed port that differs from the saved one decides (465 -> on),
 * else the saved value, else true for a saved port of 465. A click on the box is applied by the caller on top.
 */
export function effectiveSecure(saved: boolean | null | undefined, savedPort: number | null | undefined, typedPort?: number | null): boolean {
    const typed = typeof typedPort === "number" && Number.isInteger(typedPort) && typedPort >= 1 && typedPort <= 65535 ? typedPort : null;
    if (typed !== null && typed !== (savedPort ?? null)) return typed === 465;
    if (typeof saved === "boolean") return saved;
    return (savedPort ?? null) === 465;
}

/** What the email card sends: only typed fields (a blank secret keeps the stored one), plus the secure choice shown. */
export function emailSaveBody(typed: Record<string, unknown>, secure: boolean): Record<string, unknown> {
    return { ...typed, secure };
}
