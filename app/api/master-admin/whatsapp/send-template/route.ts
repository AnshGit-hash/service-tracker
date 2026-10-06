import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { listTemplateDefinitions, normalizeWaId } from "@/lib/services/whatsappInbox.service";
import { buildComponents, missingFields } from "@/lib/whatsapp-template-fields";
import { sendWhatsAppMessageDetailed } from "@/lib/whatsapp-utils";
import type { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { to, templateName, language, values } = await request.json();
        const waId = normalizeWaId(to);
        if (waId.length < 10 || waId.length > 15) return NextResponse.json({ error: "Enter a valid WhatsApp number." }, { status: 400 });
        if (!templateName || typeof templateName !== "string") return NextResponse.json({ error: "Choose a template." }, { status: 400 });

        const templates = await listTemplateDefinitions();
        const def = templates.find((t) => t.name === templateName && (!language || t.language === language));
        if (!def) return NextResponse.json({ error: "Template not found. Check WHATSAPP_BUSINESS_ACCOUNT_ID or refresh templates." }, { status: 400 });
        if (def.status !== "APPROVED") return NextResponse.json({ error: `Template is ${def.status.toLowerCase()} and can't be sent yet.` }, { status: 400 });

        const v: Record<string, string> = {};
        for (const [k, val] of Object.entries(values ?? {})) if (typeof val === "string") v[k] = val;
        const missing = missingFields(def, v);
        if (missing.length) return NextResponse.json({ error: `Fill in: ${missing.map((f) => f.label).join(", ")}` }, { status: 400 });

        const result = await sendWhatsAppMessageDetailed(
            {
                recipient_mobile_number: waId,
                messages: [{ kind: "template", template: { name: def.name, language: def.language, components: buildComponents(def, v) } }],
            },
            { source: "inbox", sentBy: { id: token.id, name: token.name } }
        );
        if (!result.ok) return NextResponse.json({ error: result.error ?? "WhatsApp rejected the message." }, { status: 502 });
        return NextResponse.json({ ok: true, wamid: result.wamid, waId });
    } catch (err) {
        console.error("Error sending WhatsApp template from inbox:", err);
        return NextResponse.json({ error: "Failed to send template" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['masterAdmin']);
