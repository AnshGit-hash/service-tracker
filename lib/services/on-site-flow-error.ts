/** A problem the caller can fix (bad input, wrong state, not allowed). Its message is safe to show; the API answers with `status` (400 unless a subclass says otherwise). */
export class OnSiteFlowError extends Error {
    constructor(message: string, public readonly status: number = 400, public readonly code?: string) {
        super(message);
    }
}

/** The ticket (or something it needs) doesn't exist, or isn't visible to this caller. Answers 404. */
export class OnSiteNotFoundError extends OnSiteFlowError {
    constructor(message: string) {
        super(message, 404);
    }
}

/** The caller is signed in but not allowed to do this. Answers 403. */
export class OnSiteForbiddenError extends OnSiteFlowError {
    constructor(message: string) {
        super(message, 403);
    }
}

/** An outside service (WhatsApp) refused or failed. Answers 502. */
export class OnSiteUpstreamError extends OnSiteFlowError {
    constructor(message: string) {
        super(message, 502);
    }
}
