import { createHmac, timingSafeEqual } from "crypto";
import { type NextRequest, NextResponse } from "next/server";
import { processWebhookPayload, recordWebhookCall } from "@/lib/services/whatsappInbox.service";

// Public endpoint Meta calls for the WhatsApp Cloud API webhook (messages +
// delivery statuses). Configure it in the Meta App Dashboard as
//   https://<domain>/api/whatsapp/webhook
// with WHATSAPP_VERIFY_TOKEN as the verify token. Requests are authenticated
// with the X-Hub-Signature-256 HMAC (WHATSAPP_APP_SECRET), not a login.

/** Returns null when the request is genuine, otherwise why it was rejected. */
function signatureProblem(rawBody: string, signatureHeader: string | null): string | null {
    const appSecret = process.env.WHATSAPP_APP_SECRET;
    if (!appSecret) {
        if (process.env.NODE_ENV === "production") {
            console.error("WHATSAPP_APP_SECRET is not set — rejecting WhatsApp webhook call.");
            return "WHATSAPP_APP_SECRET is not set on the server";
        }
        console.warn("WHATSAPP_APP_SECRET not set — skipping WhatsApp webhook signature check (development only).");
        return null;
    }
    if (!signatureHeader?.startsWith("sha256=")) return "Request had no X-Hub-Signature-256 header";

    const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"), "hex");
    const provided = Buffer.from(signatureHeader.slice("sha256=".length), "hex");
    const ok = expected.length === provided.length && timingSafeEqual(expected, provided);
    return ok ? null : "Signature didn't match WHATSAPP_APP_SECRET (check it is this Meta app's App Secret)";
}

// Meta calls this once when the webhook is saved in the App Dashboard.
export async function GET(request: NextRequest) {
    const { searchParams } = new URL(request.url);
    const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
    if (verifyToken && searchParams.get("hub.mode") === "subscribe" && searchParams.get("hub.verify_token") === verifyToken) {
        return new NextResponse(searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(request: NextRequest) {
    // The HMAC is over the exact bytes Meta sent, so read the raw text first.
    const rawBody = await request.text();
    const problem = signatureProblem(rawBody, request.headers.get("x-hub-signature-256"));
    if (problem) {
        console.error(`Rejected WhatsApp webhook call: ${problem}`);
        await recordWebhookCall("rejected", problem);
        return new NextResponse("Invalid signature", { status: 401 });
    }

    let payload: any;
    try {
        payload = JSON.parse(rawBody);
    } catch {
        return new NextResponse("Bad request", { status: 400 });
    }

    await recordWebhookCall("ok");
    try {
        await processWebhookPayload(payload);
    } catch (error) {
        // Still acknowledge: a non-200 makes Meta retry for days. Inserts are
        // idempotent on wamid, so a retry after a fix would be harmless anyway.
        console.error("Failed to store WhatsApp webhook payload:", error);
    }
    return NextResponse.json({ status: "ok" });
}
