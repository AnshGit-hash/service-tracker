import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { verifyJwtToken } from "@/lib/services/auth.service";
import { type DecodedToken } from "@/lib/models/user.model";
import { checksDisabled, enforcementMode } from "@/lib/entitlements/config";
import { edition } from "@/lib/edition";
import { licenseState } from "@/lib/license/state";
import { hostBindingRefusal } from "@/lib/handlers/host-binding";
import { logEntitlementError } from "@/lib/entitlements/fail-open";
import { EditionNotAvailableError, EntitlementError } from "@/lib/entitlements/errors";
import { NO_FIRM_VERSION, applyEnforcement, evaluateGuard, withVersionHeader } from "@/lib/entitlements/guard";
import { getEntitlements } from "@/lib/entitlements/resolver";
import { FIRM_BOUND_ROLES, type Edition, type Requirement } from "@/lib/modules/registry";
import { matchRoute, normalizePath, type RouteRule } from "@/lib/modules/routes";

// Define a type for our authenticated API route handlers
type AuthenticatedApiHandler = (
  request: NextRequest,
  token: DecodedToken,
  context: { params: any }
) => Promise<NextResponse> | NextResponse;

// Define a type for allowed roles
type Role = 'masterAdmin' | 'owner' | 'firmAdmin' | 'employee' | 'customer' | "service-center" | "engineer" | "branchManager";

// ---- single-firm gates (docs/ARCHITECTURE.md P2.3.1 step 5b). Both are inert in the SaaS edition. ----

/** Paths that work before setup is complete (and, for `/api/instance` and `/api/health`, whatever the license says). */
const SETUP_OPEN_PATHS = ["/api/setup", "/api/instance", "/api/health"];
/** Paths the owner can still use while the license is invalid, so the problem can be fixed. */
const LICENSE_RECOVERY_PATHS = ["/api/license", "/api/auth"];

const isUnder = (route: string, prefixes: string[]) => prefixes.some((prefix) => route === prefix || route.startsWith(`${prefix}/`));

type SetupCheck = () => Promise<boolean>;

// The check lives on a globalThis Symbol, like `licenseState`: Next bundles instrumentation and each route separately, so a
// module-level variable set at boot would not reach the routes. By default the real check (`isSetupComplete`, which caches:
// complete is permanent, not-complete is re-read every few seconds) is imported lazily, which also avoids an import cycle.
const SETUP_CHECK_KEY = Symbol.for("smartcare.setup.check");
type SetupHolder = { check?: SetupCheck };
const setupHolder = (): SetupHolder => ((globalThis as Record<symbol, SetupHolder>)[SETUP_CHECK_KEY] ??= {});

async function defaultSetupCheck(): Promise<boolean> {
    const { isSetupComplete } = await import("@/lib/services/setup.service");
    return isSetupComplete();
}

/** Overrides the "setup is complete" check (tests only; the gate does not need it). Returns the previous override, if any. */
export function setSetupCompleteCheck(check: SetupCheck | undefined): SetupCheck | undefined {
    const holder = setupHolder();
    const previous = holder.check;
    holder.check = check;
    return previous;
}

/** Fails closed: before setup there is no owner, so a check that cannot run must not open the API. */
async function setupIsComplete(): Promise<boolean> {
    try {
        return await (setupHolder().check ?? defaultSetupCheck)();
    } catch (error) {
        logEntitlementError("setupCheck", error);
        return false;
    }
}

function refuse(error: EntitlementError) {
    return NextResponse.json(error.toBody(), { status: error.status });
}

/** `SETUP_REQUIRED` / `LICENSE_INVALID` for a single-firm request, or null. The setup check fails closed; the other checks are logged and let the request through. */
async function singleFirmGateRefusal(route: string, role: Role | string, headers: { get(name: string): string | null }): Promise<NextResponse | null> {
    if (edition() !== "single-firm") return null;
    try {
        if (!isUnder(route, SETUP_OPEN_PATHS) && !(await setupIsComplete())) {
            return refuse(new EntitlementError(503, "SETUP_REQUIRED", "This server has not been set up yet."));
        }
        const license = licenseState();
        if (license.kind === "unlicensed" && !isUnder(route, ["/api/instance", "/api/health"]) && !(role === "owner" && isUnder(route, LICENSE_RECOVERY_PATHS))) {
            const reason = role === "owner" || role === "firmAdmin" ? { reason: license.reason } : {};
            return refuse(new EntitlementError(503, "LICENSE_INVALID", "License problem. Please contact your administrator.", reason));
        }
        const wrongHost = hostBindingRefusal(headers, route, role);
        if (wrongHost) return refuse(wrongHost);
    } catch (error) {
        logEntitlementError("singleFirmGate", error, `route=${route}`);
    }
    return null;
}

/** What a user who must change their password may still call: change it, sign out, and the public instance state. */
const PASSWORD_CHANGE_OPEN_PATHS = ["/api/profile/update", "/api/auth", "/api/instance", "/api/health"];

function passwordChangeRequired() {
    return NextResponse.json(
        { error: "You must set a new password before you continue.", code: "PASSWORD_CHANGE_REQUIRED" },
        { status: 403 },
    );
}

/** The route-table rule for a request with the route's `withAuth` options merged over it (an option that is set wins, the rest stays). */
function ruleFor(route: string, method: string, options?: WithAuthOptions): RouteRule | undefined {
    const base = matchRoute(route, method);
    if (!options || (options.module === undefined && options.readOnlySafe === undefined && options.editions === undefined)) return base;
    const merged: RouteRule = base ?? { pattern: route, module: null, readOnlySafe: false, editions: ["saas", "single-firm"], exempt: false };
    return {
        ...merged,
        ...(options.module !== undefined ? { module: options.module, alsoRequires: undefined } : {}),
        ...(options.readOnlySafe !== undefined ? { readOnlySafe: options.readOnlySafe } : {}),
        ...(options.editions !== undefined ? { editions: options.editions } : {}),
    };
}

/** Per-route override of the route table (lib/modules/routes.ts). `module: null` = core. */
export interface WithAuthOptions {
    module?: Requirement | null;
    readOnlySafe?: boolean;
    editions?: Edition[];
}

/**
 * A higher-order function to wrap API route handlers with authentication and role-based authorization.
 * This now supports both cookie-based auth for web and Bearer Token auth for mobile/APIs.
 * * UPDATED: Handles Next.js 15 async params by awaiting them before passing to the handler.
 *
 * @param {AuthenticatedApiHandler} handler - The actual API route logic to execute if authentication succeeds.
 * @param {Role[]} allowedRoles - An array of roles that are permitted to access this endpoint.
 * @param {string | string[]} [requiredPermission] - Module permission key(s) (any-of). Only
 *   enforced for role 'employee' with an explicit `permissions` list on their token — firmAdmin
 *   always has full access, and legacy employee tokens with no `permissions` array (predating
 *   this field) are left unrestricted. Other roles (engineer, etc.) have their own gating.
 * @param {WithAuthOptions} [options] - Overrides the module requirement from the route table. Absent = the route table decides.
 * @returns {Function} An API route handler function.
 */
export function withAuth(handler: AuthenticatedApiHandler, allowedRoles: Role[], requiredPermission?: string | string[], options?: WithAuthOptions) {
  return async (request: NextRequest, context: { params: any }) => {
    let tokenValue: string | undefined;

    // 1. Check for Bearer Token in Authorization header (for mobile apps/APIs)
    const authHeader = request.headers.get("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
        tokenValue = authHeader.substring(7); // Remove "Bearer " prefix
    }

    // 2. If no Bearer Token, fall back to checking for the cookie (for web app)
    if (!tokenValue) {
        const tokenCookie = request.cookies.get("token");
        if (tokenCookie) {
            tokenValue = tokenCookie.value;
        }
    }

    // 3. If no token is found in either location, reject the request
    if (!tokenValue) {
        return NextResponse.json({ error: "Authorization token not provided." }, { status: 401 });
    }

    // 4. Verify the found token
    const decodedToken = await verifyJwtToken(tokenValue);
    if (!decodedToken) {
        return NextResponse.json({ error: "Invalid or expired token." }, { status: 401 });
    }

    // 4b. Re-derive role/status/permissions/firmId from the database instead of
    // trusting the JWT's embedded claims for up to its full 24h lifetime. Without
    // this, deactivating an account or narrowing an employee's module permissions
    // has no effect until their existing token happens to expire. Session-grant
    // fields that have no DB representation (masterOverride, impersonatedBy,
    // isGracePeriod) are intentionally left as minted at login — they describe
    // the login event itself, not the account's current state.
    if (!ObjectId.isValid(decodedToken.id)) {
        return NextResponse.json({ error: "Invalid token." }, { status: 401 });
    }
    const { db } = await connectToDatabase();
    const dbUser = await db.collection("users").findOne(
        { _id: new ObjectId(decodedToken.id) },
        { projection: { role: 1, status: 1, permissions: 1, firmId: 1, branchId: 1, mustChangePassword: 1 } }
    );
    if (!dbUser) {
        return NextResponse.json({ error: "Account no longer exists." }, { status: 401 });
    }
    if (dbUser.status !== "active") {
        return NextResponse.json({ error: "Your account is inactive. Please contact an administrator." }, { status: 403 });
    }
    decodedToken.role = dbUser.role;
    decodedToken.firmId = dbUser.firmId ? dbUser.firmId.toString() : null;
    decodedToken.permissions = Array.isArray(dbUser.permissions) ? dbUser.permissions : undefined;
    decodedToken.branchId = dbUser.branchId ? dbUser.branchId.toString() : null;

    // 4c. An account the owner just created or reset must change its password first (T-174). A master-override session is exempt.
    if (dbUser.mustChangePassword === true && !decodedToken.masterOverride && !isUnder(normalizePath(request.nextUrl.pathname), PASSWORD_CHANGE_OPEN_PATHS)) {
        return passwordChangeRequired();
    }

    // 5. Edition role mask: single-firm has no masterAdmin, SaaS has no owner. Not rollout-gated: the edition is a build fact.
    if ((edition() === "single-firm" && decodedToken.role === "masterAdmin") || (edition() === "saas" && decodedToken.role === "owner")) {
        return NextResponse.json({ error: "Account not available" }, { status: 401 });
    }

    // 5a. Which module, edition and read-only class this route has: the explicit options, else the route table.
    // An unmapped path is treated as core (a missed mapping must not take production down) and logged.
    const mode = enforcementMode();
    const route = normalizePath(request.nextUrl.pathname);
    const rule = ruleFor(request.nextUrl.pathname, request.method, options);
    if (!rule && mode !== "off") console.warn(`[entitlements] unmapped route ${request.method} ${route}`);
    const guardContext = { firmId: decodedToken.firmId, route, method: request.method, role: decodedToken.role };
    // A route that does not exist in this edition is always a 404: the edition is a build fact, not a rollout switch.
    if (rule?.editions && !rule.editions.includes(edition())) return refuse(new EditionNotAvailableError());

    // 5. Check if the user's role is allowed. The owner passes wherever a firm admin does.
    if (!allowedRoles.includes(decodedToken.role) && !(decodedToken.role === "owner" && allowedRoles.includes("firmAdmin"))) {
        return NextResponse.json({ error: "Access denied. You do not have the required permissions." }, { status: 403 });
    }

    // 5b. Single-firm: not set up yet, or no valid license.
    const gateRefusal = await singleFirmGateRefusal(route, decodedToken.role, request.headers);
    if (gateRefusal) return gateRefusal;

    // 6. Firm entitlements: modules, login roles, mobile access and the subscription lifecycle (docs/ARCHITECTURE.md P2.3.1).
    // masterAdmin, customers and service centers are not bound to a firm and are never gated here. A user whose firm
    // document is missing is left as before (no entitlement checks). A check that cannot run (database error, bad
    // data) never fails the request: it is logged as `[entitlements] error` and the request goes on unchecked (review H2).
    let entitlementsVersion = NO_FIRM_VERSION;
    if (!checksDisabled() && decodedToken.firmId && FIRM_BOUND_ROLES.includes(decodedToken.role)) {
        try {
            const entitlements = await getEntitlements(decodedToken.firmId).catch((error: unknown) => {
                if (error instanceof Error && error.message === "Firm not found.") return null;
                throw error;
            });
            if (entitlements) {
                entitlementsVersion = entitlements.version;
                const refusal = applyEnforcement(
                    evaluateGuard({
                        ent: entitlements,
                        role: decodedToken.role,
                        requirement: rule?.module,
                        alsoRequires: rule?.alsoRequires,
                        method: request.method,
                        readOnlySafe: rule?.readOnlySafe,
                        mobileClient: !!authHeader?.startsWith("Bearer "),
                        masterOverride: decodedToken.masterOverride,
                        exempt: rule?.exempt,
                    }),
                    guardContext,
                );
                if (refusal) return withVersionHeader(refusal, entitlementsVersion);
            }
        } catch (error) {
            logEntitlementError("withAuth", error, `firm=${decodedToken.firmId} route=${route} method=${request.method}`);
        }
    }

    // 6b. Per-module permission check (employee accounts with an explicit permissions list only — see JSDoc above).
    // Runs after step 6 so a module that is off reports FEATURE_DISABLED rather than "no permission".
    if (requiredPermission && decodedToken.role === 'employee' && decodedToken.permissions) {
        const required = Array.isArray(requiredPermission) ? requiredPermission : [requiredPermission];
        const hasAccess = required.some((key) => decodedToken.permissions!.includes(key));
        if (!hasAccess) {
            return withVersionHeader(NextResponse.json({ error: "Access denied. You do not have permission for this module." }, { status: 403 }), entitlementsVersion);
        }
    }

    // 7. Unwrap params (Next.js 15 Fix)
    // context.params is now a Promise. We await it here so the individual handlers 
    // receive the plain object they expect.
    const params = await context.params;
    const unwrappedContext = { ...context, params };

    // 8. If all checks pass, execute the actual handler with unwrapped context
    const response = await handler(request, decodedToken, unwrappedContext);
    return checksDisabled() ? response : withVersionHeader(response, entitlementsVersion);
  };
}