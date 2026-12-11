/**
 * Shows the setup code of a single-firm install that has not finished setup (docs/ARCHITECTURE.md P2.11.2).
 *
 *   npx tsx scripts/lic/print-setup-code.ts            show the code from SETUP_CODE_FILE (default /data/setup-code.txt)
 *   npx tsx scripts/lic/print-setup-code.ts --new      issue a new code (the old one stops working) and show it
 *
 * The database keeps only a hash of the code, so the plain code can be shown only from the file written when it was made.
 * Needs the install's environment (MONGODB_URI, MONGODB_DB). Exits with 1 when setup is already complete.
 */
process.env.SMARTCARE_EDITION = "single-firm";

async function main(): Promise<number> {
    const { isSetupComplete, issueSetupCode, readCodeFile } = await import("../../lib/services/setup.service");
    if (await isSetupComplete()) {
        console.error("Setup is already complete. There is no setup code.");
        return 1;
    }
    const wantNew = process.argv.includes("--new");
    const saved = wantNew ? null : await readCodeFile();
    if (saved) {
        console.log(saved.trim());
        return 0;
    }
    const { code, expiresAt } = await issueSetupCode();
    console.log(`${code}\nValid until ${expiresAt.toISOString()}`);
    return 0;
}

main()
    .then((status) => process.exit(status))
    .catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    });
