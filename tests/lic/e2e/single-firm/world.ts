// T-205 shared support for the single-firm e2e suite. Real route handlers, real signed JWTs, the local test MongoDB.
// Only WhatsApp, e-mail, storage and PDF generation are mocked by the individual files (and tests/ws/setup.ts).
// The license is installed the same way a customer does it: signed with the test key, verified, written to installState by
// `installLicense`, and loaded into memory by `refreshLicenseState(defaultLicenseSource())`.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { ObjectId } from "mongodb";
import { invalidateAll } from "@/lib/entitlements/cache";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { resetHostProblems } from "@/lib/handlers/host-binding";
import { invalidateSettingsCache } from "@/lib/integrations/settings-store";
import { installLicense } from "@/lib/license/install";
import { signLicenseFromInput } from "@/lib/license/issuer";
import { defaultLicenseSource } from "@/lib/license/source";
import { refreshLicenseState, setLicenseState, stopLicenseMonitor } from "@/lib/license/state";
import { resetTamperReports } from "@/lib/license/tamper";
import { clearTestPublicKeys, registerTestPublicKey } from "@/lib/license/trusted-keys";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { resetSetupCache, SETUP_ACTOR } from "@/lib/services/setup.service";
import { getDb, resetAll } from "../../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../../fixtures/test-keys";
import { call, signToken, type Call, type RouteModule } from "../harness";

export { call, signToken };
export type { Call, RouteModule };

export const HOST = "firm.test";
export const OWNER_PW = "Owner-pass-12345";
export const ADMIN_PW = "Admin-pass-12345";
export const EMP_PW = "emp-pass-123456";
export const SETTINGS_KEY = Buffer.alloc(32, 7).toString("base64");

const ENV_KEYS = [
    "SMARTCARE_EDITION", "APP_PUBLIC_URL", "SETTINGS_ENCRYPTION_KEY", "SETUP_CODE_FILE", "SMARTCARE_LICENSE_FILE", "SMARTCARE_INSTANCE_CERT",
    "ENTITLEMENTS_ENFORCEMENT", "LIMITS_ENFORCEMENT", "TRUSTED_HOST_HEADER", "SMARTCARE_TRUST_TEST_KEY", "LICENSE_SIGNING_KEY", "LICENSE_SIGNING_KEY_FILE",
    "LICENSE_SIGNING_KID", "STORAGE_USE_SSL", "MINIO_USE_SSL", "STORAGE_PUBLIC_URL", "MINIO_PUBLIC_URL", "STORAGE_ENDPOINT", "MINIO_ENDPOINT", "STORAGE_LEGACY_PUBLIC_URLS",
] as const;
const saved: Record<string, string | undefined> = {};

/** Saves the environment the suite touches, then sets a clean single-firm one (enforcement variables UNSET = what an install gets by default). */
export function envBegin(edition: "single-firm" | "saas" = "single-firm"): string {
    for (const key of ENV_KEYS) {
        saved[key] = process.env[key];
        delete process.env[key];
    }
    const codeFile = path.join(mkdtempSync(path.join(tmpdir(), "t205-")), "setup-code.txt");
    process.env.SMARTCARE_EDITION = edition;
    process.env.APP_PUBLIC_URL = `https://${HOST}`;
    process.env.SETTINGS_ENCRYPTION_KEY = SETTINGS_KEY;
    process.env.SETUP_CODE_FILE = codeFile;
    return codeFile;
}

export function envEnd(): void {
    stopLicenseMonitor();
    setLicenseState({ kind: "pending" });
    clearTestPublicKeys();
    for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
    resetSetupCache();
    invalidateAll();
}

export interface IssueOptions {
    lid?: string;
    seq?: number;
    modules?: string[];
    limits?: Partial<Record<"employees" | "engineers" | "monthlyServiceRequests" | "products" | "storageGb" | "branches", number | null>>;
    domains?: string[];
    warnDays?: number;
    whiteLabel?: boolean;
    revocationCheck?: boolean;
    updatesUntil?: string;
    legalName?: string;
    provider?: { name: string; email?: string; phone?: string };
    kid?: string;
    privateKeyPem?: string;
    issuedAt?: string;
}

/** A license file signed with the test key (or the one given). Trusted only because `registerTestPublicKey` was called under NODE_ENV=test. */
export function issueText(options: IssueOptions = {}) {
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    const limits = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null, ...options.limits };
    return signLicenseFromInput(
        {
            firm: { legalName: options.legalName ?? "Acme Electronics Pvt Ltd" },
            domains: options.domains ?? [HOST],
            hosting: "self",
            modules: options.modules ?? MODULE_KEYS,
            limits,
            updatesUntil: options.updatesUntil ?? `${new Date().getUTCFullYear() + 5}-01-01`,
            whiteLabel: options.whiteLabel ?? false,
            revocationCheck: options.revocationCheck ?? false,
            ...(options.warnDays !== undefined ? { warnDays: options.warnDays } : {}),
            ...(options.provider ? { provider: options.provider } : {}),
        },
        { lid: options.lid ?? "LIC-2026-0001", seq: options.seq ?? 1, issuedAt: options.issuedAt ?? new Date().toISOString().slice(0, 10) },
        { privateKeyPem: options.privateKeyPem ?? TEST_PRIVATE_KEY_PEM, kid: options.kid ?? TEST_KID },
    );
}

/** Simulates a process restart: forgets every in-memory fact, then boots from the database exactly as instrumentation.ts does. */
export async function restartProcess(): Promise<void> {
    stopLicenseMonitor();
    resetSetupCache();
    resetHostProblems();
    resetTamperReports();
    invalidateAll();
    invalidateSettingsCache();
    await refreshLicenseState(defaultLicenseSource());
}

export interface Person {
    id: ObjectId;
    token: string;
    email: string;
    phone: string;
    role: string;
}

let phoneSeq = 0;
export async function mkUser(role: string, firmId: ObjectId | null, password: string, extra: Record<string, unknown> = {}): Promise<Person> {
    const db = await getDb();
    const _id = new ObjectId();
    const email = `${role}-${_id}@acme.test`.toLowerCase();
    const phone = `98${String(30_000_000 + ++phoneSeq).padStart(8, "0")}`;
    await db.collection("users").insertOne({ _id, role, name: `${role} ${String(_id).slice(-4)}`, email, phone, password: await bcrypt.hash(password, 4), status: "active", firmId, createdAt: new Date(), ...extra });
    return { id: _id, email, phone, role, token: await signToken({ id: String(_id), role, name: role }) };
}

export interface Install {
    firmId: ObjectId;
    owner: Person;
    admin: Person;
    employee: Person;
    otherFirmId: ObjectId;
    otherFirmAdmin: Person;
}

export interface SeedOptions extends IssueOptions {
    /** Leave setup unfinished (no setupCompletedAt). */
    incomplete?: boolean;
    /** Do not install a license (the install is "MISSING"). */
    noLicense?: boolean;
}

/**
 * A finished single-firm install: one firm, an owner, a firm admin and an employee, the license installed through the real
 * install path, setup completed. A second firm document and admin exist only to prove tenancy (a real install never has one).
 */
export async function seedInstall(options: SeedOptions = {}): Promise<Install> {
    setSetupCompleteCheck(undefined);
    await resetAll();
    invalidateAll();
    resetSetupCache();
    resetHostProblems();
    resetTamperReports();
    invalidateSettingsCache();
    const db = await getDb();
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    const firmId = new ObjectId();
    await db.collection("firms").insertOne({ _id: firmId, name: "Acme Electronics", type: "distributor", enableWhatsApp: false, createdAt: new Date() });
    const otherFirmId = new ObjectId();
    await db.collection("firms").insertOne({ _id: otherFirmId, name: "Some Other Firm", type: "distributor", createdAt: new Date() });
    const owner = await mkUser("owner", firmId, OWNER_PW);
    const admin = await mkUser("firmAdmin", firmId, ADMIN_PW);
    const employee = await mkUser("employee", firmId, EMP_PW);
    const otherFirmAdmin = await mkUser("firmAdmin", otherFirmId, ADMIN_PW);
    await db.collection("installState").insertOne({
        _id: "install" as never,
        installedAt: new Date(),
        usedRecoveryNonces: [],
        schemaVersion: 1,
        setup: { firmId, ownerId: owner.id },
        ...(options.incomplete ? {} : { setupCompletedAt: new Date() }),
    } as never);
    if (!options.noLicense) await installLicense(issueText(options).licenseText, SETUP_ACTOR);
    else await restartProcess();
    resetSetupCache();
    return { firmId, owner, admin, employee, otherFirmId, otherFirmAdmin };
}

export const installDoc = async () => (await getDb()).collection("installState").findOne({ _id: "install" as never }) as Promise<any>;
export const auditActions = async (action: string) => (await getDb()).collection("entitlementAudit").find({ action }).toArray();

/** Calls a handler as `person` (cookie token) on the licensed host. */
export function as(route: RouteModule, person: Person | null, method: string, url: string, opts: { body?: unknown; params?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<Call> {
    return call(route, method, url, { token: person?.token, body: opts.body, params: opts.params, headers: { host: HOST, ...(opts.headers ?? {}) } });
}
