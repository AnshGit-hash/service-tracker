// scripts/lic/sign-license.ts
// Offline license signer for the Founder's laptop, for when the SaaS server is down (docs/ARCHITECTURE.md P2.10.2, P2.10.6).
// It uses the same validation and payload builder as the issuer endpoint, so the signed payload has the same semantics.
//
//   LICENSE_SIGNING_KEY_FILE=/path/to/key.pem npx tsx scripts/lic/sign-license.ts \
//       --input acme.json --lid LIC-2026-0007 --seq 1 [--supersedes 1] [--issued-at 2026-12-10] [--out acme-license.txt]
//
// `acme.json` has the same shape as the POST /api/master-admin/licenses body. The private key comes only from
// LICENSE_SIGNING_KEY or LICENSE_SIGNING_KEY_FILE. The file is printed to stdout when --out is not given.
// Tell the register afterwards: the offline path does not write to the `licenses` collection.

import { readFileSync, writeFileSync } from "node:fs";
import { generateDirectoryCode, loadSigningKey, signLicenseFromInput, summarizePayload } from "../../lib/license/issuer";

function arg(name: string): string | undefined {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : undefined;
}

function main(): void {
    const input = arg("input");
    const lid = arg("lid");
    const seq = Number(arg("seq"));
    if (!input || !lid || !Number.isInteger(seq) || seq < 1) {
        console.error("Usage: sign-license.ts --input <file.json> --lid <LIC-YYYY-NNNN> --seq <n> [--supersedes <n>] [--issued-at YYYY-MM-DD] [--out <file>]");
        process.exit(2);
    }
    const supersedes = arg("supersedes") ? Number(arg("supersedes")) : null;
    const issuedAt = arg("issued-at") ?? new Date().toISOString().slice(0, 10);
    const raw = JSON.parse(readFileSync(input, "utf8"));
    const directoryCode = raw.directory?.enabled ? (raw.directory.code ?? generateDirectoryCode()) : null;
    const signed = signLicenseFromInput(raw, { lid, seq, supersedes, issuedAt, directoryCode }, loadSigningKey());
    const out = arg("out");
    if (out) writeFileSync(out, signed.licenseText, { mode: 0o600 });
    else process.stdout.write(signed.licenseText);
    console.error(JSON.stringify(summarizePayload(signed.payload), null, 2));
}

main();
