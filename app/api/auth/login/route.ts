import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { SignJWT } from 'jose';
import bcrypt from 'bcrypt';
import { getJwtSecretKey } from '@/lib/auth';
import { ObjectId } from 'mongodb';

export async function POST(request: Request) {
  try {
    // The 'identifier' can be either an email or a phone number.
    const { identifier, password } = await request.json();

    if (!identifier || !password) {
      return NextResponse.json({ error: 'Identifier and password are required' }, { status: 400 });
    }

    const { db } = await connectToDatabase();

    // Find user by either email or phone number.
    // The $or operator allows us to search for a document that matches any of the conditions.
    const user = await db.collection('users').findOne({
      $or: [{ email: identifier }, { phone: identifier }],
    });

    if (!user) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    // Compare submitted password with the stored hash.
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    // Check if the user's account is active.
    if (user.status !== 'active') {
      return NextResponse.json({ error: 'Your account is inactive. Please contact an administrator.' }, { status: 403 });
    }

    // Fetch firm name if firmId exists using an aggregation pipeline.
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
          preserveNullAndEmptyArrays: true, // Keep users even if they don't have a firm
        },
      },
      {
        $project: {
          firmName: { $ifNull: ['$firmInfo.name', null] },
        },
      },
    ]).toArray();

    const userWithFirm = aggregationResult[0] || {};

    // Prepare the data to be included in the JWT payload.
    const tokenPayload = {
      id: user._id.toString(),
      email: user.email,
      phone: user.phone,
      name: user.name,
      role: user.role,
      firmId: user.firmId ? user.firmId.toString() : null,
      firmName: userWithFirm.firmName,
    };

    // Create the JWT.
    const token = await new SignJWT(tokenPayload)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1d') // Token expires in 1 hour
      .sign(await getJwtSecretKey());

    // Create the response with user data and token.
    const response = NextResponse.json({
      user: {
        ...tokenPayload,
      },
      token,
    });

    // Set the token in an HTTP-only cookie for enhanced security.
    response.cookies.set({
      name: 'token',
      value: token,
      httpOnly: true,
      path: '/',
      maxAge: 3600, // 1 hour in seconds
    });

    return response;

  } catch (error) {
    console.error('Login failed:', error);
    return NextResponse.json({ error: 'Login failed due to an internal error' }, { status: 500 });
  }
}
