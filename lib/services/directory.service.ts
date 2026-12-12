// lib/services/directory.service.ts
// The company-code directory (SaaS only; docs/ARCHITECTURE.md P2.12, API.md L3) and the mobile connect QR (API.md L4).
// `directory` holds { _id: code, serverUrl, firmName, lid, active, updatedAt }. Only the license issuer writes it, in the same
// transaction as the license change. A lookup answers the same "unknown" for a code that never existed, one that is switched off and
// one that is not even shaped like a code, so codes cannot be probed.

import type { ClientSession, Collection } from "mongodb";
import { isIPv6 } from "node:net";
import { isSingleFirm } from "@/lib/edition";
import { licenseState } from "@/lib/license/state";
import { connectToDatabase } from "@/lib/mongodb";
import { getClientIp } from "@/lib/security/client-ip";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError } from "@/lib/security/validation";

export interface DirectoryEntry {
    _id: string;
    serverUrl: string;
    firmName: string;
    lid: string;
    active: boolean;
    updatedAt: Date;
}

const COLLECTION = "directory";
const CODE_FORMAT = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
const SAAS_ORIGIN = "https://smarttcare.com";
const LIMIT_PER_MINUTE = 20;
const UNKNOWN_CLIENT_LIMIT = 300;
const GLOBAL_LIMIT_PER_MINUTE = 2000;
let indexReady = false;

async function directory(): Promise<Collection<DirectoryEntry>> {
    const { db } = await connectToDatabase();
    const collection = db.collection<DirectoryEntry>(COLLECTION);
    if (!indexReady) {
        await collection.createIndex({ lid: 1 }); // also creates the collection before a transaction writes to it
        indexReady = true;
    }
    return collection;
}

/** Upper-cased code when it has the right shape (6 characters, no 0 O 1 I L), else `null`. */
export function normalizeCode(raw: unknown): string | null {
    if (typeof raw !== "string") return null;
    const code = raw.trim().toUpperCase();
    return CODE_FORMAT.test(code) ? code : null;
}

/** `{ serverUrl, firmName }` of an active entry, or `null` (unknown, inactive or malformed code: the caller cannot tell which). */
export async function lookupDirectory(rawCode: unknown): Promise<{ serverUrl: string; firmName: string } | null> {
    const code = normalizeCode(rawCode);
    if (!code) return null;
    const entry = await (await directory()).findOne({ _id: code, active: true }, { projection: { serverUrl: 1, firmName: 1 } });
    return entry ? { serverUrl: entry.serverUrl, firmName: entry.firmName } : null;
}

/** The address a limit is counted on: an IPv4 address as it is, an IPv6 address by its /64 (one household or host holds the whole /64). */
export function ipBucket(ip: string): string {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) return mapped[1];
    if (!isIPv6(ip)) return ip;
    const [head, tail = ""] = ip.toLowerCase().split("::");
    const first = head ? head.split(":") : [];
    const last = ip.includes("::") && tail ? tail.split(":") : [];
    const groups = ip.includes("::") ? [...first, ...Array<string>(8 - first.length - last.length).fill("0"), ...last] : first;
    return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/**
 * 20 lookups a minute per address (IPv6 per /64; 300 shared when the address is unknown), and 2,000 a minute across everyone, so
 * many addresses cannot enumerate codes together. 429 with `retryAfterSeconds` when over.
 */
export async function limitDirectoryLookups(request: Request): Promise<void> {
    const ip = getClientIp(request);
    await enforceRateLimits([{ scope: "directory:ip", subject: ipBucket(ip), limit: ip === "unknown" ? UNKNOWN_CLIENT_LIMIT : LIMIT_PER_MINUTE, windowSeconds: 60 }]);
    // Counted only after the per-address rule passed (review N3): `enforceRateLimits` counts every rule it is given, so putting both in
    // one call would let a single refused address use up the global cap for everyone. Other routes keep that behaviour on purpose.
    await enforceRateLimits([{ scope: "directory:all", subject: "all", limit: GLOBAL_LIMIT_PER_MINUTE, windowSeconds: 60 }]);
}

export interface DirectoryTarget {
    lid: string;
    /** The code this license had before the change (`null` = none). */
    previousCode: string | null;
    /** The code it has now (`null` = no directory entry wanted). */
    code: string | null;
    domains: string[];
    firmName: string;
    /** False when the license is revoked. */
    active: boolean;
}

/**
 * Makes the directory match a license version, inside the issuer's transaction: the new code is written (active unless the license
 * is revoked) and a code the license no longer uses is switched off, never deleted, so it cannot be handed to another firm by
 * accident. A code owned by another license fails with a duplicate-key error (the issuer maps it to DIRECTORY_CODE_TAKEN).
 */
export async function syncDirectory(target: DirectoryTarget, session: ClientSession): Promise<void> {
    const collection = await directory();
    const now = new Date();
    if (target.previousCode && target.previousCode !== target.code) {
        await collection.updateOne({ _id: target.previousCode, lid: target.lid }, { $set: { active: false, updatedAt: now } }, { session });
    }
    if (!target.code) return;
    const serverUrl = `https://${target.domains[0]}`;
    // Filter on the owning license too: an existing entry of another license makes the upsert insert the same _id, which fails.
    await collection.updateOne({ _id: target.code, lid: target.lid }, { $set: { serverUrl, firmName: target.firmName, active: target.active, updatedAt: now } }, { upsert: true, session });
}

/** Switches off every entry of a license (revocation). */
export async function deactivateDirectory(lid: string, session: ClientSession): Promise<void> {
    await (await directory()).updateMany({ lid, active: true }, { $set: { active: false, updatedAt: new Date() } }, { session });
}

export interface ConnectQr {
    qrText: string;
    directoryCode: string | null;
}

/** The text of the connect QR: the landing page of the server plus the origin the app should connect to (and the code, if any). */
export function buildConnectQr(origin: string, directoryCode: string | null): ConnectQr {
    const query = new URLSearchParams({ s: origin, ...(directoryCode ? { c: directoryCode } : {}) });
    return { qrText: `${origin}/connect?${query.toString()}`, directoryCode };
}

/** The SaaS connect QR: smarttcare.com, no code. */
export function saasConnectQr(): ConnectQr {
    return buildConnectQr(SAAS_ORIGIN, null);
}

/**
 * `GET /api/firm-admin/connect-qr`. Single-firm: this install's own origin (`APP_PUBLIC_URL`, never the request's Host header, which a
 * client controls) and the directory code of the verified license, if it has one. SaaS: smarttcare.com with no code.
 */
export function getConnectQr(): ConnectQr {
    if (!isSingleFirm()) return saasConnectQr();
    return buildConnectQr(publicOrigin(), licensedCode());
}

function licensedCode(): string | null {
    const state = licenseState();
    return state.kind === "active" ? (state.license.payload.directoryCode ?? null) : null;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The origin of `APP_PUBLIC_URL` when it is one the store app will accept: https (http only for localhost outside production).
 * 503 `PUBLIC_URL_MISSING` when it is unset or not a web address; 503 `PUBLIC_URL_NOT_HTTPS` when it is a web address on plain http
 * or another scheme. Either way the owner is told, instead of being shown a QR the app always refuses.
 */
function publicOrigin(): string {
    let url: URL;
    try {
        url = new URL(process.env.APP_PUBLIC_URL?.trim() ?? "");
    } catch {
        throw new HttpError("The public address of this server (APP_PUBLIC_URL) is not set.", 503, { code: "PUBLIC_URL_MISSING" });
    }
    const localDev = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname) && process.env.NODE_ENV !== "production";
    if (url.protocol !== "https:" && !localDev) {
        throw new HttpError("The public address of this server (APP_PUBLIC_URL) must start with https://, the mobile app only connects securely.", 503, { code: "PUBLIC_URL_NOT_HTTPS" });
    }
    return url.origin;
}
