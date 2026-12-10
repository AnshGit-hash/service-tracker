import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { LIMITS, LIMIT_KEYS, MODULES, MODULE_KEYS, REGISTRY_VERSION } from "@/lib/modules/registry";

/** The module registry (docs/API.md L1): no firm data, used by the plan screens and the license issuer. */
const getHandler = async () =>
    NextResponse.json({
        registryVersion: REGISTRY_VERSION,
        modules: MODULE_KEYS.map((key) => {
            const { prdCode, name, description, requires, permissionKey, adminOnly, editions } = MODULES[key];
            return { key, prdCode, name, description, requires, permissionKey, ...(adminOnly ? { adminOnly } : {}), editions };
        }),
        limits: LIMIT_KEYS.map((key) => {
            const { label, unit, period } = LIMITS[key];
            return { key, label, unit, period };
        }),
    });

export const GET = withAuth(getHandler, ["masterAdmin", "firmAdmin", "employee", "customer", "service-center", "engineer", "branchManager"]);
