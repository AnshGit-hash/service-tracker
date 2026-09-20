/** A problem the caller can fix (bad input, wrong state, not allowed). Its message is safe to show, and the API answers 400. */
export class OnSiteFlowError extends Error {}
