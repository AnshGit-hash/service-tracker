import { type NextRequest, NextResponse } from "next/server";
import { verifyJwtToken } from "@/lib/services/auth.service";
import { type DecodedToken } from "@/lib/models/user.model";

// Define a type for our authenticated API route handlers
type AuthenticatedApiHandler = (
  request: NextRequest,
  token: DecodedToken,
  context: { params: any }
) => Promise<NextResponse> | NextResponse;

// Define a type for allowed roles
type Role = 'masterAdmin' | 'firmAdmin' | 'employee' | 'customer' | "service-center" | "engineer";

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
 * @returns {Function} An API route handler function.
 */
export function withAuth(handler: AuthenticatedApiHandler, allowedRoles: Role[], requiredPermission?: string | string[]) {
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

    // 5. Check if the user's role is allowed
    if (!allowedRoles.includes(decodedToken.role)) {
        return NextResponse.json({ error: "Access denied. You do not have the required permissions." }, { status: 403 });
    }

    // 5b. Per-module permission check (employee accounts with an explicit permissions
    // list only — see JSDoc above)
    if (requiredPermission && decodedToken.role === 'employee' && decodedToken.permissions) {
        const required = Array.isArray(requiredPermission) ? requiredPermission : [requiredPermission];
        const hasAccess = required.some((key) => decodedToken.permissions!.includes(key));
        if (!hasAccess) {
            return NextResponse.json({ error: "Access denied. You do not have permission for this module." }, { status: 403 });
        }
    }

    // 6. (Future) Subscription logic will go here

    // 7. Unwrap params (Next.js 15 Fix)
    // context.params is now a Promise. We await it here so the individual handlers 
    // receive the plain object they expect.
    const params = await context.params;
    const unwrappedContext = { ...context, params };

    // 8. If all checks pass, execute the actual handler with unwrapped context
    return handler(request, decodedToken, unwrappedContext);
  };
}