// lib/services/setup.service.ts
// The first-run setup wizard of a single-firm install (docs/ARCHITECTURE.md P2.11.2, API.md L4).
//
// Setup code lifecycle: generated at first boot (`ensureSetupCode`, called from instrumentation.ts), shown once in the server
// log and in `SETUP_CODE_FILE` (default /data/setup-code.txt), kept only as a salted hash with a 24 hour expiry in
// `installState`, and never returned by any API. A wrong code is rate limited. Completing setup deletes the hash and sets
// `setupCompletedAt`; from then on every /api/setup/* answers 404 and no second owner can be created.
//
// installState fields written here (beside the license fields of lib/license/install.ts):
//   setupCodeHash, setupCodeSalt, setupCodeExpiresAt, setupCompletedAt
//   setup: { domainConfirmedAt, integrations: { whatsapp, email: "configured"|"skipped" }, healthOkAt, ownerId, firmId }

import bcrypt from "bcrypt";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { chmod, rm, writeFile } from "node:fs/promises";
import type { ObjectId } from "mongodb";
import { type NextRequest, type NextResponse } from "next/server";
import { isSingleFirm } from "@/lib/edition";
import { invalidateAll } from "@/lib/entitlements/cache";
import { EntitlementError } from "@/lib/entitlements/errors";
import { readSettings } from "@/lib/integrations/settings-store";
import { installLicense } from "@/lib/license/install";
import { defaultLicenseSource, INSTALL_ID } from "@/lib/license/source";
import { licenseState, refreshLicenseState } from "@/lib/license/state";
import { normaliseHost } from "@/lib/license/verify";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { connectToDatabase } from "@/lib/mongodb";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError, isPlausiblePhone, requireString } from "@/lib/security/validation";
import { inTransaction, recordAudit, type AuditContext } from "@/lib/services/entitlementAudit.service";
import { assertStrongPassword } from "@/lib/services/owner.service";
import {
    testIntegration, testStorage, updateBranding, updateEmailSettings, updateWhatsAppSettings, type IntegrationKind,
} from "@/lib/services/ownerSettings.service";

export const SETUP_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const CODE_LENGTH = 10;
const NEGATIVE_CACHE_MS = 3_000;

/** The wizard's audit actor: there is no owner yet (US-011). */
export const SETUP_ACTOR: AuditContext = { actor: { id: null, name: "system:setup", role: "system" }, requestIp: null, source: "web" };

export type StepKey = "license" | "domain" | "owner" | "firm" | "integrations" | "health";

interface InstallDoc {
    setupCodeHash?: string;
    setupCodeSalt?: string;
    setupCodeExpiresAt?: Date;
    setupCompletedAt?: Date;
    setup?: {
        domainConfirmedAt?: Date;
        integrations?: { whatsapp?: "configured" | "skipped"; email?: "configured" | "skipped" };
        healthOkAt?: Date;
        ownerId?: ObjectId;
        firmId?: ObjectId;
    };
}

async function stateCollection() {
    const { db } = await connectToDatabase();
    return db.collection<InstallDoc & { _id: string }>("installState");
}

async function readInstall(): Promise<InstallDoc> {
    return (await (await stateCollection()).findOne({ _id: INSTALL_ID })) ?? {};
}

// ---- "is setup complete" (read on every request before completion) ---------------------------------------------------

let completeCache: { value: boolean; at: number } | null = null;

/** Test hook and post-completion reset. */
export function resetSetupCache(): void {
    completeCache = null;
}

/**
 * True once the wizard has finished. SaaS has no wizard: always true. A positive answer is permanent, so it is cached for
 * good; a negative one is re-read after a few seconds. Fails closed to "not complete" only when the database answers so.
 */
export async function isSetupComplete(): Promise<boolean> {
    if (!isSingleFirm()) return true;
    if (completeCache && (completeCache.value || Date.now() - completeCache.at < NEGATIVE_CACHE_MS)) return completeCache.value;
    const value = !!(await readInstall()).setupCompletedAt;
    completeCache = { value, at: Date.now() };
    return value;
}

// ---- the setup code --------------------------------------------------------------------------------------------------

const hashCode = (code: string, salt: string) => createHash("sha256").update(`${salt}:${code}`).digest("hex");
const normaliseCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
const displayCode = (code: string) => `${code.slice(0, CODE_LENGTH / 2)}-${code.slice(CODE_LENGTH / 2)}`;

function setupCodeFile(): string {
    return process.env.SETUP_CODE_FILE?.trim() || "/data/setup-code.txt";
}

/** Writes the code for the install CLI. Best effort: a read-only or missing folder only means the log is the only copy. */
async function writeCodeFile(shown: string, expiresAt: Date): Promise<void> {
    const file = setupCodeFile();
    try {
        await writeFile(file, `${shown}\nValid until ${expiresAt.toISOString()}\n`, { mode: 0o600 });
        await chmod(file, 0o600);
    } catch {
        /* the log has it */
    }
}

/** Makes a fresh code (the old one stops working), stores its hash, logs it and writes the file. Returns it for the caller to print. */
export async function issueSetupCode(now: Date = new Date()): Promise<{ code: string; expiresAt: Date }> {
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    const salt = randomBytes(16).toString("hex");
    const expiresAt = new Date(now.getTime() + SETUP_CODE_TTL_MS);
    await (await stateCollection()).updateOne(
        { _id: INSTALL_ID, setupCompletedAt: { $exists: false } },
        { $set: { setupCodeHash: hashCode(code, salt), setupCodeSalt: salt, setupCodeExpiresAt: expiresAt, updatedAt: now }, $setOnInsert: { installedAt: now, usedRecoveryNonces: [], schemaVersion: 1 } },
        { upsert: true },
    ).catch((error) => {
        if ((error as { code?: number }).code !== 11000) throw error; // 11000: setup finished meanwhile (the filter did not match)
    });
    const shown = displayCode(code);
    console.info(`[setup] Setup code: ${shown} (valid 24 hours, shown only now). Enter it on the setup page.`);
    await writeCodeFile(shown, expiresAt);
    return { code: shown, expiresAt };
}

/** One owner per install (P2.9.3, review L7): a partial unique index on `users.role` for the owner. Best effort; never throws. */
export async function ensureOwnerIndex(): Promise<void> {
    try {
        const { db } = await connectToDatabase();
        await db.collection("users").createIndex({ role: 1 }, { unique: true, partialFilterExpression: { role: "owner" }, name: "single_owner" });
    } catch (error) {
        console.error(`[setup] could not create the owner index: ${error instanceof Error ? error.message : "unknown error"}`);
    }
}

/** Boot: issues a code when setup is not finished and there is none or it has expired. Never throws. */
export async function ensureSetupCode(now: Date = new Date()): Promise<void> {
    if (!isSingleFirm()) return;
    await ensureOwnerIndex();
    try {
        const doc = await readInstall();
        if (doc.setupCompletedAt) return;
        if (!doc.setupCodeHash || !doc.setupCodeExpiresAt || doc.setupCodeExpiresAt.getTime() <= now.getTime()) await issueSetupCode(now);
    } catch (error) {
        console.error(`[setup] could not prepare the setup code: ${error instanceof Error ? error.message : "unknown error"}`);
    }
}

/** The code in `SETUP_CODE_FILE`, for the print script. `null` when the file is missing. */
export async function readCodeFile(): Promise<string | null> {
    const { readFile } = await import("node:fs/promises");
    try {
        // turbopackIgnore: the path comes from the environment; without the hint Next traces the whole project (tests, test keys, scripts) into .next/standalone.
        return await readFile(/* turbopackIgnore: true */ setupCodeFile(), "utf8");
    } catch {
        return null;
    }
}

/** Forgets the code (setup is done). */
async function removeCodeFile(): Promise<void> {
    await rm(setupCodeFile(), { force: true }).catch(() => undefined);
}

function codeProblem(code: string | undefined, doc: InstallDoc, now: Date): "SETUP_CODE_INVALID" | "SETUP_CODE_EXPIRED" | null {
    if (!doc.setupCodeHash || !doc.setupCodeSalt || !doc.setupCodeExpiresAt) return "SETUP_CODE_INVALID";
    if (doc.setupCodeExpiresAt.getTime() <= now.getTime()) return "SETUP_CODE_EXPIRED";
    const given = Buffer.from(hashCode(normaliseCode(code ?? ""), doc.setupCodeSalt), "hex");
    const stored = Buffer.from(doc.setupCodeHash, "hex");
    return given.length === stored.length && timingSafeEqual(given, stored) ? null : "SETUP_CODE_INVALID";
}

function notFound(): HttpError {
    return new HttpError("Not found.", 404);
}

/**
 * Gate for every wizard call except `state`: setup must be open, the caller not flooding, and `X-Setup-Code` right.
 * Wrong codes are counted per address and for the whole server, so guessing is not practical.
 */
export async function requireSetupAccess(code: string | null, ip: string, now: Date = new Date()): Promise<void> {
    if (!isSingleFirm() || (await isSetupComplete())) throw notFound();
    await enforceRateLimits([{ scope: "setup:ip", subject: ip, limit: 120, windowSeconds: 900 }]);
    const install = await readInstall();
    if (install.setupCompletedAt) throw notFound(); // completed a moment ago: the cached answer was stale
    const problem = codeProblem(code ?? undefined, install, now);
    if (!problem) return;
    await enforceRateLimits(
        [{ scope: "setup-code-fail:ip", subject: ip, limit: 10, windowSeconds: 900 }, { scope: "setup-code-fail:all", subject: "all", limit: 50, windowSeconds: 3600 }],
        "Too many wrong setup codes. Please try again later.",
    );
    if (problem === "SETUP_CODE_EXPIRED") await issueSetupCode(now); // a new code goes to the log and the file
    throw new HttpError(
        problem === "SETUP_CODE_EXPIRED" ? "The setup code has expired. A new one is in the server log." : "The setup code is not right.",
        401,
        { code: problem },
    );
}

// ---- state -----------------------------------------------------------------------------------------------------------

async function ownerExists(): Promise<boolean> {
    const { db } = await connectToDatabase();
    return !!(await db.collection("users").findOne({ role: "owner" }, { projection: { _id: 1 } }));
}

async function firmExists(): Promise<boolean> {
    const { db } = await connectToDatabase();
    return !!(await db.collection("firms").findOne({ type: { $ne: "service-center" } }, { projection: { _id: 1 } }));
}

const done = (value: boolean): "done" | "todo" => (value ? "done" : "todo");

export async function getSetupState() {
    if (!isSingleFirm() || (await isSetupComplete())) throw notFound();
    const doc = await readInstall();
    const integrations = doc.setup?.integrations ?? {};
    return {
        setupComplete: false as const,
        steps: {
            license: done(licenseState().kind === "active"),
            domain: done(!!doc.setup?.domainConfirmedAt),
            owner: done(await ownerExists()),
            firm: done(await firmExists()),
            integrations: done(!!integrations.whatsapp && !!integrations.email),
            health: done(!!doc.setup?.healthOkAt),
        } satisfies Record<StepKey, "done" | "todo">,
        appPublicUrl: process.env.APP_PUBLIC_URL ?? "",
    };
}

async function markSetup(fields: Record<string, unknown>): Promise<void> {
    await (await stateCollection()).updateOne(
        { _id: INSTALL_ID, setupCompletedAt: { $exists: false } },
        { $set: Object.fromEntries(Object.entries(fields).map(([key, value]) => [`setup.${key}`, value])) },
        { upsert: false },
    );
}

/** The one `installState` document exists (the wizard claims its slots on it). */
async function ensureInstallDoc(): Promise<void> {
    const now = new Date();
    await (await stateCollection()).updateOne({ _id: INSTALL_ID }, { $setOnInsert: { installedAt: now, usedRecoveryNonces: [], schemaVersion: 1 } }, { upsert: true });
}

function stepRequired(step: string): HttpError {
    return new HttpError(`Finish the ${step} step first.`, 409, { code: "SETUP_STEP_REQUIRED", step });
}

// ---- 1. license ------------------------------------------------------------------------------------------------------

function licenseSummary() {
    const state = licenseState();
    if (state.kind !== "active") throw new EntitlementError(400, "LICENSE_INVALID", "This is not a SmartCare license key.", { reason: "MALFORMED" });
    const { payload, modules, limits } = state.license;
    return {
        lid: payload.lid,
        seq: payload.seq,
        firmLegalName: payload.firm.legalName,
        domains: payload.domains,
        modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, modules.includes(key)])),
        limits,
        updatesUntil: payload.updatesUntil,
        whiteLabel: payload.whiteLabel,
    };
}

/** Verifies the pasted key offline (signature, edition, domain) and installs it. No network call is made. */
export async function setupLicense(body: Record<string, unknown>): Promise<ReturnType<typeof licenseSummary>> {
    if (process.env.SMARTCARE_LICENSE_FILE?.trim()) {
        await refreshLicenseState(defaultLicenseSource()); // the license comes from a file: use what it holds
        return licenseSummary();
    }
    const text = requireString(body.licenseText, "License key", 20_000);
    await installLicense(text, SETUP_ACTOR);
    return licenseSummary();
}

// ---- 2. domain -------------------------------------------------------------------------------------------------------

export async function setupDomain(body: Record<string, unknown>) {
    if (body.confirm !== true) throw new HttpError("Confirm the web address.", 400, { code: "VALIDATION", fields: { confirm: "Confirm the web address." } });
    const state = licenseState();
    if (state.kind !== "active") throw stepRequired("license");
    const appPublicUrl = process.env.APP_PUBLIC_URL?.trim() ?? "";
    const host = normaliseHost(appPublicUrl);
    const licensedDomains = state.license.payload.domains;
    if (!host || !licensedDomains.includes(host)) {
        throw new EntitlementError(400, "LICENSE_INVALID", "This license key is not valid for the address this server uses.", { reason: "WRONG_DOMAIN", appPublicHost: host, licensedDomains });
    }
    await markSetup({ domainConfirmedAt: new Date() });
    return { appPublicUrl, licensed: true as const };
}

// ---- 3. owner --------------------------------------------------------------------------------------------------------

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Creates the one owner. A second call answers 409 (also when two arrive together). */
export async function setupOwner(body: Record<string, unknown>) {
    const name = requireString(body.name, "Name", 120);
    const email = requireString(body.email, "Email", 254).toLowerCase();
    const phone = requireString(body.phone, "Phone", 32);
    const password = requireString(body.password, "Password", 200);
    if (!EMAIL_PATTERN.test(email)) throw new HttpError("Enter a valid email address.", 400, { code: "VALIDATION", fields: { email: "Enter a valid email address." } });
    if (!isPlausiblePhone(phone)) throw new HttpError("Enter a valid phone number.", 400, { code: "VALIDATION", fields: { phone: "Enter a valid phone number." } });
    assertStrongPassword(password);
    if (await ownerExists()) throw new HttpError("The owner has already been created.", 409, { code: "OWNER_EXISTS" });
    await ensureInstallDoc();
    await ensureOwnerIndex();

    const { db } = await connectToDatabase();
    if (await db.collection("users").findOne({ email })) throw new HttpError("A user with this email already exists.", 409, { code: "EMAIL_IN_USE" });
    const firmId = (await readInstall()).setup?.firmId ?? null;
    const user = { name, email, phone, password: await bcrypt.hash(password, 10), role: "owner", status: "active", firmId, mustChangePassword: body.mustChangePassword === true, createdAt: new Date() };
    const { insertedId } = await db.collection("users").insertOne(user).catch((error: unknown) => {
        if ((error as { code?: number }).code !== 11000) throw error;
        // Two requests at once: the second hits a unique index (the owner slot, or the same email the first just took).
        const email = (error as { keyPattern?: Record<string, unknown> }).keyPattern?.email;
        throw email ? new HttpError("A user with this email already exists.", 409, { code: "EMAIL_IN_USE" }) : new HttpError("The owner has already been created.", 409, { code: "OWNER_EXISTS" });
    });

    // Only one writer can claim the owner slot; the loser removes its account again.
    const claimed = await (await stateCollection()).updateOne(
        { _id: INSTALL_ID, setupCompletedAt: { $exists: false }, "setup.ownerId": { $exists: false } },
        { $set: { "setup.ownerId": insertedId } },
        { upsert: false },
    );
    if (claimed.modifiedCount === 0) {
        await db.collection("users").deleteOne({ _id: insertedId });
        throw new HttpError("The owner has already been created.", 409, { code: "OWNER_EXISTS" });
    }
    await recordAudit(SETUP_ACTOR, [{ firmId, action: "settings.update", item: "setup.owner", before: null, after: { ownerId: String(insertedId), email } }]);
    return { ownerId: String(insertedId) };
}

// ---- 4. firm ---------------------------------------------------------------------------------------------------------

function textField(form: FormData, name: string, max: number): string | undefined {
    const value = form.get(name);
    return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

/** Creates (or, on a repeat, updates) the one firm document, then stores name, contact and logo as the install's branding. */
export async function setupFirm(form: FormData) {
    const name = textField(form, "name", 200);
    if (!name) throw new HttpError("Enter your firm's name.", 400, { code: "VALIDATION", fields: { name: "Enter your firm's name." } });
    await ensureInstallDoc();
    const { db } = await connectToDatabase();
    const doc = await readInstall();
    const license = licenseState();
    const website = textField(form, "website", 200);

    let firmId = doc.setup?.firmId;
    if (!firmId) {
        const created = await db.collection("firms").insertOne({
            name, type: "distributor", ...(website ? { website } : {}),
            enableWhatsApp: license.kind === "active" && license.license.modules.includes("whatsapp-notifications"),
            createdAt: new Date(),
        });
        const claimed = await (await stateCollection()).updateOne(
            { _id: INSTALL_ID, setupCompletedAt: { $exists: false }, "setup.firmId": { $exists: false } },
            { $set: { "setup.firmId": created.insertedId } },
        );
        if (claimed.modifiedCount === 0) {
            await db.collection("firms").deleteOne({ _id: created.insertedId });
            firmId = (await readInstall()).setup?.firmId;
        } else {
            firmId = created.insertedId;
        }
    } else if (website) {
        await db.collection("firms").updateOne({ _id: firmId }, { $set: { website } });
    }
    if (!firmId) throw new HttpError("Setup is not open.", 404);

    const branding = new FormData();
    branding.set("firmName", name);
    for (const [from, to] of [["email", "email"], ["phone", "phone"], ["address", "address"]]) {
        const value = textField(form, from, 400);
        if (value) branding.set(to, value);
    }
    const logo = form.get("logo");
    if (logo instanceof File && logo.size > 0) branding.set("logo", logo);
    await updateBranding(branding, SETUP_ACTOR, String(firmId));

    // The owner may have been created first: tie the account to the firm now.
    await db.collection("users").updateOne({ role: "owner", firmId: null }, { $set: { firmId } });
    return { firmId: String(firmId) };
}

// ---- 5. integrations -------------------------------------------------------------------------------------------------

async function firmIdOrNull(): Promise<string | null> {
    const id = (await readInstall()).setup?.firmId;
    return id ? String(id) : null;
}

/** Saves WhatsApp or email settings, or records "skipped" (the related module then shows "Setup needed"). */
export async function setupIntegration(kind: "whatsapp" | "email", body: Record<string, unknown>): Promise<{ configured: boolean }> {
    if (body.skip === true) {
        await markSetup({ [`integrations.${kind}`]: "skipped" });
        return { configured: false };
    }
    const firmId = await firmIdOrNull();
    const result = kind === "whatsapp" ? await updateWhatsAppSettings(body, SETUP_ACTOR, firmId) : await updateEmailSettings(body, SETUP_ACTOR, firmId);
    await markSetup({ [`integrations.${kind}`]: "configured" });
    return result;
}

export async function setupTest(kind: IntegrationKind, to: unknown) {
    return testIntegration(kind, to, "setup");
}

// ---- 6. health -------------------------------------------------------------------------------------------------------

export interface HealthCheck {
    name: "db" | "replicaSet" | "storage" | "license" | "clock" | "whatsapp" | "email";
    ok: boolean;
    detail: string;
}

const CRITICAL: HealthCheck["name"][] = ["db", "replicaSet", "storage", "license", "clock"];

async function dbChecks(): Promise<HealthCheck[]> {
    try {
        const { db } = await connectToDatabase();
        await db.command({ ping: 1 });
        const hello = await db.admin().command({ hello: 1 });
        return [
            { name: "db", ok: true, detail: "The database answers." },
            hello.setName
                ? { name: "replicaSet", ok: true, detail: "Running as a replica set." }
                : { name: "replicaSet", ok: false, detail: "The database is not a replica set. Transfers and serial anchors need one." },
        ];
    } catch {
        return [
            { name: "db", ok: false, detail: "The database does not answer." },
            { name: "replicaSet", ok: false, detail: "Could not check the replica set." },
        ];
    }
}

function licenseChecks(): HealthCheck[] {
    const state = licenseState();
    const license: HealthCheck = state.kind !== "active"
        ? { name: "license", ok: false, detail: "No valid license key is installed." }
        : state.problem
            ? { name: "license", ok: false, detail: "The license key has a problem. Open the license page after setup." }
            : { name: "license", ok: true, detail: "License key is valid." };
    const clock: HealthCheck = state.kind === "active" && state.clock.suspect
        ? { name: "clock", ok: false, detail: "The server clock looks wrong. Check the date and time of this server." }
        : { name: "clock", ok: true, detail: "The server clock looks right." };
    return [license, clock];
}

async function integrationChecks(): Promise<HealthCheck[]> {
    const integrations = (await readInstall()).setup?.integrations ?? {};
    const settings = await readSettings();
    const check = (name: "whatsapp" | "email", set: boolean): HealthCheck =>
        set ? { name, ok: true, detail: "Saved." } : { name, ok: false, detail: integrations[name] === "skipped" ? "Setup needed (skipped for now)." : "Setup needed." };
    return [check("whatsapp", !!settings.whatsapp?.accessToken), check("email", !!settings.email?.host)];
}

/** The checks of step 6. Passing the critical ones marks the step done; WhatsApp and email never block it. */
export async function setupHealth(): Promise<{ checks: HealthCheck[] }> {
    const [dbs, storage, integrations] = await Promise.all([dbChecks(), testStorage(), integrationChecks()]);
    const checks: HealthCheck[] = [
        ...dbs,
        { name: "storage", ok: storage.ok, detail: storage.detail },
        ...licenseChecks(),
        ...integrations,
    ];
    if (checks.filter((check) => CRITICAL.includes(check.name)).every((check) => check.ok)) await markSetup({ healthOkAt: new Date() });
    return { checks };
}

// ---- 7. complete -----------------------------------------------------------------------------------------------------

/** Finishes setup: needs a license, the owner and the firm. Invalidates the code; the wizard can never run again. */
export async function completeSetup(now: Date = new Date()): Promise<{ redirect: string }> {
    const missing: StepKey[] = [];
    if (licenseState().kind !== "active") missing.push("license");
    if (!(await ownerExists())) missing.push("owner");
    if (!(await firmExists())) missing.push("firm");
    if (missing.length) throw new HttpError(`Finish these steps first: ${missing.join(", ")}.`, 409, { code: "SETUP_INCOMPLETE", missing });

    const firmId = (await readInstall()).setup?.firmId ?? null;
    await inTransaction(async (session) => {
        const result = await (await stateCollection()).updateOne(
            { _id: INSTALL_ID, setupCompletedAt: { $exists: false } },
            { $set: { setupCompletedAt: now, updatedAt: now }, $unset: { setupCodeHash: "", setupCodeSalt: "", setupCodeExpiresAt: "" } },
            { session },
        );
        if (result.matchedCount === 0) throw notFound();
        const { db } = await connectToDatabase();
        if (firmId) await db.collection("users").updateOne({ role: "owner", firmId: null }, { $set: { firmId } }, { session });
        await recordAudit(SETUP_ACTOR, [{ firmId, action: "settings.update", item: "setup.complete", before: { setupComplete: false }, after: { setupComplete: true } }], session);
    });
    resetSetupCache();
    invalidateAll();
    await removeCodeFile();
    return { redirect: "/login" };
}

// ---- routes ----------------------------------------------------------------------------------------------------------

type SetupHandler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<NextResponse>;

/**
 * Wraps a wizard route: checks that setup is open (else 404) and, unless `open`, the `X-Setup-Code` header; turns every
 * thrown error into the API's one error format.
 */
export function setupRoute(handler: SetupHandler, options: { open?: boolean } = {}): SetupHandler {
    return async (request, context) => {
        try {
            if (!options.open) await requireSetupAccess(request.headers.get("x-setup-code"), getClientIp(request));
            return await handler(request, context);
        } catch (error) {
            return errorResponse(error, "The setup step failed.");
        }
    };
}
