import { jwtVerify, SignJWT } from "jose";
import { type DecodedToken } from "@/lib/models/user.model";

/**
 * Gets the JWT secret key from environment variables.
 * @returns {Uint8Array} The secret key encoded as a Uint8Array.
 * @throws {Error} If the JWT_SECRET_KEY environment variable is not set.
 */
export function getJwtSecretKey(): Uint8Array {
  const secret = process.env.JWT_SECRET_KEY;
  if (!secret) {
    throw new Error("JWT_SECRET_KEY is not set in environment variables");
  }
  return new TextEncoder().encode(secret);
}

/**
 * Verifies a JWT token and returns its decoded payload.
 * @param {string} token - The JWT token to verify.
 * @returns {Promise<DecodedToken | null>} A promise that resolves with the token's payload or null if verification fails.
 */
export async function verifyJwtToken(token: string): Promise<DecodedToken | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey());
    // FIX: Cast to 'unknown' first to satisfy TypeScript's strict type checking.
    // This confirms to the compiler that we are confident the payload matches the DecodedToken interface.
    return payload as unknown as DecodedToken;
  } catch (error) {
    return null;
  }
}

