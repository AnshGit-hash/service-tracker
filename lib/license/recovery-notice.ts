// lib/license/recovery-notice.ts
// After a recovery token resets the owner's credentials, the install tells the OLD owner contact by every channel that is set up
// (docs/ARCHITECTURE.md P2.10.7, review H1): a WhatsApp template (free text is not delivered outside the 24 h window, so the
// firm must have the `recovery_notice` template approved; see the template map) and e-mail. A channel that is not set up, or whose
// send fails, is recorded as such and never undoes the recovery. "accepted" means the provider took the message, not that it was
// delivered. Nothing here throws or logs a contact or a secret.

import { getEmailConfig, sendEmail } from "@/lib/integrations/email";
import { canSendWithConfig, getWhatsAppConfig } from "@/lib/integrations/whatsapp-config";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";

export interface OldOwnerContact {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
}

export type NoticeChannel = "whatsapp" | "email";
export type NoticeOutcome = "accepted" | "failed" | "not-configured";
export interface NoticeResult {
    channel: NoticeChannel;
    outcome: NoticeOutcome;
}

const utcStamp = (at: Date) => `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;

function noticeText(lid: string, at: Date): string {
    return `The owner sign-in of your SmartCare server was reset with a recovery token (license ${lid}) on ${utcStamp(at)}. If you did not ask for this, contact your provider and check your server now.`;
}

async function viaWhatsApp(contact: OldOwnerContact, lid: string, at: Date): Promise<NoticeOutcome> {
    try {
        if (!contact.phone || !canSendWithConfig(await getWhatsAppConfig())) return "not-configured";
        const accepted = await sendWhatsAppMessage({
            recipient_mobile_number: contact.phone,
            customer_name: contact.name || "Owner",
            messages: [
                {
                    kind: "template",
                    template: {
                        name: "recovery_notice",
                        language: "en",
                        components: [{ type: "body", parameters: [{ type: "text", text: utcStamp(at) }, { type: "text", text: lid }] }],
                    },
                },
            ],
        });
        return accepted ? "accepted" : "failed";
    } catch {
        return "failed";
    }
}

async function viaEmail(contact: OldOwnerContact, lid: string, at: Date): Promise<NoticeOutcome> {
    try {
        if (!contact.email || !(await getEmailConfig())) return "not-configured";
        return (await sendEmail({ to: contact.email, subject: "Your SmartCare owner sign-in was reset", text: noticeText(lid, at) })) ? "accepted" : "failed";
    } catch {
        return "failed";
    }
}

/** Sends the notice to the old contact on every channel. Returns what each channel did. */
export async function notifyOwnerOfRecovery(contact: OldOwnerContact, lid: string, at: Date): Promise<NoticeResult[]> {
    const [whatsapp, email] = await Promise.all([viaWhatsApp(contact, lid, at), viaEmail(contact, lid, at)]);
    return [
        { channel: "whatsapp", outcome: whatsapp },
        { channel: "email", outcome: email },
    ];
}
