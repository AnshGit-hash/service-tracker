// lib/license/source.ts
// Default `LicenseSource` for a single-firm install (docs/ARCHITECTURE.md P2.10.3): the license text comes from
// `SMARTCARE_LICENSE_FILE` when it is set, otherwise from the `installState` document. Whatever is loaded is only text:
// it is verified by `computeLicenseState`, never trusted because of where it was stored.

import { readFile } from "node:fs/promises";
import { formatLicenseFile } from "./format";
import type { LicenseInputs, LicenseSource } from "./state";

export const INSTALL_ID = "install";

export async function installState() {
    const { connectToDatabase } = await import("@/lib/mongodb");
    const { db } = await connectToDatabase();
    return db.collection<InstallStateDoc & { _id: string }>("installState");
}

export interface InstallStateDoc {
    licenseJws?: unknown;
    instanceCertJws?: unknown;
    lid?: unknown;
    highestSeq?: unknown;
    lastSeenAt?: unknown;
    problem?: { code?: unknown; since?: unknown; seq?: unknown; lastMismatchAt?: unknown } | null;
    revocation?: { lid?: unknown; seq?: unknown; status?: unknown; checkedAt?: unknown } | null;
}

/** `installState` stores the two tokens (or the whole file text in `licenseJws`). Returns file text, or `null` if nothing is stored. */
function textFromInstallState(doc: InstallStateDoc): string | null {
    const license = typeof doc.licenseJws === "string" ? doc.licenseJws : null;
    if (!license) return null;
    if (license.includes("-----BEGIN")) return license;
    const cert = typeof doc.instanceCertJws === "string" ? doc.instanceCertJws : null;
    return cert ? formatLicenseFile({ licenseJws: license.trim(), instanceCertJws: cert.trim() }) : null;
}

async function readLicenseFile(path: string): Promise<string[]> {
    try {
        return [await readFile(path, "utf8")];
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
    }
}

function parseProblem(value: InstallStateDoc["problem"]): LicenseInputs["problem"] {
    if (!value || typeof value.code !== "string" || !(value.since instanceof Date)) return null;
    return {
        code: value.code,
        since: value.since,
        ...(typeof value.seq === "number" ? { seq: value.seq } : {}),
        ...(value.lastMismatchAt instanceof Date ? { lastMismatchAt: value.lastMismatchAt } : {}),
    };
}

function parseRevocation(value: InstallStateDoc["revocation"]): LicenseInputs["revocation"] {
    if (!value || typeof value.lid !== "string" || typeof value.seq !== "number" || !(value.checkedAt instanceof Date)) return null;
    return value.status === "active" || value.status === "revoked" || value.status === "superseded" || value.status === "unknown" ? { lid: value.lid, seq: value.seq, status: value.status, checkedAt: value.checkedAt } : null;
}

export function defaultLicenseSource(): LicenseSource {
    return {
        async load(): Promise<LicenseInputs> {
            const doc: InstallStateDoc = (await (await installState()).findOne({ _id: INSTALL_ID })) ?? {};
            const filePath = process.env.SMARTCARE_LICENSE_FILE?.trim();
            const stored = textFromInstallState(doc);
            const texts = filePath ? await readLicenseFile(filePath) : stored ? [stored] : [];
            return {
                texts,
                installedLid: typeof doc.lid === "string" ? doc.lid : null,
                highestSeq: typeof doc.highestSeq === "number" ? doc.highestSeq : null,
                lastSeenAt: doc.lastSeenAt instanceof Date ? doc.lastSeenAt : null,
                problem: parseProblem(doc.problem),
                revocation: parseRevocation(doc.revocation),
            };
        },
        async recordProblem(problem): Promise<void> {
            await (await installState()).updateOne({ _id: INSTALL_ID }, { $set: { problem } });
        },
        async noteMismatch(at): Promise<void> {
            await (await installState()).updateOne({ _id: INSTALL_ID, "problem.code": "WRONG_DOMAIN" }, { $max: { "problem.lastMismatchAt": at } });
        },
        async raiseHighestSeq(lid, seq): Promise<void> {
            await (await installState()).updateOne({ _id: INSTALL_ID }, { $max: { highestSeq: seq }, $setOnInsert: { lid } }, { upsert: true });
        },
        async recordProblemOnce(problem): Promise<Date> {
            const collection = await installState();
            // Atomic first-writer-wins: only writes when no problem with this code and license seq is stored yet.
            await collection.updateOne(
                { _id: INSTALL_ID, $nor: [{ "problem.code": problem.code, "problem.seq": problem.seq }] },
                { $set: { problem: { code: problem.code, since: problem.since, seq: problem.seq, lastMismatchAt: problem.since } } },
            );
            const doc = await collection.findOne({ _id: INSTALL_ID });
            return doc?.problem?.since instanceof Date ? doc.problem.since : problem.since;
        },
        async saveRevocation(revocation): Promise<void> {
            await (await installState()).updateOne({ _id: INSTALL_ID }, { $set: { revocation } });
        },
        async touch(now: Date): Promise<void> {
            await (await installState()).updateOne({ _id: INSTALL_ID }, { $max: { lastSeenAt: now } });
        },
    };
}
