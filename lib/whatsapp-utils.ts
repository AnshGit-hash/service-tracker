export async function sendWhatsAppMessage(payload: any) {
    try {
        // 1. SECURITY: Strict check for environment variable (Hardcoded token removed)
        // Make sure CHATMITRA_AUTH_TOKEN is defined in your .env file
        const authToken = process.env.CHATMITRA_AUTH_TOKEN;
        if (!authToken) {
            console.error("CHATMITRA_AUTH_TOKEN is not set in environment variables. Cannot send WhatsApp message.");
            return;
        }

        // 2. DATA PREPARATION: Handle Phone Number
        // We accept either the old 'phoneNumber' or new 'recipient_mobile_number'
        const rawPhone = String(payload.phoneNumber || payload.recipient_mobile_number || '').trim();
        
        // Clean phone number according to new docs:
        // Step A: Remove all non-digits
        let cleanPhone = rawPhone.replace(/\D/g, '');

        // Step B: Remove leading '0' if present (Required by new docs)
        if (cleanPhone.startsWith('0')) {
            cleanPhone = cleanPhone.substring(1);
        }

        // Step C: Add '91' if length is exactly 10 (Default to India)
        if (cleanPhone.length === 10) {
            cleanPhone = '91' + cleanPhone;
        }

        // 3. CONSTRUCT API BODY
        // Create a new object to match the new API structure
        const apiBody = {
            ...payload, // Copy existing payload data (messages, template params, etc.)
            recipient_mobile_number: cleanPhone
        };

        // Remove the old 'phoneNumber' key so it doesn't cause a "Bad Request"
        delete apiBody.phoneNumber;

        // 4. API REQUEST
        const response = await fetch("https://backend.chatmitra.com/developer/api/send_message", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${authToken}`
            },
            body: JSON.stringify(apiBody)
        });

        // 5. RESPONSE HANDLING
        if (!response.ok) {
            const errorBody = await response.text();
            console.error(`Failed to send WhatsApp message. Status: ${response.status}. Body: ${errorBody}`);
        } else {
            // Success: Parse JSON to get the Job ID
            const responseData = await response.json();
            
            // Try to identify the message type for logging (Template name or just "Text")
            // New API structure puts templates inside 'messages' array
            let messageType = "Text/Raw";
            if (payload.templateName) messageType = payload.templateName; // Legacy support
            else if (payload.messages && payload.messages[0]?.template) messageType = payload.messages[0].template.name;

            console.log(`WhatsApp message sent successfully. Type: ${messageType}, JobID: ${responseData.jobId}`);
        }

    } catch (error) {
        console.error("An exception occurred while trying to send a WhatsApp message:", error);
    }
}