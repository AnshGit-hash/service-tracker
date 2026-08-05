export async function sendWhatsAppMessage(payload: any): Promise<boolean> {
    try {
        const authToken = process.env.CHATMITRA_AUTH_TOKEN;
        if (!authToken) {
            console.error("CHATMITRA_AUTH_TOKEN is not set in environment variables. Cannot send WhatsApp message.");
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

        const apiBody = {
            ...payload,
            recipient_mobile_number: cleanPhone
        };

        delete apiBody.phoneNumber;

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
            console.error(`Failed to send WhatsApp message. Status: ${response.status}. Body: ${errorBody}`);
            return false;
        } else {
            const responseData = await response.json();
            
            let messageType = "Text/Raw";
            if (payload.templateName) messageType = payload.templateName;
            else if (payload.messages && payload.messages[0]?.template) messageType = payload.messages[0].template.name;

            console.log(`WhatsApp message sent successfully. Type: ${messageType}, JobID: ${responseData.jobId}`);
            return true;
        }

    } catch (error) {
        console.error("An exception occurred while trying to send a WhatsApp message:", error);
        return false;
    }
}

export async function notifyOnSiteCreation(phone: string, customerName: string, ticketId: string): Promise<boolean> {
    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: "onsite_request_created",
                language: "en",
                components: [
                    { type: "body", parameters: [ { type: "text", text: customerName }, { type: "text", text: ticketId } ] }
                ]
            }
        }]
    });
}

export async function notifyEngineerAssigned(phone: string, customerName: string, engineerName: string, engineerPhone: string, ticketId: string): Promise<boolean> {
    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: "onsite_engineer_assigned",
                language: "en",
                components: [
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
    expectedVisitAt?: string | null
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

export async function notifyDirectStockBill(phone: string, customerName: string, billNumber: string, invoiceUrl: string): Promise<boolean> {
    const templateName = process.env.CHATMITRA_DIRECT_STOCK_BILL_TEMPLATE || "direct_stock_bill_20260603002503";

    return await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            kind: "template",
            template: {
                name: templateName,
                language: "en_US",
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
                            { type: "text", text: billNumber }
                        ]
                    }
                ]
            }
        }]
    });
}
