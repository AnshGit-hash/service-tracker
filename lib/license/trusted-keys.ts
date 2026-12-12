// lib/license/trusted-keys.ts
// Public keys the app trusts to verify signed objects (docs/ARCHITECTURE.md P2.10.2). `kid -> SPKI PEM`.
// Only PUBLIC keys live here. The private key never enters the repository or a package.
// No test key material lives in lib/**: tests register theirs with `registerTestPublicKey` (NODE_ENV=test only).

/**
 * PRODUCTION public keys. PLACEHOLDER: intentionally empty until the Founder runs the key ceremony (PLAN T-186,
 * `scripts/lic/gen-keypair.ts`). Two slots (current + next) let the key be rotated. Add entries like:
 *   "sc-lic-2026-1": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n",
 * Until then no real license can verify, which is the safe default.
 */
export const PRODUCTION_PUBLIC_KEYS: Readonly<Record<string, string>> = {};

const testKeys = new Map<string, string>();

function assertTestEnv(): void {
    // Next inlines NODE_ENV="production" in builds, so an install cannot switch this on from its environment.
    if (process.env.NODE_ENV !== "test") throw new Error("Test license keys can only be registered when NODE_ENV is 'test'.");
}

/** Test setup only: trust a test public key. Throws unless `NODE_ENV === "test"`. */
export function registerTestPublicKey(kid: string, pem: string): void {
    assertTestEnv();
    testKeys.set(kid, pem);
}

/** Test teardown only: forget all registered test keys. Throws unless `NODE_ENV === "test"`. */
export function clearTestPublicKeys(): void {
    assertTestEnv();
    testKeys.clear();
}

/** The trusted `kid -> SPKI PEM` map right now: the production keys, plus any test keys registered under NODE_ENV=test. */
export function trustedPublicKeys(): Record<string, string> {
    return process.env.NODE_ENV === "test" ? { ...PRODUCTION_PUBLIC_KEYS, ...Object.fromEntries(testKeys) } : { ...PRODUCTION_PUBLIC_KEYS };
}
