// lib/license/recovery-notice.ts
// After a recovery token resets the owner's credentials, the install tells the OLD owner contact by every channel that is set up
// (WhatsApp, e-mail), with the time and the license id (docs/ARCHITECTURE.md P2.10.7, review H1). Best effort: a channel that
// fails never undoes the recovery, and nothing here throws or logs a contact or a secret.

import { getEmailConfig, sendEmail } from "@/lib/integrations/email";
import { canSendWithConfig, getWhatsAppConfig } from "@/lib/integrations/whatsapp-config";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";

export interface OldOwnerContact {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
}

export type NoticeChannel = "whatsapp" | "email";

function noticeText(lid: string, at: Date): string {
    return `The owner sign-in of your SmartCare server was reset with a recovery token (license ${lid}) on ${at.toISOString()}. If you did not ask for this, contact your provider and check your server now.`;
}

/** Sends the notice to the old contact. Returns the channels that accepted it. */
export async function notifyOwnerOfRecovery(contact: OldOwnerContact, lid: string, at: Date): Promise<NoticeChannel[]> {
    const sent: NoticeChannel[] = [];
    const text = noticeText(lid, at);
    try {
        if (contact.phone && canSendWithConfig(await getWhatsAppConfig())) {
            const ok = await sendWhatsAppMessage({
                recipient_mobile_number: contact.phone,
                customer_name: contact.name || "Owner",
                messages: [{ kind: "raw", payload: { type: "text", text: { body: text } } }],
            });
            if (ok) sent.push("whatsapp");
        }
    } catch {
        // best effort
    }
    try {
        if (contact.email && (await getEmailConfig()) && (await sendEmail({ to: contact.email, subject: "Your SmartCare owner sign-in was reset", text }))) sent.push("email");
    } catch {
        // best effort
    }
    return sent;
}
