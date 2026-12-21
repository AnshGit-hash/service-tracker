import { GRAPH_API_VERSION, GRAPH_BASE_URL, normalizeWaId, recordOutgoingMessage } from "@/lib/services/whatsappInbox.service";
import { getWhatsAppProvider } from "@/lib/services/settings.service";
import { canSendWithConfig, getWhatsAppConfig, resolveTemplate } from "@/lib/integrations/whatsapp-config";
import { withUploadedMedia } from "@/lib/whatsapp-outgoing-media";

export interface WhatsAppSendResult {
    ok: boolean;
    wamid: string | null;
    error: string | null;
}

export interface WhatsAppSendOptions {
    /** "inbox" for messages a master admin sends from the WhatsApp inbox; everything else is an automatic notification. */
    source?: "system" | "inbox";
    sentBy?: { id: string; name: string } | null;
}

function cleanPhoneNumber(payload: any): string {
    const rawPhone = String(payload.phoneNumber || payload.recipient_mobile_number || '').trim();
    let cleanPhone = rawPhone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) {
        cleanPhone = cleanPhone.substring(1);
    }
    if (cleanPhone.length === 10) {
        cleanPhone = '91' + cleanPhone;
    }
    return cleanPhone;
}

/** ChatMitra's approved templates predate the Meta Cloud API migration and don't carry the
 *  text-only "firm name" header that was added for Meta (see commit 910ed84) — only the
 *  pre-existing document headers (RMA slip, delivery challan, invoice, FSR) are shared by both
 *  providers. Stripping just the text headers here reproduces the legacy ChatMitra template
 *  shape for every call site without each one needing to know which provider is active. */
function stripMetaOnlyTextHeader(components: any[] | undefined): any[] | undefined {
    if (!components?.length) return components;
    return components.filter((c) => !(c.type === "header" && c.parameters?.[0]?.type === "text"));
}

async function sendViaChatMitra(payload: any): Promise<boolean> {
    const authToken = process.env.CHATMITRA_AUTH_TOKEN;
    if (!authToken) {
        console.error("CHATMITRA_AUTH_TOKEN is not set in environment variables. Cannot send WhatsApp message.");
        return false;
    }

    const message = payload.messages?.[0];
    if (!message) {
        console.error("sendWhatsAppMessage called without a message payload.");
        return false;
    }
    if (message.kind === "template") {
        message.template.components = stripMetaOnlyTextHeader(message.template.components);
    }

    const apiBody = {
        ...payload,
        recipient_mobile_number: cleanPhoneNumber(payload),
    };
    delete apiBody.phoneNumber;

    try {
        const response = await fetch("https://backend.chatmitra.com/developer/api/send_message", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${authToken}`
            },
            body: JSON.stringify(apiBody)
        });

        if (!response.ok) {
            const errorBody = await response.text();
            console.error(`Failed to send WhatsApp message via ChatMitra. Status: ${response.status}. Body: ${errorBody}`);
            return false;
        }

        const responseData = await response.json();
        const messageType = message.templateName || message.template?.name || "Text/Raw";
        console.log(`WhatsApp message sent successfully via ChatMitra. Type: ${messageType}, JobID: ${responseData.jobId}`);
        return true;
    } catch (error) {
        console.error("An exception occurred while trying to send a WhatsApp message via ChatMitra:", error);
        return false;
    }
}

// Callers build a single ChatMitra-shaped payload ({ recipient_mobile_number, messages: [{ kind, template|payload }] });
// the master admin's WhatsApp provider setting decides whether it goes to ChatMitra as-is or is translated into a
// WhatsApp Cloud API request below.
export async function sendWhatsAppMessage(payload: any): Promise<boolean> {
    return (await sendWhatsAppMessageDetailed(payload)).ok;
}

/** Same as sendWhatsAppMessage, but returns the wamid / error. Cloud API attempts are saved to the master admin inbox;
 *  ChatMitra sends are not (the inbox only tracks the Meta business number). Inbox replies always use the Cloud API. */
export async function sendWhatsAppMessageDetailed(payload: any, options: WhatsAppSendOptions = {}): Promise<WhatsAppSendResult> {
    const fail = (error: string): WhatsAppSendResult => ({ ok: false, wamid: null, error });
    if ((options.source ?? "system") !== "inbox" && (await getWhatsAppProvider()) === "chatmitra") {
        const ok = await sendViaChatMitra(payload);
        return ok ? { ok: true, wamid: null, error: null } : fail("ChatMitra did not accept the message.");
    }
    try {
        const config = await getWhatsAppConfig();
        if (!canSendWithConfig(config)) {
            console.error("WhatsApp access token or phone number ID is not configured. Cannot send WhatsApp message.");
            return fail("WhatsApp is not configured on the server.");
        }
        const { accessToken, phoneNumberId } = config;

        const rawPhone = String(payload.phoneNumber || payload.recipient_mobile_number || '').trim();
        const cleanPhone = normalizeWaId(rawPhone);
        if (!cleanPhone) {
            console.error("sendWhatsAppMessage called without a recipient phone number.");
            return fail("Missing recipient phone number.");
        }

        const message = payload.messages?.[0];
        if (!message) {
            console.error("sendWhatsAppMessage called without a message payload.");
            return fail("Missing message payload.");
        }

        let apiBody: Record<string, any>;

        if (message.kind === "template") {
            // The install's template map renames the logical templates the code sends (docs/ARCHITECTURE.md P2.11.3). Inbox
            // sends already name a real template of the account, so they are never renamed.
            const template = options.source === "inbox"
                ? { name: message.template.name, language: message.template.language }
                : await resolveTemplate(message.template.name, message.template.language);
            apiBody = {
                messaging_product: "whatsapp",
                to: cleanPhone,
                type: "template",
                template: {
                    name: template.name,
                    language: { code: template.language },
                    ...(message.template.components?.length ? { components: message.template.components } : {}),
                },
            };
        } else if (message.kind === "raw") {
            // Free-form text — the Cloud API only accepts these inside an active
            // 24-hour customer service session, unlike ChatMitra which allowed
            // sending them unconditionally. Business-initiated sends outside that
            // window need to be converted to an approved template instead.
            apiBody = {
                messaging_product: "whatsapp",
                to: cleanPhone,
                ...message.payload,
            };
        } else {
            console.error(`Unsupported WhatsApp message kind: ${message.kind}`);
            return fail(`Unsupported message kind: ${message.kind}`);
        }

        // Files in our own storage go to WhatsApp as an upload, not as a link it has to come and fetch (#131053).
        const { sendBody, recordBody } = await withUploadedMedia(apiBody, { accessToken, phoneNumberId });

        let result: WhatsAppSendResult;
        try {
            const response = await fetch(`${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${accessToken}`
                },
                body: JSON.stringify(sendBody)
            });

            const responseData = await response.json().catch(() => ({}));

            if (!response.ok) {
                console.error(`Failed to send WhatsApp message. Status: ${response.status}. Body: ${JSON.stringify(responseData)}`);
                const err = responseData?.error;
                result = fail(err ? [err.message, err.error_data?.details].filter(Boolean).join(" — ") + (err.code ? ` (#${err.code})` : "") : `WhatsApp API returned ${response.status}`);
            } else {
                const wamid = responseData.messages?.[0]?.id ?? null;
                const messageType = message.kind === "template" ? apiBody.template.name : "Text/Raw";
                console.log(`WhatsApp message sent successfully. Type: ${messageType}, wamid: ${wamid}`);
                result = { ok: true, wamid, error: null };
            }
        } catch (error) {
            console.error("An exception occurred while trying to send a WhatsApp message:", error);
            result = fail("Could not reach WhatsApp.");
        }

        await recordOutgoingMessage({
            to: cleanPhone,
            apiBody: recordBody,
            wamid: result.wamid,
            ok: result.ok,
            error: result.error,
            source: options.source ?? "system",
            sentBy: options.sentBy ?? null,
        });
        return result;
    } catch (error) {
        console.error("An exception occurred while trying to send a WhatsApp message:", error);
        return fail("Unexpected error while sending.");
    }
}

export async function notifyOnSiteCreation(phone: string, customerName: string, ticketId: string, firmName: string): Promise<boolean> {
    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: "onsite_request_created",
                language: "en",
                components: [
                    { type: "header", parameters: [ { type: "text", text: firmName } ] },
                    { type: "body", parameters: [ { type: "text", text: customerName }, { type: "text", text: ticketId } ] }
                ]
            }
        }]
    });
}

export async function notifyEngineerAssigned(phone: string, customerName: string, engineerName: string, engineerPhone: string, ticketId: string, firmName: string): Promise<boolean> {
    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: "onsite_engineer_assigned",
                language: "en",
                components: [
                    { type: "header", parameters: [ { type: "text", text: firmName } ] },
                    { type: "body", parameters: [
                        { type: "text", text: customerName },
                        { type: "text", text: engineerName },
                        { type: "text", text: engineerPhone },
                        { type: "text", text: ticketId }
                    ] }
                ]
            }
        }]
    });
}

export async function notifyOnSiteOtp(phone: string, customerName: string, otp: string, ticketId: string): Promise<boolean> {
    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: "service_closure_otp",
                language: "en",
                components: [
                    {
                        type: "body",
                        parameters: [
                            { type: "text", text: otp }
                        ]
                    },
                    {
                        type: "button",
                        sub_type: "url",
                        index: "0",
                        parameters: [
                            { type: "text", text: otp }
                        ]
                    }
                ]
            }
        }]
    });
}

export async function notifyEngineerAssignmentDetails(
    phone: string,
    engineerName: string,
    customerName: string,
    ticketId: string,
    address: string,
    expectedVisitAt: string | null | undefined,
    firmName: string
): Promise<boolean> {
    const expectedVisitText = expectedVisitAt
        ? new Date(expectedVisitAt).toLocaleString()
        : "As soon as possible";
    const templateName = process.env.CHATMITRA_ONSITE_ENGINEER_ASSIGNMENT_TEMPLATE || "onsite_engineer_assignment_internal";

    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: templateName,
                language: "en",
                components: [
                    { type: "header", parameters: [ { type: "text", text: firmName } ] },
                    {
                        type: "body",
                        parameters: [
                            { type: "text", text: engineerName },
                            { type: "text", text: customerName },
                            { type: "text", text: ticketId },
                            { type: "text", text: address },
                            { type: "text", text: expectedVisitText },
                        ]
                    }
                ]
            }
        }]
    });
}

export async function notifyOnSiteClosure(phone: string, customerName: string, ticketId: string, fsrUrl?: string | null): Promise<boolean> {
    if (!fsrUrl) {
        console.warn(`FSR URL missing for closed on-site ticket ${ticketId}. Skipping WhatsApp template send.`);
        return false;
    }

    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: "onsite_request_closed",
                language: "en",
                components: [
                    {
                        type: "header",
                        parameters: [
                            {
                                type: "document",
                                document: {
                                    link: fsrUrl,
                                    filename: `FSR_${ticketId}.pdf`
                                }
                            }
                        ]
                    },
                    {
                        type: "body",
                        parameters: [
                            { type: "text", text: customerName },
                            { type: "text", text: ticketId }
                        ]
                    }
                ]
            }
        }]
    });
}

export async function notifyDirectStockBill(phone: string, customerName: string, billNumber: string, invoiceUrl: string, firmName: string): Promise<boolean> {
    // Unlike the other templates touched by the Meta migration, this one didn't just gain a
    // header — the template name, language and body params all changed, so it needs its own
    // branch rather than relying on the generic header-strip in sendWhatsAppMessage.
    const provider = await getWhatsAppProvider();
    const isChatMitra = provider === "chatmitra";
    const defaultTemplateName = isChatMitra ? "direct_stock_bill_20260603002503" : "direct_stock_bill";
    const templateName = process.env.CHATMITRA_DIRECT_STOCK_BILL_TEMPLATE || defaultTemplateName;

    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: templateName,
                language: isChatMitra ? "en_US" : "en",
                components: [
                    {
                        type: "header",
                        parameters: [
                            {
                                type: "document",
                                document: {
                                    link: invoiceUrl,
                                    filename: `Invoice_${billNumber}.pdf`
                                }
                            }
                        ]
                    },
                    {
                        type: "body",
                        parameters: isChatMitra
                            ? [
                                { type: "text", text: customerName },
                                { type: "text", text: billNumber }
                            ]
                            : [
                                { type: "text", text: customerName },
                                { type: "text", text: firmName },
                                { type: "text", text: billNumber }
                            ]
                    }
                ]
            }
        }]
    });
}
