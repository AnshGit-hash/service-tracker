// lib/services/inquiry.service.ts
// The firm's own inquiries inbox (single-firm, API.md L4): same shapes as `master-admin/inquiries`. The install has one firm,
// so every inquiry (including account-deletion requests) is the firm's.

import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError } from "@/lib/security/validation";

export const INQUIRY_STATUSES = ["pending", "contacted", "resolved"] as const;

export async function listInquiries() {
    const { db } = await connectToDatabase();
    return db.collection("inquiries").find({}).sort({ createdAt: -1 }).toArray();
}

export async function setInquiryStatus(id: string, status: unknown): Promise<void> {
    if (!ObjectId.isValid(id)) throw new HttpError("Inquiry not found.", 404);
    if (typeof status !== "string" || !(INQUIRY_STATUSES as readonly string[]).includes(status)) {
        throw new HttpError("A valid status (pending, contacted or resolved) is required.", 400, { code: "VALIDATION" });
    }
    const { db } = await connectToDatabase();
    const result = await db.collection("inquiries").updateOne({ _id: new ObjectId(id) }, { $set: { status, updatedAt: new Date() } });
    if (result.matchedCount === 0) throw new HttpError("Inquiry not found.", 404);
}
