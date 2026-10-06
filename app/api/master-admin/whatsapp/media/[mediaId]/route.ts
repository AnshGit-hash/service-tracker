import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { GRAPH_API_VERSION, GRAPH_BASE_URL } from "@/lib/services/whatsappInbox.service";

// Streams a customer-sent attachment from Meta. Meta keeps incoming media for
// a limited time, so very old attachments may no longer be downloadable.
const getHandler = async (_request: NextRequest, _token: any, { params }: { params: { mediaId: string } }) => {
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    if (!token) return NextResponse.json({ error: "WhatsApp is not configured." }, { status: 503 });
    if (!/^\d+$/.test(params.mediaId)) return NextResponse.json({ error: "Invalid media id" }, { status: 400 });
    try {
        const meta = await fetch(`${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${params.mediaId}`, { headers: { Authorization: `Bearer ${token}` } });
        const info = await meta.json();
        if (!meta.ok || !info.url) return NextResponse.json({ error: "This attachment is no longer available on WhatsApp." }, { status: 404 });

        const file = await fetch(info.url, { headers: { Authorization: `Bearer ${token}` } });
        if (!file.ok) return NextResponse.json({ error: "Could not download the attachment." }, { status: 502 });
        return new NextResponse(file.body, {
            headers: {
                "Content-Type": info.mime_type || file.headers.get("content-type") || "application/octet-stream",
                "Cache-Control": "private, max-age=3600",
            },
        });
    } catch (err) {
        console.error("Error proxying WhatsApp media:", err);
        return NextResponse.json({ error: "Could not download the attachment." }, { status: 502 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
