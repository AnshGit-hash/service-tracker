import { isSingleFirm } from "@/lib/edition";
import { connectToDatabase } from "@/lib/mongodb";

export type WhatsAppProvider = "meta" | "chatmitra";

const SETTINGS_DOC_ID = "whatsapp";
const DEFAULT_PROVIDER: WhatsAppProvider = "meta";

let cachedProvider: WhatsAppProvider | null = null;
let cacheExpiresAt = 0;
const CACHE_TTL_MS = 30_000;

/** Which WhatsApp API the platform currently sends through. Cached briefly so every
 *  outbound message doesn't need its own DB round trip; a change from the master admin
 *  dashboard takes effect within CACHE_TTL_MS. */
export async function getWhatsAppProvider(): Promise<WhatsAppProvider> {
    // A single-firm install has no provider switch: the firm's own Cloud API number is the only route.
    if (isSingleFirm()) return "meta";
    if (cachedProvider && Date.now() < cacheExpiresAt) {
        return cachedProvider;
    }
    const { db } = await connectToDatabase();
    const doc = await db.collection("systemSettings").findOne({ _id: SETTINGS_DOC_ID as any });
    const provider: WhatsAppProvider = doc?.provider === "chatmitra" ? "chatmitra" : DEFAULT_PROVIDER;
    cachedProvider = provider;
    cacheExpiresAt = Date.now() + CACHE_TTL_MS;
    return provider;
}

export async function setWhatsAppProvider(provider: WhatsAppProvider): Promise<void> {
    const { db } = await connectToDatabase();
    await db.collection("systemSettings").updateOne(
        { _id: SETTINGS_DOC_ID as any },
        { $set: { provider, updatedAt: new Date() } },
        { upsert: true }
    );
    cachedProvider = provider;
    cacheExpiresAt = Date.now() + CACHE_TTL_MS;
}
