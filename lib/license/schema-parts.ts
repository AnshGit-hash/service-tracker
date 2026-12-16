// lib/license/schema-parts.ts
// Shared zod fragments for the signed payloads. Pure.

import { z } from "zod";

/** A calendar date `YYYY-MM-DD` that really exists. */
export const dateString = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => {
        const d = new Date(`${value}T00:00:00Z`);
        return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
    }, "not a real date");

/** License id such as `LIC-2026-0007`, or `SAAS` for the Founder's own instance certificate. */
export const lidString = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/);

/** Lower-case host name (no scheme, port or wildcard). IP literals are not accepted. */
export const hostName = z
    .string()
    .max(253)
    .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/, "not a lower-case host name");

export const domainList = z
    .array(hostName)
    .min(1)
    .max(20)
    .refine((list) => new Set(list).size === list.length, "duplicate domain");
