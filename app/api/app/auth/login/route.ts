import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import bcrypt from "bcryptjs";

// You will need to install bcrypt: npm install bcryptjs @types/bcryptjs

export async function POST(request: Request) {
  try {
    const { email, password } = await request.json();

    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
    }

    const { db } = await connectToDatabase();

    // Find user by username
    const user = await db.collection("users").findOne({ email });

    if (!user) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    // IMPORTANT: Compare the hashed password
    // The password in your database should be hashed.
    // The script I provided earlier did not hash passwords, you would need to update them.
    // For this example, let's assume plain text for now, but in production, use bcrypt.
    
    // Example with plain text (NOT RECOMMENDED FOR PRODUCTION):
    if (password !== user.password) {
        return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }
    
    // Example with bcrypt (RECOMMENDED FOR PRODUCTION):
    // const isPasswordValid = await bcrypt.compare(password, user.password);
    // if (!isPasswordValid) {
    //   return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    // }


    // Remove password from the response object for security
    const { password: _, ...userWithoutPassword } = user;

    // TODO: Implement a proper JWT token generation strategy
    const token = `mock_token_${user._id}_${Date.now()}`;

    return NextResponse.json({
      user: userWithoutPassword,
      token,
    });
    
  } catch (error) {
    console.error("Login failed:", error);
    return NextResponse.json({ error: "An unexpected error occurred during login." }, { status: 500 });
  }
}