import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';

export async function GET(req: NextRequest) {
  // 1. Security Check: Validate the Authorization header
  // This ensures that only Vercel Cron (or you manually) can trigger this endpoint
  const authHeader = req.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  try {
    const { db } = await connectToDatabase();

    // 2. Perform the Reset
    // Update ALL documents in the 'firms' collection
    // Set 'monthlyRequestCount' to 0
    const result = await db.collection('firms').updateMany(
      {}, // Empty filter matches all firms
      { $set: { monthlyRequestCount: 0 } }
    );

    console.log(`Cron Job Success: Reset monthly counts for ${result.modifiedCount} firms.`);

    return NextResponse.json({ 
      success: true, 
      message: `Monthly counts reset for ${result.modifiedCount} firms.` 
    });

  } catch (error: any) {
    console.error('Cron Job Failed:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}