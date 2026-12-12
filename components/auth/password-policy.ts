// components/auth/password-policy.ts
// The password rule the web shows before it calls the API. The server is the source of truth (docs/ARCHITECTURE.md P2.9.3,
// lib/services/owner.service.ts passwordPolicyError); this copy only gives a clear message without a round trip.
//   - single-firm, owner or firm admin: 12+ characters with letters and digits
//   - anyone else: 6+ characters (today's rule)

import { isFirmAdminRole } from "@/lib/auth/roles";
import { isSingleFirm } from "@/lib/edition";

export const STRICT_MIN_PASSWORD_LENGTH = 12;
export const DEFAULT_MIN_PASSWORD_LENGTH = 6;

export interface PasswordPolicy {
    minLength: number;
    requireLettersAndDigits: boolean;
    /** One line for the form's help text. */
    hint: string;
}

/** The policy for an account of `role`. `singleFirm` defaults to the build's edition. */
export function passwordPolicyFor(role: string | null | undefined, singleFirm: boolean = isSingleFirm()): PasswordPolicy {
    if (singleFirm && isFirmAdminRole(role)) {
        return {
            minLength: STRICT_MIN_PASSWORD_LENGTH,
            requireLettersAndDigits: true,
            hint: `At least ${STRICT_MIN_PASSWORD_LENGTH} characters, with both letters and digits.`,
        };
    }
    return { minLength: DEFAULT_MIN_PASSWORD_LENGTH, requireLettersAndDigits: false, hint: `At least ${DEFAULT_MIN_PASSWORD_LENGTH} characters.` };
}

/** Passwords for accounts the owner creates (firm admins): always the strict rule, the owner is the one signed in. */
export const FIRM_ADMIN_PASSWORD_POLICY: PasswordPolicy = passwordPolicyFor("firmAdmin", true);

/** A message for the first thing wrong with `password`, or null when it passes. */
export function validatePassword(password: string, policy: PasswordPolicy): string | null {
    if (password.length < policy.minLength) return `Password must be at least ${policy.minLength} characters.`;
    if (policy.requireLettersAndDigits && (!/[A-Za-z]/.test(password) || !/\d/.test(password))) return "Password must contain both letters and digits.";
    return null;
}

export interface ChangePasswordInput {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
}

/** Checks the forced-change form. Returns field messages (empty object = ok). */
export function validatePasswordChange(input: ChangePasswordInput, policy: PasswordPolicy): Partial<Record<keyof ChangePasswordInput, string>> {
    const errors: Partial<Record<keyof ChangePasswordInput, string>> = {};
    if (!input.currentPassword) errors.currentPassword = "Enter the temporary password you were given.";
    const policyError = validatePassword(input.newPassword, policy);
    if (policyError) errors.newPassword = policyError;
    else if (input.newPassword === input.currentPassword) errors.newPassword = "Choose a new password that is different from the temporary one.";
    if (input.confirmPassword !== input.newPassword) errors.confirmPassword = "The two passwords do not match.";
    return errors;
}
