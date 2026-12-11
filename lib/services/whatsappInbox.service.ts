import { ObjectId, type Db } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { localPhoneDigits, phoneMatchFilter } from "@/lib/utils/phone";
import { isFirmAdminRole } from "@/lib/auth/roles";
import { getWhatsAppConfig } from "@/lib/integrations/whatsapp-config";

// Master-admin WhatsApp inbox: every message SmartCare sends (automatic
// notifications and templates sent from the inbox) and every message customers
// send to our number, kept in two collections:
//   whatsapp_messages — one document per message, keyed by Meta's wamid
//   whatsapp_contacts — one document per WhatsApp number (conversation list)
//
// Meta's webhooks never echo the content of messages we send, so outgoing
// messages are recorded at send time (rendered text + wamid) and status
// webhooks (sent / delivered / read / failed) update that record later.

export type WaDirection = "in" | "out";
export type WaStatus = "pending" | "sent" | "delivered" | "read" | "failed" | "received";
export type WaContactKind = "firm" | "customer" | "staff" | "service_center" | "unknown";

export interface WaContactMatch {
    kind: WaContactKind;
    name: string | null;
    /** Second line in the UI, e.g. "Customer of ABC Traders" or "Firm admin". */
    detail: string | null;
    firmId: string | null;
    refId: string | null;
}

export interface WaMessageDoc {
    _id?: ObjectId;
    waId: string;
    direction: WaDirection;
    type: string;
    body: string;
    wamid: string | null;
    status: WaStatus;
    source: "system" | "inbox" | "webhook" | "external";
    templateName?: string | null;
    templateLanguage?: string | null;
    templateCategory?: string | null;
    templateHeader?: string | null;
    templateFooter?: string | null;
    templateButtons?: string[];
    attachment?: { kind: string; filename?: string | null; link?: string | null; mediaId?: string | null; mimeType?: string | null } | null;
    contextWamid?: string | null;
    reaction?: string | null;
    error?: string | null;
    sentBy?: { id: string; name: string } | null;
    redacted?: boolean;
    createdAt: Date;
    updatedAt: Date;
    statusAt?: Partial<Record<WaStatus, Date>>;
}

const MESSAGES = "whatsapp_messages";
const CONTACTS = "whatsapp_contacts";
const META = "whatsapp_meta";
const MATCH_TTL_MS = 24 * 60 * 60 * 1000;
export const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

// Templates whose parameter values are masked before storage. Empty by default,
// so master admins see OTP codes; list template names here to hide them.
const REDACTED_TEMPLATES = new Set(
    (process.env.WHATSAPP_REDACTED_TEMPLATES || "").split(",").map((s) => s.trim()).filter(Boolean)
);
const REDACTED_VALUE = "••••••";

export const GRAPH_BASE_URL = (process.env.WHATSAPP_GRAPH_BASE_URL || "https://graph.facebook.com").replace(/\/$/, "");
export const GRAPH_API_VERSION = process.env.WHATSAPP_API_VERSION || "v23.0";

/** Digits-only WhatsApp id (Meta's wa_id format), defaulting 10-digit numbers to India. */
export function normalizeWaId(phone: string | null | undefined): string {
    let digits = String(phone ?? "").replace(/\D/g, "");
    if (digits.startsWith("0")) digits = digits.substring(1);
    if (digits.length === 10) digits = "91" + digits;
    return digits;
}

let indexesReady: Promise<void> | null = null;
async function ensureIndexes(db: Db) {
    if (!indexesReady) {
        indexesReady = (async () => {
            await db.collection(MESSAGES).createIndex({ waId: 1, createdAt: -1 });
            await db.collection(MESSAGES).createIndex({ wamid: 1 }, { unique: true, partialFilterExpression: { wamid: { $type: "string" } } });
            await db.collection(CONTACTS).createIndex({ waId: 1 }, { unique: true });
            await db.collection(CONTACTS).createIndex({ lastMessageAt: -1 });
        })().catch((err) => {
            indexesReady = null;
            console.error("Could not ensure WhatsApp inbox indexes:", err);
        });
    }
    await indexesReady;
}

async function getDb() {
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    return db;
}

// ---------------------------------------------------------------------------
// Template definitions (needed to show a sent template's full text)
// ---------------------------------------------------------------------------

export interface WaTemplateDef {
    id?: string;
    name: string;
    language: string;
    status: string;
    category: string;
    parameter_format?: string;
    components: any[];
}

let templateCache: { at: number; templates: WaTemplateDef[] } | null = null;

/** Forget the cached template list (the account it came from changed). */
export function resetTemplateCache(): void {
    templateCache = null;
}
const TEMPLATE_TTL_MS = 10 * 60 * 1000;

export async function listTemplateDefinitions(force = false): Promise<WaTemplateDef[]> {
    const { businessAccountId: wabaId, accessToken: token } = await getWhatsAppConfig();
    if (!wabaId || !token) return [];
    if (!force && templateCache && Date.now() - templateCache.at < TEMPLATE_TTL_MS) return templateCache.templates;

    const templates: WaTemplateDef[] = [];
    let url: string | null = `${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${wabaId}/message_templates?fields=id,name,language,status,category,parameter_format,components&limit=200`;
    try {
        for (let page = 0; url && page < 10; page++) {
            const res: Response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
            const data = await res.json();
            if (!res.ok) {
                console.error(`Could not list WhatsApp templates. Status ${res.status}: ${JSON.stringify(data)}`);
                break;
            }
            for (const t of data.data ?? []) {
                templates.push({ id: t.id, name: t.name, language: t.language, status: t.status, category: t.category, parameter_format: t.parameter_format, components: t.components ?? [] });
            }
            url = data.paging?.next ?? null;
        }
    } catch (err) {
        console.error("Could not list WhatsApp templates:", err);
    }
    if (templates.length) templateCache = { at: Date.now(), templates };
    return templates.length ? templates : templateCache?.templates ?? [];
}

function fillPlaceholders(text: string, params: any[]): string {
    if (!text) return text;
    const byName = new Map<string, string>();
    for (const p of params) if (p?.parameter_name) byName.set(String(p.parameter_name), paramText(p));
    return text.replace(/\{\{\s*([\w]+)\s*\}\}/g, (match, key) => {
        if (/^\d+$/.test(key)) {
            const p = params[Number(key) - 1];
            return p !== undefined ? paramText(p) : match;
        }
        return byName.get(key) ?? match;
    });
}

function paramText(p: any): string {
    if (p == null) return "";
    if (p.type === "text") return String(p.text ?? "");
    if (p.type === "currency") return String(p.currency?.fallback_value ?? "");
    if (p.type === "date_time") return String(p.date_time?.fallback_value ?? "");
    if (p.type === "document") return p.document?.filename ?? "[document]";
    if (p.type === "image") return "[image]";
    if (p.type === "video") return "[video]";
    return String(p.text ?? "");
}

function redactComponents(components: any[]): any[] {
    return components.map((c) => ({
        ...c,
        parameters: (c.parameters ?? []).map((p: any) => (p?.type === "text" ? { ...p, text: REDACTED_VALUE } : p)),
    }));
}

/**
 * Turns a template send (name + the components/parameters we sent) into the
 * text the recipient actually saw, using the template definition from the WABA.
 * Falls back to a parameter summary when the definition isn't available.
 */
export async function renderTemplate(name: string, language: string, sentComponents: any[] = []) {
    const redacted = REDACTED_TEMPLATES.has(name);
    const components = redacted ? redactComponents(sentComponents) : sentComponents;
    const find = (type: string) => components.find((c: any) => String(c.type).toLowerCase() === type)?.parameters ?? [];
    const headerParams = find("header");
    const bodyParams = find("body");

    let attachment: WaMessageDoc["attachment"] = null;
    const mediaParam = headerParams.find((p: any) => ["document", "image", "video"].includes(p?.type));
    if (mediaParam) {
        const media = mediaParam[mediaParam.type] ?? {};
        attachment = { kind: mediaParam.type, filename: media.filename ?? null, link: media.link ?? null, mediaId: media.id ?? null };
    }

    const templates = await listTemplateDefinitions();
    const def =
        templates.find((t) => t.name === name && t.language === language) ??
        templates.find((t) => t.name === name && t.language.split("_")[0] === language.split("_")[0]) ??
        templates.find((t) => t.name === name);

    if (!def) {
        const values = bodyParams.map(paramText).filter(Boolean);
        return {
            body: values.length ? values.join(" · ") : `Template “${name}”`,
            header: headerParams.length && !mediaParam ? headerParams.map(paramText).join(" ") : null,
            footer: null,
            buttons: [] as string[],
            category: null as string | null,
            attachment,
            redacted,
            rendered: false,
        };
    }

    const defPart = (type: string) => def.components.find((c: any) => String(c.type).toUpperCase() === type);
    const headerDef = defPart("HEADER");
    const header = headerDef?.format === "TEXT" ? fillPlaceholders(headerDef.text ?? "", headerParams) : null;
    if (!attachment && headerDef && ["DOCUMENT", "IMAGE", "VIDEO"].includes(headerDef.format)) {
        attachment = { kind: String(headerDef.format).toLowerCase(), filename: null, link: null };
    }
    const buttons: string[] = (defPart("BUTTONS")?.buttons ?? []).map((b: any) => String(b.text ?? "")).filter(Boolean);

    return {
        body: fillPlaceholders(defPart("BODY")?.text ?? "", bodyParams) || `Template “${name}”`,
        header,
        footer: defPart("FOOTER")?.text ?? null,
        buttons,
        category: def.category ?? null,
        attachment,
        redacted,
        rendered: true,
    };
}

// ---------------------------------------------------------------------------
// Matching numbers to SmartCare records
// ---------------------------------------------------------------------------

/** Finds who a WhatsApp number belongs to in SmartCare: firm, customer, staff or service center. */
export async function matchPhone(db: Db, waId: string): Promise<WaContactMatch> {
    const unknown: WaContactMatch = { kind: "unknown", name: null, detail: null, firmId: null, refId: null };
    const local = localPhoneDigits(waId);
    if (local.length < 7) return unknown;
    const filter = phoneMatchFilter(local);

    const firmName = async (firmId: any) => {
        if (!firmId) return null;
        try {
            const firm = await db.collection("firms").findOne({ _id: new ObjectId(String(firmId)) }, { projection: { name: 1 } });
            return firm?.name ?? null;
        } catch {
            return null;
        }
    };

    const [users, firm, contact, serviceContact] = await Promise.all([
        db.collection("users").find(filter, { projection: { name: 1, role: 1, firmId: 1 } }).limit(5).toArray(),
        db.collection("firms").findOne(filter, { projection: { name: 1 } }),
        db.collection("contacts").findOne(filter, { projection: { name: 1, firmId: 1, type: 1 } }),
        db.collection("service_contacts").findOne(filter, { projection: { name: 1, firmId: 1 } }),
    ]);

    const byRole = (role: string) => users.find((u) => u.role === role);

    const admin = users.find((u) => isFirmAdminRole(u.role));
    if (admin) {
        const fname = await firmName(admin.firmId);
        return { kind: "firm", name: fname ?? admin.name, detail: fname ? `Firm admin · ${admin.name}` : "Firm admin", firmId: admin.firmId ? String(admin.firmId) : null, refId: String(admin._id) };
    }
    if (firm) return { kind: "firm", name: firm.name, detail: "Firm", firmId: String(firm._id), refId: String(firm._id) };

    const customer = byRole("customer");
    if (customer) return { kind: "customer", name: customer.name, detail: "Registered customer", firmId: null, refId: String(customer._id) };

    if (contact) {
        const fname = await firmName(contact.firmId);
        const label = contact.type === "dealer" ? "Dealer" : "Customer";
        return { kind: "customer", name: contact.name, detail: fname ? `${label} of ${fname}` : label, firmId: contact.firmId ? String(contact.firmId) : null, refId: String(contact._id) };
    }

    const center = byRole("service-center");
    if (center) return { kind: "service_center", name: center.name, detail: "Service center", firmId: center.firmId ? String(center.firmId) : null, refId: String(center._id) };
    if (serviceContact) {
        const fname = await firmName(serviceContact.firmId);
        return { kind: "service_center", name: serviceContact.name, detail: fname ? `Service center of ${fname}` : "Service center", firmId: serviceContact.firmId ? String(serviceContact.firmId) : null, refId: String(serviceContact._id) };
    }

    const staff = users.find((u) => ["employee", "engineer", "branchManager", "masterAdmin"].includes(u.role));
    if (staff) {
        const fname = await firmName(staff.firmId);
        const roleLabel = staff.role === "branchManager" ? "Branch manager" : staff.role === "masterAdmin" ? "Master admin" : staff.role === "engineer" ? "Engineer" : "Employee";
        return { kind: "staff", name: staff.name, detail: fname ? `${roleLabel} · ${fname}` : roleLabel, firmId: staff.firmId ? String(staff.firmId) : null, refId: String(staff._id) };
    }

    return unknown;
}

async function refreshMatch(db: Db, waId: string) {
    try {
        const match = await matchPhone(db, waId);
        await db.collection(CONTACTS).updateOne({ waId }, { $set: { match, matchedAt: new Date() } });
        return match;
    } catch (err) {
        console.error(`Could not match WhatsApp number ${waId}:`, err);
        return null;
    }
}

async function touchContact(db: Db, waId: string, msg: { direction: WaDirection; body: string; at: Date; profileName?: string | null }) {
    const preview = msg.body.length > 140 ? msg.body.slice(0, 140) + "…" : msg.body;
    const set: Record<string, unknown> = {
        lastMessageAt: msg.at,
        lastMessagePreview: preview,
        lastDirection: msg.direction,
        updatedAt: new Date(),
    };
    if (msg.profileName) set.profileName = msg.profileName;
    if (msg.direction === "in") set.lastInboundAt = msg.at;

    const res = await db.collection(CONTACTS).findOneAndUpdate(
        { waId },
        {
            $set: set,
            $setOnInsert: { waId, createdAt: new Date() },
            $inc: { unreadCount: msg.direction === "in" ? 1 : 0 },
        },
        { upsert: true, returnDocument: "after" }
    );
    const doc: any = res && "value" in (res as any) ? (res as any).value : res;
    if (!doc?.matchedAt || Date.now() - new Date(doc.matchedAt).getTime() > MATCH_TTL_MS) {
        await refreshMatch(db, waId);
    }
}

// ---------------------------------------------------------------------------
// Recording messages
// ---------------------------------------------------------------------------

export interface OutgoingRecord {
    to: string;
    apiBody: Record<string, any>;
    wamid: string | null;
    ok: boolean;
    error?: string | null;
    source: "system" | "inbox";
    sentBy?: { id: string; name: string } | null;
}

/** Saves a message we just sent (or tried to send). Never throws — sending must not fail because of the inbox. */
export async function recordOutgoingMessage(rec: OutgoingRecord): Promise<void> {
    try {
        const db = await getDb();
        const waId = normalizeWaId(rec.to);
        const now = new Date();
        const type = String(rec.apiBody.type ?? "text");

        const doc: WaMessageDoc = {
            waId,
            direction: "out",
            type,
            body: "",
            wamid: rec.wamid,
            status: rec.ok ? "sent" : "failed",
            source: rec.source,
            error: rec.ok ? null : rec.error ?? "Send failed",
            sentBy: rec.sentBy ?? null,
            contextWamid: rec.apiBody.context?.message_id ?? null,
            // Explicit defaults so an upsert onto a status-only placeholder leaves no stale fields.
            templateName: null,
            templateLanguage: null,
            templateCategory: null,
            templateHeader: null,
            templateFooter: null,
            templateButtons: [],
            attachment: null,
            redacted: false,
            createdAt: now,
            updatedAt: now,
            statusAt: { [rec.ok ? "sent" : "failed"]: now },
        };

        if (type === "template") {
            const t = rec.apiBody.template ?? {};
            const language = String(t.language?.code ?? "en");
            const r = await renderTemplate(String(t.name), language, t.components ?? []);
            Object.assign(doc, {
                body: r.body,
                templateName: t.name,
                templateLanguage: language,
                templateCategory: r.category,
                templateHeader: r.header,
                templateFooter: r.footer,
                templateButtons: r.buttons,
                attachment: r.attachment,
                redacted: r.redacted,
            });
        } else if (type === "text") {
            doc.body = String(rec.apiBody.text?.body ?? "");
        } else if (["document", "image", "video", "audio"].includes(type)) {
            const media = rec.apiBody[type] ?? {};
            doc.body = media.caption ?? `[${type}]`;
            doc.attachment = { kind: type, filename: media.filename ?? null, link: media.link ?? null, mediaId: media.id ?? null };
        } else {
            doc.body = `[${type} message]`;
        }

        if (doc.wamid) {
            // A status webhook can beat us here; keep whatever status it already set.
            const { status, statusAt, ...rest } = doc;
            await db.collection(MESSAGES).updateOne(
                { wamid: doc.wamid },
                { $set: { ...rest, source: rec.source }, $setOnInsert: { status, statusAt } },
                { upsert: true }
            );
        } else {
            await db.collection(MESSAGES).insertOne(doc);
        }
        await touchContact(db, waId, { direction: "out", body: doc.body, at: now });
    } catch (err) {
        console.error("Could not record outgoing WhatsApp message in the inbox:", err);
    }
}

const STATUS_RANK: Record<string, number> = { pending: 0, sent: 1, delivered: 2, read: 3 };

function describeIncoming(message: any): Pick<WaMessageDoc, "body" | "attachment"> {
    const type = message.type;
    if (type === "text") return { body: message.text?.body ?? "", attachment: null };
    if (type === "button") return { body: message.button?.text ?? "[button]", attachment: null };
    if (type === "interactive") {
        const reply = message.interactive?.button_reply ?? message.interactive?.list_reply;
        return { body: reply ? reply.title : "[interactive reply]", attachment: null };
    }
    if (["image", "video", "audio", "document", "sticker"].includes(type)) {
        const media = message[type] ?? {};
        const fallback = type === "audio" ? (media.voice ? "[voice message]" : "[audio]") : type === "document" ? `[document: ${media.filename ?? "file"}]` : `[${type}]`;
        return { body: media.caption ?? fallback, attachment: { kind: type, filename: media.filename ?? null, mediaId: media.id ?? null, mimeType: media.mime_type ?? null } };
    }
    if (type === "location") {
        const l = message.location ?? {};
        const lines = [l.name ? `📍 ${l.name}` : "📍 Location", l.address, typeof l.latitude === "number" ? `https://www.google.com/maps?q=${l.latitude},${l.longitude}` : null];
        return { body: lines.filter(Boolean).join("\n"), attachment: null };
    }
    if (type === "contacts") {
        const cards = (message.contacts ?? []).map((c: any) => `👤 ${c?.name?.formatted_name ?? "Contact"}${c?.phones?.[0]?.phone ? `\n${c.phones[0].phone}` : ""}`);
        return { body: cards.join("\n\n"), attachment: null };
    }
    return { body: `[unsupported message type: ${type}]`, attachment: null };
}

/** Applies a WhatsApp Cloud API webhook payload: incoming messages, reactions and delivery statuses. */
export async function processWebhookPayload(payload: any): Promise<void> {
    const db = await getDb();
    for (const entry of payload?.entry ?? []) {
        for (const change of entry?.changes ?? []) {
            const value = change?.value;
            if (!value) continue;

            const profileNames = new Map<string, string>();
            for (const c of value.contacts ?? []) if (c?.wa_id && c?.profile?.name) profileNames.set(String(c.wa_id), c.profile.name);

            for (const message of value.messages ?? []) {
                if (!message?.from || !message?.id) continue;
                const waId = String(message.from);

                if (message.type === "reaction") {
                    if (message.reaction?.message_id) {
                        await db.collection(MESSAGES).updateOne({ wamid: message.reaction.message_id }, { $set: { reaction: message.reaction.emoji || null, updatedAt: new Date() } });
                    }
                    continue;
                }

                const at = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
                const { body, attachment } = describeIncoming(message);
                const res = await db.collection(MESSAGES).updateOne(
                    { wamid: message.id },
                    {
                        $setOnInsert: {
                            waId,
                            direction: "in",
                            type: message.type,
                            body,
                            attachment,
                            wamid: message.id,
                            status: "received",
                            source: "webhook",
                            contextWamid: message.context?.id ?? null,
                            createdAt: at,
                            updatedAt: new Date(),
                        },
                    },
                    { upsert: true }
                );
                // Meta retries deliveries; only count a message the first time we see it.
                if (res.upsertedCount) await touchContact(db, waId, { direction: "in", body, at, profileName: profileNames.get(waId) });
            }

            for (const status of value.statuses ?? []) {
                if (!status?.id || !status?.status) continue;
                const at = status.timestamp ? new Date(Number(status.timestamp) * 1000) : new Date();
                const next = String(status.status) as WaStatus;
                const existing = await db.collection(MESSAGES).findOne({ wamid: status.id }, { projection: { status: 1 } });

                if (!existing) {
                    // Sent by something other than SmartCare (Meta's dashboard, the old webhook
                    // app…). Its content never reaches us, so keep a placeholder in the thread.
                    if (!status.recipient_id) continue;
                    const waId = String(status.recipient_id);
                    const body = "Message sent outside SmartCare — its content isn't available.";
                    const r = await db.collection(MESSAGES).updateOne(
                        { wamid: status.id },
                        {
                            $setOnInsert: { waId, direction: "out", type: "unknown", body, wamid: status.id, source: "external", createdAt: at },
                            $set: { status: next, [`statusAt.${next}`]: at, updatedAt: new Date(), error: next === "failed" ? describeStatusError(status) : null },
                        },
                        { upsert: true }
                    );
                    if (r.upsertedCount) await touchContact(db, waId, { direction: "out", body, at });
                    continue;
                }

                const current = String(existing.status);
                const advance = next === "failed" || (STATUS_RANK[next] ?? -1) > (STATUS_RANK[current] ?? -1);
                const set: Record<string, unknown> = { [`statusAt.${next}`]: at, updatedAt: new Date() };
                if (advance && current !== "failed") set.status = next;
                if (next === "failed") set.error = describeStatusError(status);
                await db.collection(MESSAGES).updateOne({ wamid: status.id }, { $set: set });
            }
        }
    }
}

function describeStatusError(status: any): string {
    const e = status?.errors?.[0];
    if (!e) return "Delivery failed";
    if (Number(e.code) === 131047) return "Not delivered: the 24-hour reply window was closed. Send a template instead.";
    return [e.title, e.error_data?.details ?? e.message].filter(Boolean).join(": ") + (e.code ? ` (#${e.code})` : "");
}

// ---------------------------------------------------------------------------
// Webhook health (shown in the inbox so a broken Meta webhook is visible)
// ---------------------------------------------------------------------------

export type WebhookRejectCode = "no_signature" | "bad_signature" | "no_secret";

/** What we keep about a rejected call. Never the body, headers or secrets. */
export interface RejectedCall {
    at: Date;
    reason: string;
    code: WebhookRejectCode;
    ip: string;
    userAgent: string;
    contentType: string;
    bodyBytes: number;
    wabaShaped: boolean;
    looksLikeMeta: boolean;
}

const MAX_RECENT_REJECTED = 20;
const REJECT_WINDOW_MS = 60 * 1000;
const REJECT_RECORD_LIMIT = { meta: 30, other: 10 }; // per minute per server process
const NO_OK_ALERT_MS = 24 * 60 * 60 * 1000;
const rejectBuckets = { meta: { start: 0, n: 0 }, other: { start: 0, n: 0 } };

/** True when this rejection may be written to the DB (a flood is dropped in memory, with no DB work). */
function allowRejectRecord(looksLikeMeta: boolean, now = Date.now()): boolean {
    const bucket = rejectBuckets[looksLikeMeta ? "meta" : "other"];
    if (now - bucket.start > REJECT_WINDOW_MS) { bucket.start = now; bucket.n = 0; }
    bucket.n += 1;
    return bucket.n <= REJECT_RECORD_LIMIT[looksLikeMeta ? "meta" : "other"];
}

/** Diagnostic facts about a request, taken from the headers and size/shape of the body only. */
export function describeWebhookRequest(request: Request, rawBody: string, clientIp: string) {
    let wabaShaped = false;
    if (rawBody.length <= 1_000_000) {
        try { wabaShaped = JSON.parse(rawBody)?.object === "whatsapp_business_account"; } catch { /* not JSON */ }
    }
    const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 120);
    return {
        ip: clientIp,
        userAgent,
        contentType: (request.headers.get("content-type") ?? "").slice(0, 60),
        bodyBytes: Buffer.byteLength(rawBody),
        wabaShaped,
        looksLikeMeta: wabaShaped || userAgent.toLowerCase().includes("facebookexternalua"),
    };
}

/** Notes a genuine webhook call. Never throws. */
export async function recordWebhookOk() {
    try {
        const { db } = await connectToDatabase();
        const now = new Date();
        await db.collection(META).updateOne(
            { _id: "webhook" as any },
            // firstOkAt: when webhooks started reaching SmartCare. Status updates for messages sent
            // before this went elsewhere and will never arrive, so they aren't "missing".
            { $set: { lastOkAt: now }, $inc: { okCount: 1 }, $min: { firstOkAt: now } },
            { upsert: true }
        );
    } catch (err) {
        console.error("Could not record WhatsApp webhook health:", err);
    }
}

/** Notes a call that failed the signature/config check. Bounded (last 20 kept) and flood-capped. Never throws. */
export async function recordWebhookRejection(info: Omit<RejectedCall, "at">) {
    try {
        const now = new Date();
        const countOnly = !allowRejectRecord(info.looksLikeMeta, now.getTime());
        const { db } = await connectToDatabase();
        const set: Record<string, unknown> = countOnly ? {} : { lastRejectedAt: now, lastRejectedReason: info.reason };
        if (!countOnly && info.looksLikeMeta) set.lastMetaRejectedAt = now;
        const update: Record<string, unknown> = {
            $inc: { rejectedCount: 1, ...(info.looksLikeMeta ? {} : { rejectedOtherCount: 1 }) },
        };
        if (Object.keys(set).length) update.$set = set;
        if (!countOnly) update.$push = { recentRejected: { $each: [{ ...info, at: now }], $slice: -MAX_RECENT_REJECTED } };
        await db.collection(META).updateOne({ _id: "webhook" as any }, update, { upsert: true });
    } catch (err) {
        console.error("Could not record WhatsApp webhook health:", err);
    }
}

function rejectionHint(call: RejectedCall | undefined): string | null {
    if (!call) return null;
    if (call.code === "no_secret") return "WHATSAPP_APP_SECRET is not set on the server.";
    if (call.userAgent.toLowerCase().includes("facebookexternalua")) return "Check WHATSAPP_APP_SECRET is this Meta app's App Secret.";
    if (call.wabaShaped && call.code === "no_signature") {
        return "Calls look forwarded by another service (e.g. ChatMitra). Point Meta's webhook directly at https://smarttcare.com/api/whatsapp/webhook.";
    }
    return "The sender is unrecognised (probably a bot). If real messages are missing, check the webhook URL and App Secret in the Meta App Dashboard.";
}

export async function getWebhookHealth() {
    const db = await getDb();
    const whatsapp = await getWhatsAppConfig();
    const doc: any = await db.collection(META).findOne({ _id: "webhook" as any });
    const lastOkAt: Date | null = doc?.lastOkAt ?? null;
    const lastRejectedAt: Date | null = doc?.lastRejectedAt ?? null;
    const lastMetaRejectedAt: Date | null = doc?.lastMetaRejectedAt ?? null;
    const firstOkAt: Date | null = doc?.firstOkAt ?? null;
    const dismissedAt: Date | null = doc?.dismissedAt ?? null;
    const recentRejected: RejectedCall[] = (doc?.recentRejected ?? []).slice().reverse();

    // Messages we sent over 15 minutes ago that never got a delivery status back,
    // counting only those sent after webhooks started arriving and after the
    // banner was last dismissed.
    const since = [firstOkAt, dismissedAt, new Date(Date.now() - 7 * 24 * 3600 * 1000)]
        .filter((d): d is Date => !!d)
        .reduce((a, b) => (a > b ? a : b));
    const stuck = firstOkAt
        ? await db.collection(MESSAGES).countDocuments({
            direction: "out", status: "sent", wamid: { $type: "string" },
            createdAt: { $lt: new Date(Date.now() - 15 * 60 * 1000), $gt: since },
        })
        : 0;

    // Red only when something that looks like Meta is failing, or rejections are happening
    // and nothing genuine has arrived for a day. Bot noise alone never triggers it.
    const metaRejectedSinceOk = !!lastMetaRejectedAt && (!lastOkAt || lastMetaRejectedAt > lastOkAt);
    const silentWithRejections = !!lastRejectedAt
        && Date.now() - lastRejectedAt.getTime() < NO_OK_ALERT_MS
        && (!lastOkAt || Date.now() - lastOkAt.getTime() > NO_OK_ALERT_MS);
    const rejectingNow = metaRejectedSinceOk || silentWithRejections;
    const alertAt = metaRejectedSinceOk ? lastMetaRejectedAt : lastRejectedAt;
    // Dismissing hides the current warning; a rejection after that shows again.
    const dismissedRejection = rejectingNow && !!dismissedAt && !!alertAt && dismissedAt > alertAt;
    const hintCall = metaRejectedSinceOk
        ? recentRejected.find((c) => c.looksLikeMeta)
        : recentRejected[0];
    return {
        dismissedAt,
        hidden: dismissedRejection || (!rejectingNow && !lastOkAt && !!dismissedAt),
        configured: !!whatsapp.appSecret && !!whatsapp.verifyToken,
        lastOkAt,
        lastRejectedAt,
        lastRejectedReason: doc?.lastRejectedReason ?? null,
        rejectingNow,
        diagnosis: rejectingNow ? rejectionHint(hintCall) : null,
        // Only unsigned noise (no Meta-looking calls): shown as a quiet info line.
        ignoredUnknownCount: !rejectingNow ? (doc?.rejectedOtherCount ?? 0) : 0,
        recentRejected,
        stuckOutgoing: stuck,
    };
}

export async function dismissWebhookWarning() {
    const db = await getDb();
    await db.collection(META).updateOne({ _id: "webhook" as any }, { $set: { dismissedAt: new Date() } }, { upsert: true });
}

// ---------------------------------------------------------------------------
// Reading (master admin inbox)
// ---------------------------------------------------------------------------

export interface ConversationQuery {
    search?: string;
    kind?: WaContactKind | "all";
    unreadOnly?: boolean;
    limit?: number;
}

export async function listConversations(q: ConversationQuery) {
    const db = await getDb();
    const filter: Record<string, any> = {};
    if (q.kind && q.kind !== "all") filter["match.kind"] = q.kind === "unknown" ? { $in: ["unknown", null] } : q.kind;
    if (q.unreadOnly) filter.unreadCount = { $gt: 0 };
    const search = q.search?.trim();
    if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const digits = search.replace(/\D/g, "");
        const or: any[] = [
            { "match.name": { $regex: escaped, $options: "i" } },
            { "match.detail": { $regex: escaped, $options: "i" } },
            { profileName: { $regex: escaped, $options: "i" } },
        ];
        if (digits.length >= 3) or.push({ waId: { $regex: digits } });
        filter.$or = or;
    }

    const limit = Math.min(Math.max(q.limit ?? 100, 1), 300);
    const contacts = await db.collection(CONTACTS).find(filter).sort({ lastMessageAt: -1 }).limit(limit).toArray();

    // Re-match a few stale entries per request so new firms/customers get picked up.
    const stale = contacts.filter((c) => !c.matchedAt || Date.now() - new Date(c.matchedAt).getTime() > MATCH_TTL_MS).slice(0, 10);
    await Promise.all(stale.map(async (c) => { const m = await refreshMatch(db, c.waId); if (m) c.match = m; }));

    const [totals] = await db.collection(CONTACTS).aggregate([
        { $group: { _id: null, conversations: { $sum: 1 }, unread: { $sum: { $cond: [{ $gt: ["$unreadCount", 0] }, 1, 0] } } } },
    ]).toArray();

    return {
        conversations: contacts.map(serializeContact),
        totals: { conversations: totals?.conversations ?? 0, unread: totals?.unread ?? 0 },
        webhook: await getWebhookHealth(),
    };
}

function serializeContact(c: any) {
    const lastInboundAt = c.lastInboundAt ? new Date(c.lastInboundAt) : null;
    return {
        waId: c.waId,
        profileName: c.profileName ?? null,
        match: (c.match as WaContactMatch) ?? { kind: "unknown", name: null, detail: null, firmId: null, refId: null },
        lastMessageAt: c.lastMessageAt ?? null,
        lastMessagePreview: c.lastMessagePreview ?? "",
        lastDirection: c.lastDirection ?? null,
        unreadCount: c.unreadCount ?? 0,
        lastInboundAt,
        sessionOpen: !!lastInboundAt && Date.now() - lastInboundAt.getTime() < SESSION_WINDOW_MS,
    };
}

export async function getConversation(waIdRaw: string, opts: { before?: string; limit?: number } = {}) {
    const db = await getDb();
    const waId = normalizeWaId(waIdRaw);
    const filter: Record<string, any> = { waId };
    if (opts.before) {
        const d = new Date(opts.before);
        if (!isNaN(d.getTime())) filter.createdAt = { $lt: d };
    }
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
    const docs = await db.collection(MESSAGES).find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).toArray();
    const hasMore = docs.length > limit;
    const messages = docs.slice(0, limit).reverse().map((m) => ({ ...m, _id: String(m._id) }));

    let contact = await db.collection(CONTACTS).findOne({ waId });
    if (!contact) {
        const match = await matchPhone(db, waId);
        contact = { waId, match, unreadCount: 0 } as any;
    }
    return { contact: serializeContact(contact), messages, hasMore };
}

export async function markConversationRead(waIdRaw: string) {
    const db = await getDb();
    await db.collection(CONTACTS).updateOne({ waId: normalizeWaId(waIdRaw) }, { $set: { unreadCount: 0 } });
}

/** Firms, customers and staff with a phone number, for starting a new conversation. */
export async function searchDirectory(term: string) {
    const db = await getDb();
    const t = term.trim();
    if (t.length < 2) return [];
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const digits = t.replace(/\D/g, "");
    const or: any[] = [{ name: { $regex: escaped, $options: "i" } }];
    if (digits.length >= 3) or.push({ phone: { $regex: digits.split("").join("\\D*") } });
    const hasPhone = { phone: { $exists: true, $nin: ["", null] } };
    const q = { $and: [hasPhone, { $or: or }] };

    const [firms, users, contacts] = await Promise.all([
        db.collection("firms").find(q, { projection: { name: 1, phone: 1 } }).limit(8).toArray(),
        db.collection("users").find({ ...q, role: { $in: ["firmAdmin", "customer", "service-center"] } }, { projection: { name: 1, phone: 1, role: 1 } }).limit(8).toArray(),
        db.collection("contacts").find(q, { projection: { name: 1, phone: 1, type: 1 } }).limit(8).toArray(),
    ]);

    const seen = new Set<string>();
    const out: { waId: string; name: string; phone: string; kind: WaContactKind; detail: string }[] = [];
    const push = (waId: string, name: string, phone: string, kind: WaContactKind, detail: string) => {
        if (!waId || seen.has(waId)) return;
        seen.add(waId);
        out.push({ waId, name, phone, kind, detail });
    };
    for (const f of firms) push(normalizeWaId(f.phone), f.name, f.phone, "firm", "Firm");
    for (const u of users) push(normalizeWaId(u.phone), u.name, u.phone, u.role === "customer" ? "customer" : isFirmAdminRole(u.role) ? "firm" : "service_center", u.role === "customer" ? "Registered customer" : isFirmAdminRole(u.role) ? "Firm admin" : "Service center");
    for (const c of contacts) push(normalizeWaId(c.phone), c.name, c.phone, "customer", c.type === "dealer" ? "Dealer" : "Customer contact");
    return out.slice(0, 15);
}
