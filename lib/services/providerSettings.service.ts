// lib/services/providerSettings.service.ts
// The Founder's support contact (docs/ARCHITECTURE.md P2.2.5). Stored as one document in `systemSettings`:
//   { _id: "provider", name: string, email: string | null, phone: string | null, updatedAt: Date, updatedBy: ObjectId }
// `GET /api/me/entitlements` reads it with `getProviderContact`.

import { ObjectId } from "mongodb";
import { z } from "zod";
import { connectToDatabase } from "@/lib/mongodb";
import { recordAudit, type AuditContext } from "./entitlementAudit.service";
import { validationError } from "./planHttp";

const SETTINGS_ID = "provider";

export interface ProviderContact {
    name: string;
    email: string | null;
    phone: string | null;
}

const blankToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);

export const providerSchema = z
    .object({
        name: z.string().trim().min(1).max(80),
        email: z.preprocess(blankToNull, z.string().trim().email().max(120).nullable().optional()),
        phone: z.preprocess(blankToNull, z.string().trim().min(5).max(30).regex(/^[0-9+()\-\s]+$/, "Use digits, spaces, + ( ) and - only.").nullable().optional()),
    })
    .strict()
    .refine((value) => !!value.email || !!value.phone, { message: "Give an email or a phone number.", path: ["email"] });

interface ProviderDocument extends ProviderContact {
    _id: string;
    updatedAt: Date;
    updatedBy?: ObjectId;
}

const toContact = (doc: ProviderDocument): ProviderContact => ({ name: doc.name, email: doc.email ?? null, phone: doc.phone ?? null });

/** The contact, or `null` before the Founder has set it. */
export async function getProviderContact(): Promise<ProviderContact | null> {
    const { db } = await connectToDatabase();
    const doc = await db.collection<ProviderDocument>("systemSettings").findOne({ _id: SETTINGS_ID });
    return doc ? toContact(doc) : null;
}

export async function getProviderSetting(): Promise<{ provider: ProviderContact | null; updatedAt: string | null }> {
    const { db } = await connectToDatabase();
    const doc = await db.collection<ProviderDocument>("systemSettings").findOne({ _id: SETTINGS_ID });
    return { provider: doc ? toContact(doc) : null, updatedAt: doc ? doc.updatedAt.toISOString() : null };
}

export async function setProviderSetting(rawBody: unknown, context: AuditContext): Promise<{ provider: ProviderContact; updatedAt: string }> {
    const parsed = providerSchema.safeParse(rawBody);
    if (!parsed.success) throw validationError(parsed.error);
    const provider: ProviderContact = { name: parsed.data.name, email: parsed.data.email ?? null, phone: parsed.data.phone ?? null };
    const { db } = await connectToDatabase();
    const updatedAt = new Date();
    const updatedBy = "id" in context.actor && ObjectId.isValid(context.actor.id) ? new ObjectId(context.actor.id) : undefined;
    const previous = await db
        .collection<ProviderDocument>("systemSettings")
        .findOneAndUpdate({ _id: SETTINGS_ID }, { $set: { ...provider, updatedAt, ...(updatedBy ? { updatedBy } : {}) } }, { upsert: true, returnDocument: "before" });
    await recordAudit(context, [{ action: "provider.set", item: "provider", before: previous ? toContact(previous) : null, after: provider }]);
    return { provider, updatedAt: updatedAt.toISOString() };
}
