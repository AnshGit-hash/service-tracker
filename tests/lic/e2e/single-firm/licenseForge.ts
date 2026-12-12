// T-205 test support: signs licenses that the issuer would never produce (another edition, unknown module names), with the TEST key,
// to prove the install refuses or ignores them.
import { buildLicensePayload } from "@/lib/license/issuer";
import { formatLicenseFile, JWS_TYP, parseLicenseFile, signCompactJws } from "@/lib/license/format";
import { registerTestPublicKey } from "@/lib/license/trusted-keys";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { HOST } from "./world";
import { TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../../fixtures/test-keys";

export { buildLicensePayload };

export function signCompactJwsFor(options: { edition: "saas" | "single-firm"; lid: string; seq: number; modules?: string[]; domains?: string[]; kid?: string; privateKeyPem?: string }): string {
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    const payload: any = buildLicensePayload(
        {
            firm: { legalName: "Acme Electronics Pvt Ltd" },
            domains: options.domains ?? [HOST],
            hosting: "self",
            modules: MODULE_KEYS,
            limits: { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null },
            updatesUntil: `${new Date().getUTCFullYear() + 5}-01-01`,
            whiteLabel: false,
            revocationCheck: false,
            warnDays: 7,
        } as never,
        { lid: options.lid, seq: options.seq, issuedAt: new Date().toISOString().slice(0, 10) },
    );
    payload.edition = options.edition;
    if (options.modules) payload.modules = options.modules;
    const key = { privateKeyPem: options.privateKeyPem ?? TEST_PRIVATE_KEY_PEM, kid: options.kid ?? TEST_KID };
    const licenseJws = signCompactJws({ typ: JWS_TYP.license, kid: key.kid, payload, privateKeyPem: key.privateKeyPem });
    const instanceCertJws = signCompactJws({
        typ: JWS_TYP.instance,
        kid: key.kid,
        payload: { v: 1, lid: payload.lid, seq: payload.seq, edition: payload.edition, domains: payload.domains, firmName: payload.firm.legalName, whiteLabel: payload.whiteLabel, issuedAt: payload.issuedAt },
        privateKeyPem: key.privateKeyPem,
    });
    return formatLicenseFile({ licenseJws, instanceCertJws });
}

/** Rebuilds a license file with one character of one token changed (never a whitespace or a dot). */
export function mutateToken(text: string, which: "license" | "certificate", index: number): string {
    const tokens = parseLicenseFile(text)!;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const key = which === "license" ? "licenseJws" : "instanceCertJws";
    const token = tokens[key];
    const original = token[index];
    const replacement = original === "." ? "A" : alphabet[(alphabet.indexOf(original) + 1) % alphabet.length];
    return formatLicenseFile({ ...tokens, [key]: token.slice(0, index) + replacement + token.slice(index + 1) });
}
