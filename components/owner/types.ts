// components/owner/types.ts
// Shapes from docs/API.md L4 and lib/services/owner.service.ts. Secrets are never returned by the API.

export interface OwnerAdmin {
    id: string;
    name: string;
    email: string;
    phone: string;
    status: "active" | "inactive" | string;
    /** The admin still has the temporary password the owner set. */
    mustChangePassword: boolean;
    createdAt?: string;
}

export interface IntegrationsStatus {
    whatsapp: { configured: boolean; phoneNumberId?: string; tokenLast4?: string; templateMap?: Record<string, { name: string; language: string }> };
    email: { configured: boolean; host?: string; port?: number | null; secure?: boolean | null; user?: string; from?: string };
    storage: { ok: boolean; publicUrl?: string };
}

export interface TestResult {
    ok: boolean;
    detail: string;
}

export interface InstanceInfo {
    edition?: string;
    firmName?: string;
    logoUrl?: string | null;
    poweredBy?: boolean;
    customerSignup?: boolean;
    contact?: { email?: string; phone?: string; address?: string };
}

export interface TallySettings {
    /** Collections the owner can choose from. */
    available: string[];
    /** The visible ones, or "all" (the default). */
    collections: string[] | "all";
}

export interface FirmInquiry {
    _id: string;
    name: string;
    email?: string;
    phone?: string;
    message?: string;
    type?: string;
    status: "pending" | "contacted" | "resolved" | string;
    createdAt: string;
}
