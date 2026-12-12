import { NextRequest, NextResponse } from 'next/server';
import { edition } from '@/lib/edition';

/**
 * Kept so an existing scheduler does not start failing. The monthly service-request count is now keyed by calendar month
 * (lib/entitlements/limits.ts), so it starts at 0 on the 1st with nothing to reset.
 */
export async function GET(req: NextRequest) {
  // SaaS-only route (lib/modules/routes.ts): it does not exist in a single-firm install.
  if (edition() !== 'saas') return NextResponse.json({ error: 'Not found.', code: 'EDITION_NOT_AVAILABLE' }, { status: 404 });
  const authHeader = req.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  return NextResponse.json({ success: true, message: "Monthly counts are computed per period; nothing to reset." });
}
