const WHATSAPP_GRAPH_API_VERSION = process.env.WHATSAPP_API_VERSION || "v23.0";

// Callers still build the ChatMitra-shaped payload ({ recipient_mobile_number, messages: [{ kind, template|payload }] })
// so none of the ~10 call sites across the codebase needed to change — this function alone translates
// that shape into a WhatsApp Cloud API request.
export async function sendWhatsAppMessage(payload: any): Promise<boolean> {
    try {
        const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
        const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
        if (!accessToken || !phoneNumberId) {
            console.error("WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not set in environment variables. Cannot send WhatsApp message.");
            return false;
        }

        const rawPhone = String(payload.phoneNumber || payload.recipient_mobile_number || '').trim();

        let cleanPhone = rawPhone.replace(/\D/g, '');

        if (cleanPhone.startsWith('0')) {
            cleanPhone = cleanPhone.substring(1);
        }

        if (cleanPhone.length === 10) {
            cleanPhone = '91' + cleanPhone;
        }

        const message = payload.messages?.[0];
        if (!message) {
            console.error("sendWhatsAppMessage called without a message payload.");
            return false;
        }

        let apiBody: Record<string, unknown>;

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
            return false;
        }

        const response = await fetch(`https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${accessToken}`
            },
            body: JSON.stringify(apiBody)
        });

        const responseData = await response.json();

        if (!response.ok) {
            console.error(`Failed to send WhatsApp message. Status: ${response.status}. Body: ${JSON.stringify(responseData)}`);
            return false;
        }

        const messageType = message.kind === "template" ? message.template.name : "Text/Raw";
        console.log(`WhatsApp message sent successfully. Type: ${messageType}, wamid: ${responseData.messages?.[0]?.id}`);
        return true;

    } catch (error) {
        console.error("An exception occurred while trying to send a WhatsApp message:", error);
        return false;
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

export async function notifyOnSiteEscalatedToRma(phone: string, customerName: string, ticketId: string, escalationCode: string): Promise<boolean> {
    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "raw",
            payload: {
                type: "text",
                text: {
                    body: `Hello ${customerName}, your on-site ticket ${ticketId} needs workshop/service-center follow-up. Reference code: ${escalationCode}. Our team will guide you on the next steps.`
                }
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
