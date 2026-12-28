// The API route files that existed before R1 (`git ls-tree -r --name-only 11ac843 app/api`, route.ts only), frozen in
// pre-r1-routes.json. The parity suites may skip a route only if it is NOT in this list and is single-firm only: a pre-R1
// route can never be skipped, whatever its rule says (pre-r1-routes.test.ts also fails if one is masked out of SaaS).
import { readFileSync } from "node:fs";
import path from "node:path";
import { MODULES } from "@/lib/modules/registry";
import { matchRoute } from "@/lib/modules/routes";

export const PRE_R1_ROUTES: ReadonlySet<string> = new Set(JSON.parse(readFileSync(path.join(__dirname, "pre-r1-routes.json"), "utf8")) as string[]);

/** Routes of a module added after R1 that is off until switched on: there is no older guard to compare them with. */
export function isOptInRoute(pathname: string, method: string): boolean {
    const requirement = matchRoute(pathname, method)?.module;
    return typeof requirement === "string" && MODULES[requirement].optIn === true;
}

/** `file` is repo-relative (`app/api/.../route.ts`). */
export function isNewSingleFirmOnlyRoute(file: string, pathname: string, method: string): boolean {
    const normalized = file.split(path.sep).join("/");
    return !PRE_R1_ROUTES.has(normalized) && matchRoute(pathname, method)?.editions.includes("saas") === false;
}
