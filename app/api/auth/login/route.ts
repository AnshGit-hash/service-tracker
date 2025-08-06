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

    if (!user) {
        return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    // Compare submitted password with the stored hash
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    // Check if the user's status is active
    if (user.status !== 'active') {
        return NextResponse.json({ error: 'Your account is inactive. Please contact an administrator.' }, { status: 403 });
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
      phone: user.phone,
      name: user.name,
      role: user.role,
      firmId: user.firmId ? user.firmId.toString() : null,
      firmName: userWithFirm.firmName,
    };
    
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
