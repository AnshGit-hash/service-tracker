// lib/services/instance.service.ts
// The public facts of this install: GET /api/instance and GET /api/health (docs/API.md L4). Both are open to anyone, so they
// hold no business data and no secrets: the firm's public name, logo and contact, what the license switches on at the sign-in
// pages, and a problem code with the provider's contact when the license has one.

import { brand, isWhiteLabel } from "@/lib/branding";
import { edition, isSingleFirm } from "@/lib/edition";
import { readSettings } from "@/lib/integrations/settings-store";
import { loadSaasInstanceCert } from "@/lib/license/instance-cert";
import { appVersion } from "@/lib/license/revocation";
import { licenseState } from "@/lib/license/state";
import { connectToDatabase } from "@/lib/mongodb";
import { isSetupComplete } from "@/lib/services/setup.service";
import { testStorage } from "@/lib/services/ownerSettings.service";
import { getInstallFirm } from "@/lib/services/singleFirm.service";

const SAAS_PUBLIC_URL = "https://smarttcare.com";

interface ProviderContact {
    name: string;
    email: string | null;
    phone: string | null;
}

/** The license problem code and the provider's contact, or `{}` when the license is fine (or in SaaS). */
function licenseProblemFields(): { licenseProblem?: { code: string }; provider?: ProviderContact } {
    const state = licenseState();
    if (state.kind === "unlicensed") return { licenseProblem: { code: state.reason } };
    if (state.kind !== "active" || !state.problem) return {};
    const provider = state.license.payload.provider;
    return {
        licenseProblem: { code: state.problem.code },
        ...(provider ? { provider: { name: provider.name, email: provider.email ?? null, phone: provider.phone ?? null } } : {}),
    };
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
        ...licenseProblemFields(),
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

/** `{ ok, version, edition, db, storage, license }`; `ok` is false (and the route answers 503) when anything is down or the license has a problem. */
export async function getHealth() {
    const [db, storage] = await Promise.all([databaseStatus(), testStorage()]);
    const state = licenseState();
    const license: "ok" | "problem" | "n/a" = state.kind === "not-applicable" ? "n/a" : state.kind === "active" && !state.problem ? "ok" : "problem";
    const storageStatus: Part = storage.ok ? "ok" : "down";
    return { ok: db === "ok" && storageStatus === "ok" && license !== "problem", version: appVersion(), edition: edition(), db, storage: storageStatus, license };
}
