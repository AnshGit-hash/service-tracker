// lib/services/owner.service.ts
// What the owner ("Master") does on a single-firm install: manage the firm admins (docs/ARCHITECTURE.md P2.9.3, US-014).
// Every function takes the owner's token, so it only ever touches accounts of the owner's own firm and only role `firmAdmin`:
// the owner account itself is never a target, and firm admins have no route into this file.

import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { DecodedToken } from "@/lib/models/user.model";
import { HttpError, requireString } from "@/lib/security/validation";

export const OWNER_MIN_PASSWORD_LENGTH = 12;

/** Owner and firm-admin passwords on a single-firm install: at least 12 characters, with letters and digits (US-014). */
export function passwordPolicyError(password: string): string | null {
    if (password.length < OWNER_MIN_PASSWORD_LENGTH) return `Password must be at least ${OWNER_MIN_PASSWORD_LENGTH} characters.`;
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Password must contain both letters and digits.";
    return null;
}

export function assertStrongPassword(password: string): void {
    const problem = passwordPolicyError(password);
    if (problem) throw new HttpError(problem, 400, { code: "VALIDATION", fields: { password: problem } });
}

type AdminView = { id: string; name: string; email: string; phone: string; status: string; mustChangePassword: boolean; createdAt?: Date };

function view(user: Record<string, any>): AdminView {
    return {
        id: String(user._id), name: user.name, email: user.email, phone: user.phone ?? "", status: user.status ?? "active",
        mustChangePassword: user.mustChangePassword === true, createdAt: user.createdAt,
    };
}

function ownerFirm(token: DecodedToken): ObjectId {
    if (token.role !== "owner" || !token.firmId || !ObjectId.isValid(token.firmId)) throw new HttpError("Only the owner can manage firm admins.", 403);
    return new ObjectId(token.firmId);
}

async function audit(token: DecodedToken, action: string, targetId: ObjectId) {
    const { db } = await connectToDatabase();
    await db.collection("loginAuditLogs").insertOne({ type: "owner_admin_action", action, ownerId: new ObjectId(token.id), targetUserId: targetId, createdAt: new Date() });
}

/** The firm admin `id` of the owner's firm, or a 404. An owner, employee or other firm's user is "not found". */
async function findAdmin(token: DecodedToken, id: string) {
    const firmId = ownerFirm(token);
    if (!ObjectId.isValid(id)) throw new HttpError("Firm admin not found.", 404);
    const { db } = await connectToDatabase();
    const admin = await db.collection("users").findOne({ _id: new ObjectId(id), role: "firmAdmin", firmId });
    if (!admin) throw new HttpError("Firm admin not found.", 404);
    return { db, admin };
}

export async function listAdmins(token: DecodedToken): Promise<AdminView[]> {
    const firmId = ownerFirm(token);
    const { db } = await connectToDatabase();
    const admins = await db.collection("users").find({ firmId, role: "firmAdmin" }, { projection: { password: 0 } }).sort({ createdAt: 1 }).toArray();
    return admins.map(view);
}

/** Creates a firm admin with a temporary password the owner chooses; the admin must change it at first sign-in. */
export async function createAdmin(token: DecodedToken, body: Record<string, unknown>): Promise<AdminView> {
    const firmId = ownerFirm(token);
    const name = requireString(body.name, "Name", 120);
    const email = requireString(body.email, "Email", 254);
    const phone = requireString(body.phone, "Phone", 32);
    const password = requireString(body.password, "Password", 200);
    assertStrongPassword(password);
    const { db } = await connectToDatabase();
    if (await db.collection("users").findOne({ email })) throw new HttpError("A user with this email already exists.", 409);
    const user = { name, email, phone, password: await bcrypt.hash(password, 10), role: "firmAdmin", status: "active", firmId, mustChangePassword: true, createdAt: new Date() };
    const { insertedId } = await db.collection("users").insertOne(user);
    await audit(token, "admin.create", insertedId);
    return view({ ...user, _id: insertedId });
}

export async function updateAdmin(token: DecodedToken, id: string, body: Record<string, unknown>): Promise<AdminView> {
    const { db, admin } = await findAdmin(token, id);
    const name = requireString(body.name ?? admin.name, "Name", 120);
    const email = requireString(body.email ?? admin.email, "Email", 254);
    const phone = requireString(body.phone ?? admin.phone, "Phone", 32);
    if (email !== admin.email && (await db.collection("users").findOne({ email, _id: { $ne: admin._id } }))) throw new HttpError("A user with this email already exists.", 409);
    await db.collection("users").updateOne({ _id: admin._id }, { $set: { name, email, phone, updatedAt: new Date() } });
    await audit(token, "admin.update", admin._id);
    return view({ ...admin, name, email, phone });
}

export async function setAdminStatus(token: DecodedToken, id: string, status: unknown): Promise<AdminView> {
    if (status !== "active" && status !== "inactive") throw new HttpError("Status must be 'active' or 'inactive'.", 400, { code: "VALIDATION" });
    const { db, admin } = await findAdmin(token, id);
    await db.collection("users").updateOne({ _id: admin._id }, { $set: { status, updatedAt: new Date() } });
    await audit(token, `admin.status.${status}`, admin._id);
    return view({ ...admin, status });
}

/** Sets a new temporary password; the admin must change it at the next sign-in. */
export async function resetAdminPassword(token: DecodedToken, id: string, password: unknown): Promise<void> {
    const value = requireString(password, "Password", 200);
    assertStrongPassword(value);
    const { db, admin } = await findAdmin(token, id);
    await db.collection("users").updateOne({ _id: admin._id }, { $set: { password: await bcrypt.hash(value, 10), mustChangePassword: true, updatedAt: new Date() } });
    await audit(token, "admin.password.reset", admin._id);
}
