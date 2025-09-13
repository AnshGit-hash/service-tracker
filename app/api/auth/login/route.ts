import { NextResponse } from 'next/server';
import { handleLogin } from '@/lib/services/login.service';

export async function POST(request: Request) {
    try {
        const { identifier, password, selectedUserId } = await request.json();

        if (!identifier || !password) {
            return NextResponse.json({ error: 'Identifier and password are required' }, { status: 400 });
        }

        const result = await handleLogin(identifier, password, selectedUserId);

        if ('action' in result && result.action === 'select_user') {
            return NextResponse.json(result, { status: 200 });
        }
        
        if ('user' in result && 'token' in result) {
            const response = NextResponse.json({ user: result.user, token: result.token });
            response.cookies.set({
                name: 'token',
                value: result.token,
                httpOnly: true,
                path: '/',
                maxAge: 86400, // 1 day
            });
            return response;
        }

        // Fallback for unexpected results
        throw new Error('An unexpected error occurred during login.');

    } catch (error) {
        const message = error instanceof Error ? error.message : 'Login failed due to an internal error';
        console.error('Login failed:', error);
        return NextResponse.json({ error: message }, { status: 401 });
    }
}
