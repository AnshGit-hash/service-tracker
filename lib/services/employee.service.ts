import { connectToDatabase } from "@/lib/mongodb";
// ... existing getEmployeesByFirm and createEmployee functions ...
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import { type User } from "@/lib/models/user.model";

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

/**
 * Creates a new employee for a given firm.
 * @param {Partial<User>} employeeData - The data for the new employee.
 * @param {string} firmId - The ID of the firm to associate the employee with.
 * @returns {Promise<Omit<User, 'password'>>} The newly created employee user, with password excluded.
 */
export async function createEmployee(employeeData: Partial<User>, firmId: string): Promise<Omit<User, 'password'>> {
    const { db } = await connectToDatabase();

    // --- (Future) Subscription Check ---
    const firm = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    if (firm?.subscriptionTier === 'basic') {
      const employeeCount = await db.collection('users').countDocuments({ firmId: new ObjectId(firmId), role: 'employee' });
      if (firm.subscriptionTier === 'basic' && employeeCount >= 2) {
        throw new Error("Basic plan supports only 2 employees. Please upgrade your plan.");
    }
    // --- CHANGE: Added Advanced plan employee limit of 5 ---
    if (firm.subscriptionTier === 'advanced' && employeeCount >= 5) {
        throw new Error("Advanced plan supports only 5 employees. Please upgrade your plan.");
    }
    }
    
    if (!employeeData.name || !employeeData.email || !employeeData.password) {
        throw new Error("Employee name, email, and password are required.");
    }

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

    const result = await db.collection('users').insertOne(newEmployee as any);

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
        setFields.permissions = updateData.permissions;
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