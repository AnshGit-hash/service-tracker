// instrumentation.ts
// Next.js boot hook, called once when the server starts. Single-firm only: first applies pending schema migrations (a failure stops
// the boot, P2.13.2), then verifies the installed license now and every
// 6 hours (docs/ARCHITECTURE.md P2.10.3), tells the API guard how to see "setup finished" and, until it is, makes sure a setup
// code exists (P2.11.2). The SaaS edition does nothing here, so a missing license can never stop smarttcare.com.
// Apart from a failed migration, which stops the process, it never throws: a bad key only changes `licenseState()`.

export async function register(): Promise<void> {
    if (process.env.NEXT_RUNTIME !== "nodejs") return;
    if (process.env.SMARTCARE_EDITION !== "single-firm") return;
    try {
        await (await import("./lib/migrations")).migrateAtBoot();
    } catch (error) {
        // migrateAtBoot exits the process itself; this only catches a failure to load the module, which must stop the boot too.
        console.error(`[migrations] could not start: ${error instanceof Error ? error.message : "unknown error"}`);
        throw error;
    }
    try {
        const { startLicenseMonitor } = await import("./lib/license/state");
        const { defaultLicenseSource } = await import("./lib/license/source");
        await startLicenseMonitor(defaultLicenseSource());
    } catch (error) {
        console.error(`[license] boot check failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
        const { ensureSetupCode } = await import("./lib/services/setup.service");
        await ensureSetupCode();
    } catch (error) {
        console.error(`[setup] boot check failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
        (await import("./lib/services/dataExport.service")).startExportSweep();
    } catch (error) {
        console.error(`[export] sweep start failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
}
