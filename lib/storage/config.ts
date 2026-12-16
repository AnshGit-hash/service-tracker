/**
 * Object-storage settings (ARCHITECTURE P2.11.1). Nothing here reads the environment at import and nothing throws, so
 * importing it can never break an unrelated route; the secrets are checked only when a client is actually needed
 * (`lib/storage/client.ts`).
 *
 * Environment (the `MINIO_*` names are the legacy ones and keep working):
 *   STORAGE_PUBLIC_URL          public origin of the storage, no bucket (fallback MINIO_PUBLIC_URL)
 *   STORAGE_BUCKET              bucket name (default `smart-care`)
 *   STORAGE_USE_SSL             `true` = https. Normal meaning.
 *   MINIO_USE_SSL               legacy and INVERTED: `false` turns SSL on. Read only when STORAGE_USE_SSL is unset.
 *   STORAGE_LEGACY_PUBLIC_URLS  comma list of older public origins whose already-stored links must keep validating
 *   MINIO_ENDPOINT / MINIO_PORT / MINIO_ACCESS_KEY / MINIO_SECRET_KEY   connection, as before
 */

import { edition } from "@/lib/edition";

export const DEFAULT_BUCKET = "smart-care";

/** The SaaS install's storage origin. The ONLY place this host is written; used only by the SaaS edition. */
export const SAAS_LEGACY_STORAGE_ORIGIN = "https://storage.smarttcare.com";

type Env = Record<string, string | undefined>;

export interface StorageConfig {
    endPoint: string;
    port: number;
    useSSL: boolean;
    bucket: string;
    /** Public origin (no bucket, no trailing slash). */
    publicOrigin: string;
    /** `<publicOrigin>/<bucket>`: the prefix of every link this install creates. */
    publicBase: string;
    /** `publicBase` first, then the legacy bases (SaaS legacy origin in the SaaS edition, then STORAGE_LEGACY_PUBLIC_URLS). */
    acceptedBases: string[];
}

let sslWarningLogged = false;

/** Test hook: forget that the one-time deprecation warning was logged. */
export function resetStorageWarnings(): void {
    sslWarningLogged = false;
}

/**
 * The edition is a build fact, so the live environment goes through `edition()` (inlined by the build). A test can pass its own
 * env object to try the other edition.
 */
export function isSaasEdition(env: Env = process.env): boolean {
    if (env === process.env) return edition() !== "single-firm";
    return (env.SMARTCARE_EDITION?.trim() || "saas") !== "single-firm";
}

function parseBool(value: string): boolean {
    return ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
}

/**
 * STORAGE_USE_SSL wins (true = https). Otherwise the legacy MINIO_USE_SSL is read with its OLD inverted meaning
 * (`false` = SSL on, anything else = off) and a deprecation warning is logged once. Neither set = no SSL, as before.
 */
export function resolveUseSSL(env: Env = process.env): boolean {
    const modern = env.STORAGE_USE_SSL?.trim();
    if (modern) return parseBool(modern);
    const legacy = env.MINIO_USE_SSL;
    if (legacy === undefined || legacy === "") return false;
    if (!sslWarningLogged) {
        sslWarningLogged = true;
        console.warn("[storage] MINIO_USE_SSL is deprecated and inverted (false = SSL on). Set STORAGE_USE_SSL instead (true = SSL on).");
    }
    return legacy === "false";
}

const stripTrailingSlashes = (value: string) => value.trim().replace(/\/+$/, "");

/** A public origin written with or without the bucket and a trailing slash, as `<origin>/<bucket>`. */
function toBase(origin: string, bucket: string): string {
    const clean = stripTrailingSlashes(origin);
    return clean.endsWith(`/${bucket}`) ? clean : `${clean}/${bucket}`;
}

function derivedOrigin(endPoint: string, port: number, useSSL: boolean): string {
    const defaultPort = useSSL ? 443 : 80;
    return `${useSSL ? "https" : "http"}://${endPoint}${port === defaultPort ? "" : `:${port}`}`;
}

export function getStorageConfig(env: Env = process.env): StorageConfig {
    const bucket = env.STORAGE_BUCKET?.trim() || DEFAULT_BUCKET;
    const useSSL = resolveUseSSL(env);
    const endPoint = env.MINIO_ENDPOINT || "127.0.0.1";
    const port = parseInt(env.MINIO_PORT || "9000", 10);

    const configured = env.STORAGE_PUBLIC_URL?.trim() || env.MINIO_PUBLIC_URL?.trim();
    const saas = isSaasEdition(env);
    const publicOrigin = stripTrailingSlashes(configured || (saas ? SAAS_LEGACY_STORAGE_ORIGIN : derivedOrigin(endPoint, port, useSSL)));
    const publicBase = toBase(publicOrigin, bucket);

    const legacy = (env.STORAGE_LEGACY_PUBLIC_URLS ?? "").split(",").map((part) => part.trim()).filter(Boolean);
    if (saas) legacy.unshift(SAAS_LEGACY_STORAGE_ORIGIN);
    const acceptedBases = [...new Set([publicBase, ...legacy.map((origin) => toBase(origin, bucket))])];

    return { endPoint, port, useSSL, bucket, publicOrigin, publicBase, acceptedBases };
}

/** True when `url` points into this install's storage (the configured base or any accepted legacy base). */
export function isOwnStorageUrl(url: string, config: StorageConfig = getStorageConfig()): boolean {
    return config.acceptedBases.some((base) => url.startsWith(`${base}/`));
}

/** The object name inside the bucket for a link this install (or a legacy base) created, else null. */
export function objectNameFromUrl(url: string, config: StorageConfig = getStorageConfig()): string | null {
    const base = config.acceptedBases.find((candidate) => url.startsWith(`${candidate}/`));
    return base ? url.slice(base.length + 1) : null;
}

/** `<base>` prefixes for the on-site checks that need "starts with one of these". */
export function storageUrlBases(config: StorageConfig = getStorageConfig()): string[] {
    return config.acceptedBases;
}
