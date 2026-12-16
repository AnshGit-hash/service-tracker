// lib/integrations/whatsapp-config.ts
// Where WhatsApp credentials and template names come from (docs/ARCHITECTURE.md P2.11.3).
// - Credentials: the install's own settings first (single-firm), then the environment (`WHATSAPP_*`, what SaaS uses today).
//   The two are never mixed: a firm's phone number is never paired with another account's token.
// - Templates: `installSettings.templateMap` maps each logical name to `{ name, language }`. The logical names ARE today's
//   template names, so with no map (every SaaS install) a message goes out exactly as before.

import { isSingleFirm } from "@/lib/edition";
import { decryptSecret, readSettings, type TemplateMapEntry } from "@/lib/integrations/settings-store";

export interface WhatsAppConfig {
    accessToken: string | null;
    phoneNumberId: string | null;
    businessAccountId: string | null;
    appSecret: string | null;
    verifyToken: string | null;
    source: "settings" | "env";
}

/** True when a message can be sent (the webhook needs only `appSecret` and `verifyToken`). */
export function canSendWithConfig(config: WhatsAppConfig): config is WhatsAppConfig & { accessToken: string; phoneNumberId: string } {
    return !!config.accessToken && !!config.phoneNumberId;
}

function fromEnv(): WhatsAppConfig {
    return {
        accessToken: process.env.WHATSAPP_ACCESS_TOKEN || null,
        phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || null,
        businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || null,
        appSecret: process.env.WHATSAPP_APP_SECRET || null,
        verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || null,
        source: "env",
    };
}

/** The credentials in force. Single-firm: the install's settings when they hold a number and a token, else the environment. */
export async function getWhatsAppConfig(): Promise<WhatsAppConfig> {
    if (!isSingleFirm()) return fromEnv();
    const stored = (await readSettings()).whatsapp;
    const accessToken = decryptSecret(stored?.accessToken);
    if (!stored?.phoneNumberId || !accessToken) return fromEnv();
    return {
        accessToken,
        phoneNumberId: stored.phoneNumberId,
        businessAccountId: stored.businessAccountId ?? null,
        appSecret: decryptSecret(stored.appSecret),
        verifyToken: decryptSecret(stored.verifyToken),
        source: "settings",
    };
}

/**
 * Logical template names mapped to what is sent today: the same name and language `en`. Pinned by a test
 * (tests/lic/unit/integrations.test.ts) against every name used in the code. Auth codes use `service_closure_otp`.
 */
export const DEFAULT_TEMPLATES: Readonly<Record<string, TemplateMapEntry>> = Object.freeze({
    rma_generation: { name: "rma_generation", language: "en" },
    service_request_item_update: { name: "service_request_item_update", language: "en" },
    delivery: { name: "delivery", language: "en" },
    service_request_info_update_rma: { name: "service_request_info_update_rma", language: "en" },
    service_closure_otp: { name: "service_closure_otp", language: "en" },
    onsite_request_created: { name: "onsite_request_created", language: "en" },
    onsite_engineer_assigned: { name: "onsite_engineer_assigned", language: "en" },
    onsite_request_closed: { name: "onsite_request_closed", language: "en" },
    onsite_engineer_assignment_internal: { name: "onsite_engineer_assignment_internal", language: "en" },
    uniq_replacement_stock_cycle: { name: "uniq_replacement_stock_cycle", language: "en" },
    direct_stock_bill: { name: "direct_stock_bill", language: "en" },
    // Owner-recovery notice (single-firm). The firm must have this template approved; body variables: {{1}} date and time (UTC), {{2}} license id.
    recovery_notice: { name: "smartcare_recovery_notice", language: "en" },
});

export const TEMPLATE_KEYS: readonly string[] = Object.keys(DEFAULT_TEMPLATES);

/** The default map with the install's overrides applied. */
export async function getTemplateMap(): Promise<Record<string, TemplateMapEntry>> {
    const overrides = isSingleFirm() ? ((await readSettings()).templateMap ?? {}) : {};
    return { ...DEFAULT_TEMPLATES, ...overrides };
}

/** The name and language to send for a template the code calls `name`. Unmapped names, and every SaaS send, pass through unchanged. */
export async function resolveTemplate(name: string, language: string): Promise<TemplateMapEntry> {
    if (!isSingleFirm()) return { name, language };
    const override = (await readSettings()).templateMap?.[name];
    return override ? { name: override.name, language: override.language } : { name, language };
}
