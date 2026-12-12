import { createHmac, timingSafeEqual } from "crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getWhatsAppConfig } from "@/lib/integrations/whatsapp-config";
import { singleFirmAcceptsWhatsApp } from "@/lib/handlers/single-firm-gate";
import { getClientIp } from "@/lib/security/client-ip";
import {
    describeWebhookRequest, processWebhookPayload, recordWebhookOk, recordWebhookRejection, type WebhookRejectCode,
} from "@/lib/services/whatsappInbox.service";

// Public endpoint Meta calls for the WhatsApp Cloud API webhook (messages +
// delivery statuses). Configure it in the Meta App Dashboard as
//   https://<domain>/api/whatsapp/webhook
// with the verify token and app secret of this install (installSettings in single-firm, else
// WHATSAPP_VERIFY_TOKEN / WHATSAPP_APP_SECRET). Requests are authenticated with the
// X-Hub-Signature-256 HMAC, not a login.

interface SignatureProblem { code: WebhookRejectCode; reason: string }

/** Returns null when the request is genuine, otherwise why it was rejected. */
function signatureProblem(appSecret: string | null, rawBody: string, signatureHeader: string | null): SignatureProblem | null {
    if (!appSecret) {
        if (process.env.NODE_ENV === "production") {
            console.error("WHATSAPP_APP_SECRET is not set — rejecting WhatsApp webhook call.");
            return { code: "no_secret", reason: "WHATSAPP_APP_SECRET is not set on the server" };
        }
        console.warn("WHATSAPP_APP_SECRET not set — skipping WhatsApp webhook signature check (development only).");
        return null;
    }
    if (!signatureHeader?.startsWith("sha256=")) return { code: "no_signature", reason: "Request had no X-Hub-Signature-256 header" };

    const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"), "hex");
    const provided = Buffer.from(signatureHeader.slice("sha256=".length), "hex");
    const ok = expected.length === provided.length && timingSafeEqual(expected, provided);
    return ok ? null : { code: "bad_signature", reason: "Signature didn't match WHATSAPP_APP_SECRET" };
}

// Meta calls this once when the webhook is saved in the App Dashboard.
export async function GET(request: NextRequest) {
    const { searchParams } = new URL(request.url);
    const { verifyToken } = await getWhatsAppConfig();
    if (verifyToken && searchParams.get("hub.mode") === "subscribe" && searchParams.get("hub.verify_token") === verifyToken) {
        return new NextResponse(searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(request: NextRequest) {
    // The HMAC is over the exact bytes Meta sent, so read the raw text first.
    const rawBody = await request.text();
    const { appSecret } = await getWhatsAppConfig();
    const problem = signatureProblem(appSecret, rawBody, request.headers.get("x-hub-signature-256"));
    if (problem) {
        console.error(`Rejected WhatsApp webhook call: ${problem.reason}`);
        await recordWebhookRejection({ ...problem, ...describeWebhookRequest(request, rawBody, getClientIp(request)) });
        return new NextResponse("Invalid signature", { status: 401 });
    }

    let payload: any;
    try {
        payload = JSON.parse(rawBody);
    } catch {
        return new NextResponse("Bad request", { status: 400 });
    }

    await recordWebhookOk();
    // Single-firm: store nothing until setup is complete and the license is active with the WhatsApp module. Still 200, so Meta does not retry.
    const accepted = await singleFirmAcceptsWhatsApp();
    if (!accepted.ok) {
        console.warn(`[whatsapp] webhook payload dropped: ${accepted.reason}`);
        return NextResponse.json({ status: "ignored" });
    }
    try {
        await processWebhookPayload(payload);
    } catch (error) {
        // Still acknowledge: a non-200 makes Meta retry for days. Inserts are
        // idempotent on wamid, so a retry after a fix would be harmless anyway.
        console.error("Failed to store WhatsApp webhook payload:", error);
    }
    return NextResponse.json({ status: "ok" });
}
