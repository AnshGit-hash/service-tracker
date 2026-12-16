import { connectToDatabase } from "@/lib/mongodb";
// ... existing getEmployeesByFirm and createEmployee functions ...
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import { type User } from "@/lib/models/user.model";
import { withLimitSlot } from "@/lib/entitlements/limits";
import { ModuleNotEnabledError } from "@/lib/entitlements/errors";
import { enforcementMode } from "@/lib/entitlements/config";
import { logWouldDeny } from "@/lib/entitlements/guard";
import { firmModuleFlags } from "@/lib/entitlements/firm-checks";
import { disabledPermissionKeys, mergePermissionsOnUpdate } from "@/lib/modules/access";

/**
 * Fetches all employees for a given firm.
 * @param {string} firmId - The ID of the firm.
 * @returns {Promise<Omit<User, 'password'>[]>} A list of employee users, with password excluded.
 */
export async function getEmployeesByFirm(firmId: string): Promise<Omit<User, 'password'>[]> {
    const { db } = await connectToDatabase();
    const employees = await db.collection<User>('users').find(
      {
        firmId: new ObjectId(firmId),
        role: 'employee'
      },
      { projection: { password: 0 } }
    ).toArray();
    return employees;
}

/** Refuses (mode on) or logs (shadow) a permission list that grants a key of a module the firm does not have. */
async function assertPermissionsGrantable(firmId: string, requested: string[]): Promise<Record<string, boolean>> {
    const modules = await firmModuleFlags(firmId);
    const disabled = disabledPermissionKeys(requested, modules);
    if (disabled.length > 0) {
        const error = new ModuleNotEnabledError(disabled);
        if (enforcementMode() === "on") throw error;
        logWouldDeny(error, { firmId, route: "employee-permissions", method: "WRITE" });
    }
    return modules;
}

/**
 * Creates a new employee for a given firm.
 * @param {Partial<User>} employeeData - The data for the new employee.
 * @param {string} firmId - The ID of the firm to associate the employee with.
 * @returns {Promise<Omit<User, 'password'>>} The newly created employee user, with password excluded.
 */
export async function createEmployee(employeeData: Partial<User>, firmId: string): Promise<Omit<User, 'password'>> {
    const { db } = await connectToDatabase();

    if (!employeeData.name || !employeeData.email || !employeeData.password) {
        throw new Error("Employee name, email, and password are required.");
    }

    if (Array.isArray(employeeData.permissions)) await assertPermissionsGrantable(firmId, employeeData.permissions);

    const existingUser = await db.collection('users').findOne({ email: employeeData.email });
    if (existingUser) {
        throw new Error("An employee with this email already exists.");
    }

    const hashedPassword = await bcrypt.hash(employeeData.password, 10);

    const newEmployee: Omit<User, '_id'> = {
      name: employeeData.name,
      email: employeeData.email,
      password: hashedPassword,
      phone: employeeData.phone || '',
      role: 'employee',
      status: 'active',
      firmId: new ObjectId(firmId),
      createdAt: new Date(),
      ...(Array.isArray(employeeData.permissions) ? { permissions: employeeData.permissions } : {}),
    };

    const result = await withLimitSlot(firmId, 'employees', 1, () => db.collection('users').insertOne(newEmployee as any));

    const { password, ...createdEmployee } = {
        _id: result.insertedId,
        ...newEmployee,
    };

    return createdEmployee;
}

/**
 * Updates an employee's details.
 * @param {string} employeeId - The ID of the employee to update.
 * @param {string} firmId - The firm ID for security verification.
 * @param {Partial<User>} updateData - The data to update.
 * @returns {Promise<boolean>} True if the update was successful.
 */
export async function updateEmployeeDetails(employeeId: string, firmId: string, updateData: Partial<User>): Promise<boolean> {
    const { db } = await connectToDatabase();
    const setFields: Record<string, any> = { name: updateData.name, email: updateData.email, phone: updateData.phone || "" };
    if (Array.isArray(updateData.permissions)) {
        // (requested ∩ on) ∪ (previous ∩ off); a legacy employee (no list) stays legacy when nothing visible was removed.
        const modules = await assertPermissionsGrantable(firmId, updateData.permissions);
        const current = await db.collection("users").findOne(
            { _id: new ObjectId(employeeId), firmId: new ObjectId(firmId), role: "employee" },
            { projection: { permissions: 1 } },
        );
        const previous = Array.isArray(current?.permissions) ? (current.permissions as string[]) : undefined;
        const merged = mergePermissionsOnUpdate(updateData.permissions, previous, modules);
        if (merged) setFields.permissions = merged;
    }
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(employeeId), firmId: new ObjectId(firmId), role: "employee" },
        { $set: setFields }
    );
    if (result.matchedCount === 0) {
        throw new Error("Employee not found or access denied.");
    }
    return result.modifiedCount > 0;
}

/**
 * Updates an employee's password.
 * @param {string} employeeId - The ID of the employee to update.
 * @param {string} firmId - The firm ID for security verification.
 * @param {string} newPassword - The new password.
 * @returns {Promise<boolean>} True if the update was successful.
 */
export async function updateEmployeePassword(employeeId: string, firmId: string, newPassword: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(employeeId), firmId: new ObjectId(firmId), role: "employee" },
        { $set: { password: hashedPassword } }
    );
     if (result.matchedCount === 0) {
        throw new Error("Employee not found or access denied.");
    }
    return result.modifiedCount > 0;
}

/**
 * Updates an employee's status.
 * @param {string} employeeId - The ID of the employee to update.
 * @param {string} firmId - The firm ID for security verification.
 * @param {'active' | 'inactive'} status - The new status.
 * @returns {Promise<boolean>} True if the update was successful.
 */
export async function updateEmployeeStatus(employeeId: string, firmId: string, status: 'active' | 'inactive'): Promise<boolean> {
    const { db } = await connectToDatabase();
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(employeeId), firmId: new ObjectId(firmId), role: "employee" },
        { $set: { status } }
    );
     if (result.matchedCount === 0) {
        throw new Error("Employee not found or access denied.");
    }
    return result.modifiedCount > 0;
}