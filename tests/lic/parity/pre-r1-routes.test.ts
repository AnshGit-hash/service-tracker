import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { matchRoute, type HttpMethod } from "@/lib/modules/routes";
import { PRE_R1_ROUTES } from "./pre-r1";

const METHODS: HttpMethod[] = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];
/** Pre-R1 route files that were deliberately removed since. Adding one needs a decision. */
const REMOVED_ON_PURPOSE: string[] = [];

const pathnameOf = (file: string) =>
    "/" + path.dirname(file).split("/").slice(1).map((segment) => (/^\[.+\]$/.test(segment) ? "sample" : segment)).join("/");

describe("the frozen list of pre-R1 routes", () => {
    it("holds 161 route files", () => {
        expect(PRE_R1_ROUTES.size).toBe(161);
    });

    it("every one still exists, unless it is on the removed allowlist", () => {
        const missing = [...PRE_R1_ROUTES].filter((file) => !existsSync(path.join(process.cwd(), file)) && !REMOVED_ON_PURPOSE.includes(file));
        expect(missing).toEqual([]);
    });

    it("no pre-R1 route is masked out of SaaS by an edition rule", () => {
        const masked = [...PRE_R1_ROUTES].flatMap((file) =>
            METHODS.filter((method) => matchRoute(pathnameOf(file), method)?.editions.includes("saas") === false).map((method) => `${method} ${pathnameOf(file)}`),
        );
        expect(masked).toEqual([]);
    });
});
