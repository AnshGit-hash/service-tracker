// lib/services/instance.service.ts
// The public facts of this install: GET /api/instance and GET /api/health (docs/API.md L4). Both are open to anyone, so they
// hold no business data and no secrets: the firm's public name, logo and contact, what the license switches on at the sign-in
// pages, and a problem code with the provider's contact when the license has one.

import { brand, isWhiteLabel } from "@/lib/branding";
import { edition, isSingleFirm } from "@/lib/edition";
import { readSettings } from "@/lib/integrations/settings-store";
import { loadSaasInstanceCert } from "@/lib/license/instance-cert";
import { getProviderContact } from "@/lib/entitlements/provider";
import { unverifiedProviderHint } from "@/lib/license/provider-hint";
import { defaultLicenseSource } from "@/lib/license/source";
import { licenseState } from "@/lib/license/state";
import { connectToDatabase } from "@/lib/mongodb";
import { getClientIp } from "@/lib/security/client-ip";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError } from "@/lib/security/validation";
import { isSetupComplete } from "@/lib/services/setup.service";
import { testStorage } from "@/lib/services/ownerSettings.service";
import { getInstallFirm } from "@/lib/services/singleFirm.service";
import { appVersion, featureLine } from "@/lib/version";

const SAAS_PUBLIC_URL = "https://smarttcare.com";

interface ProviderContact {
    name: string;
    email: string | null;
    phone: string | null;
}

type ProviderFields = { provider?: ProviderContact; providerVerified?: boolean };

/**
 * The license problem code and the provider's contact, or `{}` when the license is fine (or in SaaS). The contact comes from the
 * verified license when there is one (`providerVerified: true`). When the key is unusable, the stored text is read without checking
 * the signature, so the problem page still has someone to call (`providerVerified: false`); then the install's own provider setting.
 */
async function licenseProblemFields(): Promise<{ licenseProblem?: { code: string } } & ProviderFields> {
    const state = licenseState();
    if (state.kind === "active") {
        if (!state.problem) return {};
        const provider = state.license.payload.provider;
        return {
            licenseProblem: { code: state.problem.code },
            ...(provider ? { provider: { name: provider.name, email: provider.email ?? null, phone: provider.phone ?? null }, providerVerified: true } : await fallbackProvider()),
        };
    }
    if (state.kind !== "unlicensed") return {};
    let hint: ProviderContact | null = null;
    try {
        hint = unverifiedProviderHint((await defaultLicenseSource().load()).texts);
    } catch {
        hint = null;
    }
    return { licenseProblem: { code: state.reason }, ...(hint ? { provider: hint, providerVerified: false } : await fallbackProvider()) };
}

/** The install's own provider setting (not part of any license), used when the license has no contact. */
async function fallbackProvider(): Promise<ProviderFields> {
    const provider = await getProviderContact().catch(() => null);
    return provider ? { provider, providerVerified: true } : {}; // set by this install's own admin, not read from a key
}

async function singleFirmFacts() {
    const state = licenseState();
    const [firm, settings] = await Promise.all([getInstallFirm(), readSettings()]);
    let contact: { email: string | null; phone: string | null; address: string | null } | undefined;
    if (firm) {
        const { db } = await connectToDatabase();
        const doc = await db.collection("firms").findOne({ _id: firm._id }, { projection: { email: 1, phone: 1, address: 1 } });
        if (doc && (doc.email || doc.phone || doc.address)) contact = { email: doc.email || null, phone: doc.phone || null, address: doc.address || null };
    }
    const brandNow = brand({ firmName: firm?.name, firmLogoUrl: settings.branding?.logoUrl, whiteLabel: isWhiteLabel() });
    const certificate = state.kind === "active" ? state.license.tokens.instanceCertJws : null;
    return {
        firmName: brandNow.name,
        logoUrl: settings.branding?.logoUrl ?? null,
        poweredBy: brandNow.poweredBy !== null,
        customerSignup: state.kind === "active" && state.license.modules.includes("customer-portal"),
        publicUrl: process.env.APP_PUBLIC_URL?.trim() ?? "",
        setupComplete: await isSetupComplete(),
        instanceCert: certificate,
        ...(contact ? { contact } : {}),
        ...(await licenseProblemFields()),
    };
}

export async function getInstanceInfo() {
    const common = { edition: edition(), apiVersion: 1, appVersion: appVersion() };
    if (!isSingleFirm()) {
        const platform = brand();
        return {
            ...common,
            firmName: platform.name,
            logoUrl: platform.logoUrl,
            poweredBy: false,
            customerSignup: true,
            publicUrl: SAAS_PUBLIC_URL,
            setupComplete: true,
            instanceCert: loadSaasInstanceCert() ? (process.env.SMARTCARE_INSTANCE_CERT ?? "").replace(/\s+/g, "") : null,
        };
    }
    return { ...common, ...(await singleFirmFacts()) };
}

type Part = "ok" | "down";

async function databaseStatus(): Promise<Part> {
    try {
        const { db } = await connectToDatabase();
        await db.command({ ping: 1 });
        return "ok";
    } catch {
        return "down";
    }
}

const HEALTH_CACHE_MS = 5000;
let pingCache: { at: number; db: Part; storage: Part } | null = null;

/** Test hook: forget the cached database and storage answers. */
export function resetHealthCache(): void {
    pingCache = null;
}

/** The two network pings are shared for a few seconds, whoever asks; the license is read from memory every time. */
async function pings(): Promise<{ db: Part; storage: Part }> {
    if (pingCache && Date.now() - pingCache.at < HEALTH_CACHE_MS) return pingCache;
    const [db, storage] = await Promise.all([databaseStatus(), testStorage()]);
    pingCache = { at: Date.now(), db, storage: storage.ok ? "ok" : "down" };
    return pingCache;
}

/**
 * `{ ok, version, featureLine, edition, db, storage, license }`; `ok` is false (and the route answers 503) when anything is down or the license
 * has a problem. Public, so the database and storage are pinged at most once every few seconds.
 */
export async function getHealth() {
    const { db, storage } = await pings();
    const state = licenseState();
    const license: "ok" | "problem" | "n/a" = state.kind === "not-applicable" ? "n/a" : state.kind === "active" && !state.problem ? "ok" : "problem";
    return { ok: db === "ok" && storage === "ok" && license !== "problem", version: appVersion(), featureLine: featureLine(), edition: edition(), db, storage, license };
}

const UNKNOWN_CLIENT_LIMIT = 600;
let warnedUnknownClient = false;

/**
 * Per-address limit for `/api/instance` (`/api/health` is never limited: it is answered from a 5-second cache, and a 429 would fail
 * a container probe). 60 a minute per address. When the address is unknown (no CLIENT_IP_HEADER, x-real-ip or x-forwarded-for) every
 * caller shares one bucket, so that bucket is much larger, and this is logged once. 429 when over. A limiter that cannot run
 * (database down) lets the request through.
 */
export async function limitPublicStatus(request: Request): Promise<void> {
    const ip = getClientIp(request);
    const unknown = ip === "unknown";
    if (unknown && !warnedUnknownClient) {
        warnedUnknownClient = true;
        console.warn("[instance] the client address is unknown (set CLIENT_IP_HEADER); all callers share one larger rate limit.");
    }
    try {
        await enforceRateLimits([{ scope: "public-instance:ip", subject: ip, limit: unknown ? UNKNOWN_CLIENT_LIMIT : 60, windowSeconds: 60 }]);
    } catch (error) {
        if (error instanceof HttpError && error.status === 429) throw error;
        console.error(`[instance] rate limit check failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
}
