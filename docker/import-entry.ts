// Entry for the packaged importer (docker build compiles it to /app/bin/import-firm.mjs with esbuild).
// scripts/lic/import-firm.ts runs itself only when started as "import-firm.ts", so the bundle needs this small launcher.
// All arguments are passed through unchanged (the script owns its flags: --from, --db, --uri, --execute, --undo ...).
import { main } from "../scripts/lic/import-firm";

main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
        console.error(`Refusing to run: ${error instanceof Error ? error.message : error}`);
        process.exit(2);
    },
);
