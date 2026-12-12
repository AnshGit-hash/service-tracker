// Entry for `smartcare upgrade` (docker build compiles it to /app/bin/license-coverage.mjs with esbuild).
// Prints ONE json line with the verified license state of this install:
//   {"status":"active","updatesUntil":"YYYY-MM-DD","problem":null}
// "status" is the state kind the app computes. A revoked license is NOT a separate kind: it is kind "active" with problem "REVOKED"
// (a wrong domain and a superseded key are problem codes too: WRONG_DOMAIN, SUPERSEDED), so "problem" is printed as well. The upgrade
// command refuses newer feature lines for REVOKED (fixes for the installed line still install) and ignores the other codes.
// It reads the database and verifies the key exactly like the running app (computeLicenseState); it writes nothing. GET /api/license
// is not used because it needs an owner session, which a command-line tool does not have.
// Makes this file a module, so its `main` does not clash with the one in other script files under tsc.
export {};

process.env.SMARTCARE_EDITION = "single-firm";

async function main(): Promise<number> {
    const { defaultLicenseSource } = await import("../lib/license/source");
    const { computeLicenseState } = await import("../lib/license/state");
    const inputs = await defaultLicenseSource().load();
    const state = computeLicenseState(inputs, new Date(), process.env.APP_PUBLIC_URL);
    const active = state.kind === "active";
    let problem: string | null = active ? (state.problem?.code ?? null) : null;
    // computeLicenseState reports WRONG_DOMAIN ahead of REVOKED, so a revoked copy on a wrong domain would show only the domain problem
    // and be allowed newer lines. The stored revocation answer (same lid and seq, revocationCheck on) is read here and wins: revoked is
    // the stronger fact. (lib/license is not changed for this.)
    if (active && problem === "WRONG_DOMAIN") {
        const payload = state.license.payload;
        const answer = inputs.revocation;
        if (payload.revocationCheck && answer && answer.lid === payload.lid && answer.seq === payload.seq && answer.status === "revoked") problem = "REVOKED";
    }
    console.log(
        JSON.stringify({
            status: state.kind,
            updatesUntil: active ? state.license.payload.updatesUntil : null,
            problem,
        }),
    );
    return 0;
}

main().then(
    (code) => process.exit(code),
    (error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    },
);
