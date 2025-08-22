import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { SignJWT } from 'jose';
import bcrypt from 'bcrypt';
import { getJwtSecretKey } from '@/lib/auth';
import { ObjectId } from 'mongodb';

// A simple regex to check if the identifier is an email.
const isEmail = (identifier: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);

async function finalizeLogin(user: any, db: any) {
  // Check if the user's account is active.
  if (user.status !== 'active') {
    return NextResponse.json({ error: 'Your account is inactive. Please contact an administrator.' }, { status: 403 });
  }

  // Fetch firm name if firmId exists.
  let firmName = null;
  if (user.firmId) {
    const firm = await db.collection('firms').findOne({ _id: user.firmId });
    if (firm) {
      firmName = firm.name;
    }
  }

  // Prepare the data to be included in the JWT payload.
  const tokenPayload = {
    id: user._id.toString(),
    email: user.email,
    phone: user.phone,
    name: user.name,
    role: user.role,
    firmId: user.firmId ? user.firmId.toString() : null,
    firmName: firmName,
  };

  // Create the JWT.
  const token = await new SignJWT(tokenPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1d')
    .sign(await getJwtSecretKey());

  // Create the response with user data and token.
  const response = NextResponse.json({
    user: {
      ...tokenPayload,
    },
    token,
  });

  // Set the token in an HTTP-only cookie.
  response.cookies.set({
    name: 'token',
    value: token,
    httpOnly: true,
    path: '/',
    maxAge: 86400, // 1 day in seconds
  });

  return response;
}


export async function POST(request: Request) {
  try {
    // selectedUserId is for the second step of the login process
    const { identifier, password, selectedUserId } = await request.json();

    if (!identifier || !password) {
      return NextResponse.json({ error: 'Identifier and password are required' }, { status: 400 });
    }

    const { db } = await connectToDatabase();

    // --- Step 3: Finalize login with a selected user ID ---
    if (selectedUserId) {
      const user = await db.collection('users').findOne({ _id: new ObjectId(selectedUserId), phone: identifier });
      if (!user) {
        return NextResponse.json({ error: 'Selected user not found or phone number does not match.' }, { status: 401 });
      }
      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
      }
      return await finalizeLogin(user, db);
    }


    let user: any = null;
    const matchedUsers = [];

    if (isEmail(identifier)) {
      // --- Handle Email Login (Email is unique) ---
      const foundUser = await db.collection('users').findOne({ email: identifier });
      if (foundUser) {
        const isPasswordValid = await bcrypt.compare(password, foundUser.password);
        if (isPasswordValid) {
          user = foundUser;
        }
      }
    } else {
      // --- Step 1: Handle Phone Login and Detect Ambiguity ---
      const potentialUsers = await db.collection('users').find({ phone: identifier }).toArray();

      for (const potentialUser of potentialUsers) {
        const isPasswordValid = await bcrypt.compare(password, potentialUser.password);
        if (isPasswordValid) {
          matchedUsers.push(potentialUser);
        }
      }

      if (matchedUsers.length === 1) {
        user = matchedUsers[0];
      } else if (matchedUsers.length > 1) {
        // --- Step 1 Response: Ambiguity detected, send back choices ---
        const choices = await Promise.all(matchedUsers.map(async (u) => {
          let firmName = 'No Firm';
          if (u.firmId) {
            const firm = await db.collection('firms').findOne({ _id: u.firmId });
            if (firm) firmName = firm.name;
          }
          return {
            id: u._id.toString(),
            name: u.name,
            email: u.email,
            firmName: firmName
          }
        }));
        return NextResponse.json({ action: 'select_user', choices: choices }, { status: 200 });
      }
    }

    if (!user) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    return await finalizeLogin(user, db);

  } catch (error) {
    console.error('Login failed:', error);
    return NextResponse.json({ error: 'Login failed due to an internal error' }, { status: 500 });
  }
}
