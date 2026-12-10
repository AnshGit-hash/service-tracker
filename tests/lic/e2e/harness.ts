// Shared helpers for the T-150 HTTP-level tests: real route handlers (app/api/**/route.ts) called with real NextRequests
// and real signed JWTs against the local test MongoDB. Nothing in the product is mocked except what tests/ws/setup.ts mocks
// globally (PDF generation, WhatsApp sending, file storage).
import { NextRequest } from "next/server";
import { ObjectId, type Db } from "mongodb";
import { SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getDb, resetAll } from "../../ws/helpers";

export const TEST_PASSWORD = `Qa-${Math.random().toString(36).slice(2, 10)}-Aa1!`; // generated per run, never reused elsewhere

export type RouteModule = Record<string, (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>>;

export interface Call {
    status: number;
    body: any;
    headers: Headers;
}

const secret = () => new TextEncoder().encode(process.env.JWT_SECRET_KEY);
export async function signToken(payload: Record<string, unknown>): Promise<string> {
    return new SignJWT(payload).setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(secret());
}

let ipCounter = 0;
export async function call(
    route: RouteModule,
    method: string,
    url: string,
    opts: { token?: string; body?: unknown; params?: Record<string, string>; headers?: Record<string, string>; bearer?: boolean } = {},
): Promise<Call> {
    const headers: Record<string, string> = { "x-real-ip": `10.200.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`, ...(opts.headers ?? {}) };
    if (opts.token) headers[opts.bearer ? "authorization" : "cookie"] = opts.bearer ? `Bearer ${opts.token}` : `token=${opts.token}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    const request = new NextRequest(`http://localhost${url}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    const handler = route[method];
    if (typeof handler !== "function") throw new Error(`route has no ${method}`);
    const response = await handler(request, { params: Promise.resolve(opts.params ?? {}) });
    const text = await response.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, body, headers: response.headers };
}

export interface Person { id: ObjectId; token: string; email: string; role: string }
export interface World {
    db: Db;
    firmId: ObjectId;
    master: Person;
    admin: Person;
    employee: Person; // legacy (no permissions array)
    engineer: Person;
    branchManager: Person;
    otherFirm: { firmId: ObjectId; admin: Person };
}

let phone = 0;
export async function mkUser(db: Db, role: string, firmId: ObjectId | null, extra: Record<string, unknown> = {}): Promise<Person> {
    const _id = new ObjectId();
    const email = `${role}-${_id}@lic.test`;
    await db.collection("users").insertOne({
        _id, role, name: `${role} ${_id.toString().slice(-4)}`, email,
        phone: `98${String(20_000_000 + ++phone + Math.floor(Math.random() * 1000) * 10_000).padStart(8, "0")}`,
        password: await bcrypt.hash(TEST_PASSWORD, 4), status: "active", firmId, ...extra,
    });
    return { id: _id, email, role, token: await signToken({ id: String(_id), role, name: role }) };
}

export async function seedWorld(firmOver: Record<string, unknown> = {}): Promise<World> {
    await resetAll();
    invalidateAll();
    const db = await getDb();
    const firmId = new ObjectId();
    await db.collection("firms").insertOne({ _id: firmId, name: "QA Firm", type: "distributor", subscriptionTier: "advanced", enableWhatsApp: true, ...firmOver });
    const otherFirmId = new ObjectId();
    await db.collection("firms").insertOne({ _id: otherFirmId, name: "QA Other Firm", type: "distributor", subscriptionTier: "advanced", enableWhatsApp: false });
    return {
        db, firmId,
        master: await mkUser(db, "masterAdmin", null),
        admin: await mkUser(db, "firmAdmin", firmId),
        employee: await mkUser(db, "employee", firmId),
        engineer: await mkUser(db, "engineer", firmId),
        branchManager: await mkUser(db, "branchManager", firmId, { branchId: new ObjectId() }),
        otherFirm: { firmId: otherFirmId, admin: await mkUser(db, "firmAdmin", otherFirmId) },
    };
}

export const DAY = 86_400_000;
export const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
