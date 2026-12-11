import { guardPublic } from "@/lib/entitlements/guard-public";
import { NextResponse } from 'next/server';
import { handleLogin } from '@/lib/services/login.service';
import { isEntitlementError } from '@/lib/entitlements/errors';
import { isMobileClient } from '@/lib/services/login.service';
import { getClientIp } from '@/lib/security/client-ip';
import { errorResponse } from '@/lib/security/http';
import { clearRateLimit, enforceRateLimits } from '@/lib/security/rate-limit';
import { setSessionCookie } from '@/lib/security/session-cookie';
import { identifierKey } from '@/lib/utils/phone';
import { optionalString, readJsonObject, requireString } from '@/lib/security/validation';

// Every attempt is counted, including the ones that fall through to the master-admin password check,
// so guessing a master password through some other account is limited exactly like guessing that account's own.
const PER_IP = { limit: 60, windowSeconds: 900 };
const PER_IDENTIFIER = { limit: 10, windowSeconds: 900 };

export async function POST(request: Request) {
    const gate = await guardPublic({ route: "auth/login", method: "POST", gate: "setup-only" });
    if (gate) return gate;
    try {
        const body = await readJsonObject(request);
        const identifier = requireString(body.identifier, 'Identifier', 254).trim();
        const password = requireString(body.password, 'Password', 200);
        const selectedUserId = optionalString(body.selectedUserId, 'selectedUserId', 24);

        await enforceRateLimits([
            { scope: 'login:ip', subject: getClientIp(request), ...PER_IP },
            { scope: 'login:identifier', subject: identifierKey(identifier), ...PER_IDENTIFIER },
        ], 'Too many sign-in attempts. Please wait a few minutes and try again.');

        const result = await handleLogin(identifier, password, selectedUserId, { mobileClient: isMobileClient(request) });

        if ('action' in result && result.action === 'select_user') {
            return NextResponse.json(result, { status: 200 });
        }

        if ('user' in result && 'token' in result) {
            await clearRateLimit('login:identifier', identifierKey(identifier));
            const response = NextResponse.json({ user: result.user, token: result.token, ...('mustChangePassword' in result && result.mustChangePassword ? { mustChangePassword: true } : {}), ...('entitlements' in result && result.entitlements ? { entitlements: result.entitlements } : {}) });
            setSessionCookie(response, result.token);
            return response;
        }

        // Fallback for unexpected results
        throw new Error('An unexpected error occurred during login.');

    } catch (error) {
        if (isEntitlementError(error)) return NextResponse.json(error.toBody(), { status: error.status });
        return errorResponse(error, 'Login failed due to an internal error');
    }
}
