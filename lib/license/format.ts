// lib/license/format.ts
// The license file and compact-JWS primitives (docs/ARCHITECTURE.md P2.10.1). Pure, no I/O. Node's built-in crypto only.
//
// A license file holds two compact JWS tokens (EdDSA / Ed25519) in two armored blocks:
//
//   -----BEGIN SMARTCARE LICENSE-----
//   <license JWS>
//   -----END SMARTCARE LICENSE-----
//   -----BEGIN SMARTCARE INSTANCE CERTIFICATE-----
//   <instance-cert JWS>
//   -----END SMARTCARE INSTANCE CERTIFICATE-----

import { createPrivateKey, sign } from "node:crypto";

/** One `typ` per kind of signed object, always checked, so one kind can never stand in for another (P2.15-2). */
export const JWS_TYP = {
    license: "smartcare-license+jws",
    instance: "smartcare-instance+jws",
    recovery: "smartcare-recovery+jws",
    revocation: "smartcare-revocation+jws",
} as const;

export type JwsTyp = (typeof JWS_TYP)[keyof typeof JWS_TYP];

export interface JwsHeader {
    alg: "EdDSA";
    kid: string;
    typ: JwsTyp;
}

/** Upper bound for one token. A real license is well under 4 KB. */
export const MAX_TOKEN_LENGTH = 16_384;

const LICENSE_BLOCK = "SMARTCARE LICENSE";
const INSTANCE_BLOCK = "SMARTCARE INSTANCE CERTIFICATE";
const COMPACT_JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export interface LicenseFileTokens {
    licenseJws: string;
    instanceCertJws: string;
}

function blockBody(text: string, label: string): string | null {
    const re = new RegExp(`-----BEGIN ${label}-----([\\s\\S]*?)-----END ${label}-----`, "g");
    const matches = [...text.matchAll(re)];
    if (matches.length !== 1) return null; // missing or duplicated
    // Pasting often wraps long lines: whitespace inside a block carries no information.
    return matches[0][1].replace(/\s+/g, "");
}

/**
 * Splits a license file into its two tokens. Text outside the blocks is ignored (an email around the key is fine).
 * Returns `null` when a block is missing, duplicated, or does not hold a well-formed compact JWS.
 */
export function parseLicenseFile(text: string): LicenseFileTokens | null {
    if (typeof text !== "string" || text.length > MAX_TOKEN_LENGTH * 3) return null;
    const normalised = text.replace(/^﻿/, "");
    const licenseJws = blockBody(normalised, LICENSE_BLOCK);
    const instanceCertJws = blockBody(normalised, INSTANCE_BLOCK);
    if (!licenseJws || !instanceCertJws) return null;
    if (licenseJws.length > MAX_TOKEN_LENGTH || instanceCertJws.length > MAX_TOKEN_LENGTH) return null;
    if (!COMPACT_JWS.test(licenseJws) || !COMPACT_JWS.test(instanceCertJws)) return null;
    return { licenseJws, instanceCertJws };
}

/** Builds the two-block file text (used by the issuer, T-172, and by tests). Tokens are wrapped at 64 columns. */
export function formatLicenseFile(tokens: LicenseFileTokens): string {
    const wrap = (token: string) => token.match(/.{1,64}/g)!.join("\n");
    return (
        `-----BEGIN ${LICENSE_BLOCK}-----\n${wrap(tokens.licenseJws)}\n-----END ${LICENSE_BLOCK}-----\n` +
        `-----BEGIN ${INSTANCE_BLOCK}-----\n${wrap(tokens.instanceCertJws)}\n-----END ${INSTANCE_BLOCK}-----\n`
    );
}

const b64u = (bytes: Buffer): string => bytes.toString("base64url");

/**
 * Decodes one base64url segment, strictly. Node's decoder is lenient (it ignores the unused trailing bits of the last
 * character), which would let a key with a changed last character still verify. Re-encoding and comparing makes the
 * encoding canonical, so changing ANY character of a token changes the decoded bytes or is rejected.
 */
export function decodeSegment(segment: string): Buffer | null {
    const bytes = Buffer.from(segment, "base64url");
    return b64u(bytes) === segment ? bytes : null;
}

export interface DecodedJws {
    /** `header.payload`, exactly the bytes that were signed. */
    signingInput: Buffer;
    headerJson: unknown;
    payloadBytes: Buffer;
    signature: Buffer;
}

/** Splits and decodes a compact JWS without trusting anything in it. `null` = malformed. */
export function decodeCompactJws(token: string): DecodedJws | null {
    if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH || !COMPACT_JWS.test(token)) return null;
    const [h, p, s] = token.split(".");
    const headerBytes = decodeSegment(h);
    const payloadBytes = decodeSegment(p);
    const signature = decodeSegment(s);
    if (!headerBytes || !payloadBytes || !signature || signature.length !== 64) return null;
    let headerJson: unknown;
    try {
        headerJson = JSON.parse(headerBytes.toString("utf8"));
    } catch {
        return null;
    }
    return { signingInput: Buffer.from(`${h}.${p}`, "ascii"), headerJson, payloadBytes, signature };
}

/**
 * Signs a payload as a compact JWS (EdDSA). Used by the issuer and the offline CLI (T-172) and by the tests. The private
 * key (PKCS#8 PEM) is always supplied by the caller from env or a file, never stored here.
 */
export function signCompactJws(args: { typ: JwsTyp; kid: string; payload: unknown; privateKeyPem: string }): string {
    const header: JwsHeader = { alg: "EdDSA", kid: args.kid, typ: args.typ };
    const h = b64u(Buffer.from(JSON.stringify(header), "utf8"));
    const p = b64u(Buffer.from(JSON.stringify(args.payload), "utf8"));
    const signature = sign(null, Buffer.from(`${h}.${p}`, "ascii"), createPrivateKey(args.privateKeyPem));
    return `${h}.${p}.${b64u(signature)}`;
}
