import { GRAPH_API_VERSION, GRAPH_BASE_URL, normalizeWaId, recordOutgoingMessage } from "@/lib/services/whatsappInbox.service";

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

// Callers still build the ChatMitra-shaped payload ({ recipient_mobile_number, messages: [{ kind, template|payload }] })
// so none of the ~10 call sites across the codebase needed to change — this function alone translates
// that shape into a WhatsApp Cloud API request.
export async function sendWhatsAppMessage(payload: any): Promise<boolean> {
    return (await sendWhatsAppMessageDetailed(payload)).ok;
}

/** Same as sendWhatsAppMessage, but returns the wamid / error. Every attempt is saved to the master admin inbox. */
export async function sendWhatsAppMessageDetailed(payload: any, options: WhatsAppSendOptions = {}): Promise<WhatsAppSendResult> {
    const fail = (error: string): WhatsAppSendResult => ({ ok: false, wamid: null, error });
    try {
        const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
        const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
        if (!accessToken || !phoneNumberId) {
            console.error("WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not set in environment variables. Cannot send WhatsApp message.");
            return fail("WhatsApp is not configured on the server.");
        }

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
            apiBody = {
                messaging_product: "whatsapp",
                to: cleanPhone,
                type: "template",
                template: {
                    name: message.template.name,
                    language: { code: message.template.language },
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

        let result: WhatsAppSendResult;
        try {
            const response = await fetch(`${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${accessToken}`
                },
                body: JSON.stringify(apiBody)
            });

            const responseData = await response.json().catch(() => ({}));

            if (!response.ok) {
                console.error(`Failed to send WhatsApp message. Status: ${response.status}. Body: ${JSON.stringify(responseData)}`);
                const err = responseData?.error;
                result = fail(err ? [err.message, err.error_data?.details].filter(Boolean).join(" — ") + (err.code ? ` (#${err.code})` : "") : `WhatsApp API returned ${response.status}`);
            } else {
                const wamid = responseData.messages?.[0]?.id ?? null;
                const messageType = message.kind === "template" ? message.template.name : "Text/Raw";
                console.log(`WhatsApp message sent successfully. Type: ${messageType}, wamid: ${wamid}`);
                result = { ok: true, wamid, error: null };
            }
        } catch (error) {
            console.error("An exception occurred while trying to send a WhatsApp message:", error);
            result = fail("Could not reach WhatsApp.");
        }

        await recordOutgoingMessage({
            to: cleanPhone,
            apiBody,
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
    const templateName = process.env.CHATMITRA_DIRECT_STOCK_BILL_TEMPLATE || "direct_stock_bill";

    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: templateName,
                language: "en",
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
                        parameters: [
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
