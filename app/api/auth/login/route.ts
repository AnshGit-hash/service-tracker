import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { SignJWT } from 'jose';
import { getJwtSecretKey } from '@/lib/auth';
import { ObjectId } from 'mongodb';

export async function POST(request: Request) {
  try {
    const { email, password } = await request.json();

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
    }

    const { db } = await connectToDatabase();

    // Find user by email
    const user = await db.collection('users').findOne({ email });

    // IMPORTANT: In a real app, hash and compare passwords securely!
    // This is a simplified check for demonstration purposes.
    if (!user || user.password !== password) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    
    // Fetch firm name if firmId exists
    const aggregationResult = await db.collection('users').aggregate([
      { $match: { _id: user._id } },
      {
        $lookup: {
          from: 'firms',
          localField: 'firmId',
          foreignField: '_id',
          as: 'firmInfo',
        },
      },
      {
        $unwind: {
          path: '$firmInfo',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          firmName: { $ifNull: ['$firmInfo.name', null] },
        },
      },
    ]).toArray();

    const userWithFirm = aggregationResult[0] || {};
    
    // Prepare the data to be included in the token
    const tokenPayload = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role, // This is the field causing the 403 error
      firmId: user.firmId ? user.firmId.toString() : null,
      firmName: userWithFirm.firmName,
    };
    
    // *** THIS IS THE IMPORTANT DEBUGGING STEP ***
    // This log will appear in the terminal where you ran `npm start`

    // Create the JWT
    const token = await new SignJWT(tokenPayload)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h') // Token expires in 1 hour
      .sign(await getJwtSecretKey());

    // Create the response
    const response = NextResponse.json({
      user: {
        ...tokenPayload,
      },
      token,
    });
    
    // Set the token in an HTTP-only cookie for security
    response.cookies.set({
      name: 'token',
      value: token,
      httpOnly: true,
      path: '/',
      maxAge: 3600, // 1 hour
    });

    return response;

  } catch (error) {
    console.error('Login failed:', error);
    return NextResponse.json({ error: 'Login failed due to an internal error' }, { status: 500 });
  }
}
