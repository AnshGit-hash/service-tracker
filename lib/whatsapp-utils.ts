export async function sendWhatsAppMessage(payload: any) {
    try {
        let phoneNumber = String(payload.phoneNumber).replace(/\D/g, '');
        if (phoneNumber.length === 10) {
            phoneNumber = '91' + phoneNumber;
        }
        payload.phoneNumber = phoneNumber;
        
        // Use an environment variable for the token for better security
        const authToken = process.env.CHATMITRA_AUTH_TOKEN || "5a97802f1aa1d4a8aa6cce73bd426d29:94f42d60981ddb85d89cb7da408371679df8c677a3d361418a86b4a6a44359dfd0ea4a4ae5c670ac67e7177242b78cbf85f06323b3515b418bbc15cc9852e5ef42162d991ce440eaed52818b2b77ab88c63d351924398cad8b571e145ab28d302ea6dc281fb5807adc2940366434e9e76aae8790f5bb63008ce220c817c825f0881f81ccefe7da933da333076748160684492dca5d6a322e460ded330a44f7635976fcff7b49618f76861898250e811969279e53729b40fc09df8406517d6a4a";
        if (!authToken) {
            console.error("CHATMITRA_AUTH_TOKEN is not set in environment variables. Cannot send WhatsApp message.");
            return;
        }

        const response = await fetch("https://backend.chatmitra.com/api/client/send_template", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${authToken}`
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errorBody = await response.text();
            console.error(`Failed to send WhatsApp message. Status: ${response.status}. Body: ${errorBody}`);
        } else {
            console.log(`WhatsApp message sent successfully for template: ${payload.templateName}`);
        }

    } catch (error) {
        console.error("An exception occurred while trying to send a WhatsApp message:", error);
    }
}
