// TEST SUPPORT ONLY. Gives a single-firm test a verified license in memory, so the resolver does not report "no license"
// (access blocked). Registers the test key (NODE_ENV=test only) and sets the license state exactly as a boot would.
// Call `useTestLicense()` in beforeEach and `releaseTestLicense()` in afterEach (single-firm tests only).
import { invalidateAll } from "@/lib/entitlements/cache";
import { signLicenseFromInput } from "@/lib/license/issuer";
import { computeLicenseState, setLicenseState, stopLicenseMonitor } from "@/lib/license/state";
import { clearTestPublicKeys, registerTestPublicKey } from "@/lib/license/trusted-keys";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "./test-keys";

export interface TestLicenseOptions {
    /** Default: every module. */
    modules?: string[];
    /** Default: no limits. */
    limits?: Partial<Record<string, number | null>>;
    lid?: string;
    seq?: number;
    domains?: string[];
}

export function useTestLicense(options: TestLicenseOptions = {}): void {
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    const limits = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null, ...options.limits };
    const signed = signLicenseFromInput(
        {
            firm: { legalName: "Test Firm" },
            domains: options.domains ?? ["firm.test"],
            hosting: "self",
            modules: options.modules ?? MODULE_KEYS,
            limits,
            updatesUntil: `${new Date().getUTCFullYear() + 5}-01-01`,
        },
        { lid: options.lid ?? "LIC-2026-0001", seq: options.seq ?? 1, issuedAt: new Date().toISOString().slice(0, 10) },
        { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID },
    );
    setLicenseState(computeLicenseState({ texts: [signed.licenseText] }, new Date(), undefined));
    invalidateAll();
}

export function releaseTestLicense(): void {
    stopLicenseMonitor();
    clearTestPublicKeys();
    invalidateAll();
}
