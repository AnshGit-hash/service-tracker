import crypto from "crypto";
import type { Collection, Db } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError } from "@/lib/security/validation";

type Counter = { _id: string; count: number; expiresAt: Date };

export type RateLimitRule = {
    /** What is being limited, e.g. "login:ip". Part of the stored key. */
    scope: string;
    /** The value the limit is per (an IP, a phone, an account). Hashed before it is stored. */
    subject: string;
    limit: number;
    windowSeconds: number;
};

let indexReady: Promise<void> | null = null;

function counters(db: Db): Collection<Counter> {
    return db.collection<Counter>("rateLimits");
}

/** One-off TTL index so Mongo deletes expired counters by itself. Created lazily; a failure only means cleanup lags. */
function ensureIndex(db: Db): Promise<void> {
    if (!indexReady) {
        indexReady = counters(db)
            .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
            .then(() => undefined)
            .catch(() => {
                indexReady = null;
            });
    }
    return indexReady;
}

function keyFor(rule: Pick<RateLimitRule, "scope" | "subject">): string {
    return `${rule.scope}:${crypto.createHash("sha256").update(rule.subject.toLowerCase()).digest("hex").slice(0, 32)}`;
}

/**
 * Fixed-window counter in Mongo. Counts this attempt and reports whether it is within the limit.
 * The window starts at the first attempt and the whole update is a single atomic operation.
 */
async function hit(db: Db, rule: RateLimitRule): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const now = new Date();
    const nextExpiry = new Date(now.getTime() + rule.windowSeconds * 1000);
    const run = () =>
        counters(db).findOneAndUpdate(
            { _id: keyFor(rule) },
            [
                {
                    $set: {
                        count: { $cond: [{ $gt: [now, { $ifNull: ["$expiresAt", new Date(0)] }] }, 1, { $add: [{ $ifNull: ["$count", 0] }, 1] }] },
                        expiresAt: { $cond: [{ $gt: [now, { $ifNull: ["$expiresAt", new Date(0)] }] }, nextExpiry, "$expiresAt"] },
                    },
                },
            ],
            { upsert: true, returnDocument: "after" }
        );

    let doc;
    try {
        doc = await run();
    } catch (error: any) {
        // Two first-ever attempts racing on the upsert: the loser retries as a plain update.
        if (error?.code !== 11000) throw error;
        doc = await run();
    }
    if (!doc) return { allowed: true, retryAfterSeconds: 0 };
    const retryAfterSeconds = Math.max(1, Math.ceil((doc.expiresAt.getTime() - now.getTime()) / 1000));
    return { allowed: doc.count <= rule.limit, retryAfterSeconds };
}

/**
 * Counts one attempt against every rule and throws a 429 (with a Retry-After hint) when any is exceeded.
 * Every rule is counted even when an earlier one has tripped, so a blocked caller cannot probe the others for free.
 */
export async function enforceRateLimits(rules: RateLimitRule[], message = "Too many attempts. Please try again later."): Promise<void> {
    const { db } = await connectToDatabase();
    await ensureIndex(db);
    let retry = 0;
    for (const rule of rules) {
        const result = await hit(db, rule);
        if (!result.allowed) retry = Math.max(retry, result.retryAfterSeconds);
    }
    if (retry > 0) throw new HttpError(message, 429, { retryAfterSeconds: retry });
}

/**
 * Like [enforceRateLimits] but answers instead of throwing: true when this attempt is within every limit.
 * For checks that should quietly stop working under flood rather than fail the whole request.
 */
export async function withinRateLimits(rules: RateLimitRule[]): Promise<boolean> {
    try {
        await enforceRateLimits(rules);
        return true;
    } catch (error) {
        if (error instanceof HttpError && error.status === 429) return false;
        throw error;
    }
}

/** Forgets a counter, e.g. after a successful login so a legitimate user isn't left near the limit. */
export async function clearRateLimit(scope: string, subject: string): Promise<void> {
    const { db } = await connectToDatabase();
    await counters(db).deleteOne({ _id: keyFor({ scope, subject }) });
}
