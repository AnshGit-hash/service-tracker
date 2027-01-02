// lib/services/serviceCenterAccount.service.ts
// Single-firm: the owner or a firm admin gives an address-book service center a login (ARCHITECTURE P2.9.2). There is no
// service-center sign-up. The login joins to the partner's challans by phone, as everywhere else, so the phone must be the
// address-book one. The account belongs to this install only.

import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import type { DecodedToken } from "@/lib/models/user.model";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError, optionalString, requireObjectId, requireString } from "@/lib/security/validation";
import { localPhoneDigits } from "@/lib/utils/phone";

export const MIN_SERVICE_CENTER_PASSWORD_LENGTH = 8;

export async function createServiceCenterAccount(token: DecodedToken, body: Record<string, unknown>): Promise<{ userId: string }> {
    if (!token.firmId) throw new HttpError("Firm information is missing from your profile.", 403);
    const firmId = new ObjectId(token.firmId);
    const contactId = requireObjectId(body.serviceContactId, "serviceContactId");
    const name = requireString(body.name, "Name", 120);
    const phone = requireString(body.phone, "Phone", 32);
    const email = optionalString(body.email, "Email", 254);
    const password = requireString(body.password, "Password", 200);
    if (password.length < MIN_SERVICE_CENTER_PASSWORD_LENGTH) {
        throw new HttpError(`Password must be at least ${MIN_SERVICE_CENTER_PASSWORD_LENGTH} characters.`, 400, { code: "VALIDATION" });
    }

    const { db } = await connectToDatabase();
    const contact = await db.collection("service_contacts").findOne({ _id: contactId, firmId });
    if (!contact) throw new HttpError("Service center not found in your address book.", 404);
    // A center typed in a status form can be saved without a phone: nothing to match a login to.
    if (!localPhoneDigits(contact.phone)) {
        throw new HttpError("This service center has no phone number saved, so it cannot have a login yet.", 400, { code: "VALIDATION" });
    }
    if (localPhoneDigits(phone) !== localPhoneDigits(contact.phone)) {
        throw new HttpError("The phone number must be the one saved for this service center.", 400, { code: "VALIDATION" });
    }
    const duplicate = await db.collection("users").findOne({ role: "service-center", $or: [{ phone: contact.phone }, { phone }, ...(email ? [{ email }] : [])] });
    if (duplicate) throw new HttpError("A service center login with this phone or email already exists.", 409);
    if (email && (await db.collection("users").findOne({ email }))) throw new HttpError("A user with this email already exists.", 409);

    const { insertedId } = await db.collection("users").insertOne({
        name, phone, ...(email ? { email } : { email: `${contactId}@service-center.invalid` }), password: await bcrypt.hash(password, 10),
        role: "service-center", status: "active", firmId: null, createdAt: new Date(),
    });
    await db.collection("loginAuditLogs").insertOne({ type: "service_center_account_created", byUserId: new ObjectId(token.id), targetUserId: insertedId, serviceContactId: contactId, createdAt: new Date() });
    return { userId: insertedId.toString() };
}
