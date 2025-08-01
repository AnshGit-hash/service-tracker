import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { SignJWT } from 'jose';
import bcrypt from 'bcrypt';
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

    // --- START DEBUGGING LOGS ---

    if (!user) {
      console.log(`[DEBUG] Login failed: No user found for email: ${email}`);
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    console.log(`[DEBUG] User found for email: ${email}`);
    console.log(`[DEBUG] Password from login form: "${password}"`);
    console.log(`[DEBUG] Hashed password from DB: "${user.password}"`);

    // Compare submitted password with the stored hash
    const isPasswordValid = await bcrypt.compare(password, user.password);

    console.log(`[DEBUG] bcrypt.compare result: ${isPasswordValid}`);

    // --- END DEBUGGING LOGS ---

    if (!isPasswordValid) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    // Check if the user's status is active
    if (user.status !== 'active') {
        return NextResponse.json({ error: 'Your account is inactive. Please contact an administrator.' }, { status: 403 });
    }
    
    // ... (rest of the function is the same)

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
    
    const tokenPayload = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      firmId: user.firmId ? user.firmId.toString() : null,
      firmName: userWithFirm.firmName,
    };
    
    const token = await new SignJWT(tokenPayload)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(await getJwtSecretKey());

    const response = NextResponse.json({
      user: {
        ...tokenPayload,
      },
      token,
    });
    
    response.cookies.set({
      name: 'token',
      value: token,
      httpOnly: true,
      path: '/',
      maxAge: 3600,
    });

    return response;

  } catch (error) {
    console.error('Login failed:', error);
    return NextResponse.json({ error: 'Login failed due to an internal error' }, { status: 500 });
  }
}