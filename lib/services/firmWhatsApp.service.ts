// lib/services/firmWhatsApp.service.ts
// The firm's own WhatsApp inbox on a single-firm install (docs/ARCHITECTURE.md P2.11.3, API.md L4). Same behaviour and shapes as
// `master-admin/whatsapp/*`, but sending and media go through the install's own WhatsApp account (`getWhatsAppConfig`).
// Each function returns `{ status, body }` so the route files stay thin. Callers are the owner and firm admins (route table, M18).

import { NextResponse } from "next/server";
import type { DecodedToken } from "@/lib/models/user.model";
import { canSendWithConfig, getWhatsAppConfig } from "@/lib/integrations/whatsapp-config";
import { GRAPH_API_VERSION, GRAPH_BASE_URL, listTemplateDefinitions, normalizeWaId } from "@/lib/services/whatsappInbox.service";
import { buildComponents, missingFields } from "@/lib/whatsapp-template-fields";
import { sendWhatsAppMessageDetailed } from "@/lib/whatsapp-utils";

export interface ServiceReply {
    status: number;
    body: Record<string, unknown>;
}

const reply = (status: number, body: Record<string, unknown>): ServiceReply => ({ status, body });
const sentBy = (token: DecodedToken) => ({ source: "inbox" as const, sentBy: { id: token.id, name: token.name } });

/** `{ templates, configured }` for the template picker. */
export async function listFirmTemplates(refresh: boolean): Promise<ServiceReply> {
    if (!(await getWhatsAppConfig()).businessAccountId) return reply(200, { templates: [], configured: false });
    return reply(200, { templates: await listTemplateDefinitions(refresh), configured: true });
}

/** A free-form reply. WhatsApp only allows these within 24 hours of the customer's last message; Meta's refusal is passed back. */
export async function sendFirmText(token: DecodedToken, input: { to?: unknown; text?: unknown; replyTo?: unknown }): Promise<ServiceReply> {
    const waId = normalizeWaId(input.to as string);
    const body = typeof input.text === "string" ? input.text.trim() : "";
    if (!body) return reply(400, { error: "Message is empty." });
    if (body.length > 4096) return reply(400, { error: "Message is too long (4096 characters max)." });
    if (waId.length < 10 || waId.length > 15) return reply(400, { error: "Invalid WhatsApp number." });

    const result = await sendWhatsAppMessageDetailed(
        {
            recipient_mobile_number: waId,
            messages: [{
                kind: "raw",
                payload: {
                    type: "text",
                    text: { body, preview_url: true },
                    ...(typeof input.replyTo === "string" && input.replyTo ? { context: { message_id: input.replyTo } } : {}),
                },
            }],
        },
        sentBy(token),
    );
    if (result.ok) return reply(200, { ok: true, wamid: result.wamid });
    const windowClosed = /re-engagement|24 hours|131047/i.test(result.error ?? "");
    return reply(502, {
        error: windowClosed
            ? "WhatsApp says the 24-hour reply window is closed for this number. Send an approved template instead."
            : result.error ?? "WhatsApp rejected the message.",
        windowClosed,
    });
}

export async function sendFirmTemplate(token: DecodedToken, input: { to?: unknown; templateName?: unknown; language?: unknown; values?: unknown }): Promise<ServiceReply> {
    const waId = normalizeWaId(input.to as string);
    if (waId.length < 10 || waId.length > 15) return reply(400, { error: "Enter a valid WhatsApp number." });
    if (!input.templateName || typeof input.templateName !== "string") return reply(400, { error: "Choose a template." });

    const def = (await listTemplateDefinitions()).find((t) => t.name === input.templateName && (!input.language || t.language === input.language));
    if (!def) return reply(400, { error: "Template not found. Check the WhatsApp business account ID in the integration settings, or refresh templates." });
    if (def.status !== "APPROVED") return reply(400, { error: `Template is ${def.status.toLowerCase()} and can't be sent yet.` });

    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries((input.values ?? {}) as Record<string, unknown>)) if (typeof value === "string") values[key] = value;
    const missing = missingFields(def, values);
    if (missing.length) return reply(400, { error: `Fill in: ${missing.map((f) => f.label).join(", ")}` });

    const result = await sendWhatsAppMessageDetailed(
        { recipient_mobile_number: waId, messages: [{ kind: "template", template: { name: def.name, language: def.language, components: buildComponents(def, values) } }] },
        sentBy(token),
    );
    if (!result.ok) return reply(502, { error: result.error ?? "WhatsApp rejected the message." });
    return reply(200, { ok: true, wamid: result.wamid, waId });
}

/** Streams a customer-sent attachment from Meta. Meta keeps incoming media for a limited time. */
export async function fetchFirmMedia(mediaId: string): Promise<NextResponse> {
    const config = await getWhatsAppConfig();
    if (!canSendWithConfig(config)) return NextResponse.json({ error: "WhatsApp is not configured." }, { status: 503 });
    if (!/^\d+$/.test(mediaId)) return NextResponse.json({ error: "Invalid media id" }, { status: 400 });
    try {
        const headers = { Authorization: `Bearer ${config.accessToken}` };
        const meta = await fetch(`${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${mediaId}`, { headers });
        const info = await meta.json();
        if (!meta.ok || !info.url) return NextResponse.json({ error: "This attachment is no longer available on WhatsApp." }, { status: 404 });

        const file = await fetch(info.url, { headers });
        if (!file.ok) return NextResponse.json({ error: "Could not download the attachment." }, { status: 502 });
        return new NextResponse(file.body, {
            headers: {
                "Content-Type": info.mime_type || file.headers.get("content-type") || "application/octet-stream",
                "Cache-Control": "private, max-age=3600",
            },
        });
    } catch (error) {
        console.error("Error proxying WhatsApp media:", error);
        return NextResponse.json({ error: "Could not download the attachment." }, { status: 502 });
    }
}
