// lib/auth.ts
import { jwtVerify, SignJWT } from "jose";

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
  // Encode the secret key to be used by the 'jose' library
  return new TextEncoder().encode(secret);
}

/**
 * Verifies a JWT token.
 * @param {string} token - The JWT token to verify.
 * @returns {Promise<any>} A promise that resolves with the token's payload if verification is successful.
 */
export async function verifyJwtToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey());
    return payload;
  } catch (error) {
    return null;
  }
}
