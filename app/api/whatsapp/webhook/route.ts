import { createHmac, timingSafeEqual } from "crypto";
import { type NextRequest, NextResponse } from "next/server";
import { processWebhookPayload } from "@/lib/services/whatsappInbox.service";

// Public endpoint Meta calls for the WhatsApp Cloud API webhook (messages +
// delivery statuses). Configure it in the Meta App Dashboard as
//   https://<domain>/api/whatsapp/webhook
// with WHATSAPP_VERIFY_TOKEN as the verify token. Requests are authenticated
// with the X-Hub-Signature-256 HMAC (WHATSAPP_APP_SECRET), not a login.

function isValidSignature(rawBody: string, signatureHeader: string | null) {
    const appSecret = process.env.WHATSAPP_APP_SECRET;
    if (!appSecret) {
        if (process.env.NODE_ENV === "production") {
            console.error("WHATSAPP_APP_SECRET is not set — rejecting WhatsApp webhook call.");
            return false;
        }
        console.warn("WHATSAPP_APP_SECRET not set — skipping WhatsApp webhook signature check (development only).");
        return true;
    }
    if (!signatureHeader?.startsWith("sha256=")) return false;

    const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"), "hex");
    const provided = Buffer.from(signatureHeader.slice("sha256=".length), "hex");
    return expected.length === provided.length && timingSafeEqual(expected, provided);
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
    if (!isValidSignature(rawBody, request.headers.get("x-hub-signature-256"))) {
        return new NextResponse("Invalid signature", { status: 401 });
    }

    let payload: any;
    try {
        payload = JSON.parse(rawBody);
    } catch {
        return new NextResponse("Bad request", { status: 400 });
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
