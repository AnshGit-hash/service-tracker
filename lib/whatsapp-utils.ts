export async function sendWhatsAppMessage(payload: any) {
    try {
        const authToken = process.env.CHATMITRA_AUTH_TOKEN;
        if (!authToken) {
            console.error("CHATMITRA_AUTH_TOKEN is not set in environment variables. Cannot send WhatsApp message.");
            return;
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
        } else {
            const responseData = await response.json();
            
            let messageType = "Text/Raw";
            if (payload.templateName) messageType = payload.templateName;
            else if (payload.messages && payload.messages[0]?.template) messageType = payload.messages[0].template.name;

            console.log(`WhatsApp message sent successfully. Type: ${messageType}, JobID: ${responseData.jobId}`);
        }

    } catch (error) {
        console.error("An exception occurred while trying to send a WhatsApp message:", error);
    }
}

export async function notifyOnSiteCreation(phone: string, customerName: string, ticketId: string) {
    await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            type: "template",
            template: {
                name: "onsite_request_created",
                language: { code: "en" },
                components: [
                    { type: "body", parameters: [ { type: "text", text: customerName }, { type: "text", text: ticketId } ] }
                ]
            }
        }]
    });
}

export async function notifyEngineerAssigned(phone: string, customerName: string, engineerName: string, engineerPhone: string, ticketId: string) {
    await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            type: "template",
            template: {
                name: "onsite_engineer_assigned",
                language: { code: "en" },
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

export async function notifyOnSiteOtp(phone: string, customerName: string, otp: string, ticketId: string) {
    await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        messages: [{
            type: "template",
            template: {
                name: "onsite_closure_otp",
                language: { code: "en" },
                components: [
                    { type: "body", parameters: [ 
                        { type: "text", text: customerName }, 
                        { type: "text", text: otp },
                        { type: "text", text: ticketId }
                    ] }
                ]
            }
        }]
    });
}