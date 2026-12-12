// lib/version.ts
// What build is running (docs/ARCHITECTURE.md P2.13.2, P2.13.4, US-017). The package build sets these in the image:
//   SMARTCARE_APP_VERSION        full version, e.g. "2027.1.3" (a security patch build keeps its feature line)
//   SMARTCARE_FEATURE_LINE       the feature line, e.g. "2027.1" (default: the first two parts of the version)
//   SMARTCARE_FEATURE_LINE_DATE  when that line was released, YYYY-MM-DD
// The feature line is what the license's `updatesUntil` covers: a line is installable when its date is on or before `updatesUntil`.
// A patch build never changes the line or its date, so a firm past `updatesUntil` still gets security fixes for its own line.
// Nothing here ever refuses to run: an uncovered line only shows as a note on the license page (US-018).

const UNKNOWN = "unknown";
const LINE_FROM_VERSION = /^(\d+\.\d+)\.\d+(?:[-+].*)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The running version, shown on the license page, `/api/health`, and sent with the revocation check. */
export function appVersion(): string {
    return process.env.SMARTCARE_APP_VERSION?.trim() || process.env.npm_package_version || UNKNOWN;
}

/** The feature line of this build, or "unknown" when neither the image nor a three-part version says. */
export function featureLine(): string {
    const configured = process.env.SMARTCARE_FEATURE_LINE?.trim();
    if (configured) return configured;
    return LINE_FROM_VERSION.exec(appVersion())?.[1] ?? UNKNOWN;
}

/** Release date of the feature line (YYYY-MM-DD), or `null` when the build did not say or it is malformed. */
export function featureLineDate(): string | null {
    const value = process.env.SMARTCARE_FEATURE_LINE_DATE?.trim();
    return value && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;
}

export interface VersionInfo {
    version: string;
    featureLine: string;
    featureLineDate: string | null;
}

export function versionInfo(): VersionInfo {
    return { version: appVersion(), featureLine: featureLine(), featureLineDate: featureLineDate() };
}
