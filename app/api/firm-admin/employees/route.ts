import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getEmployeesByFirm, createEmployee } from "@/lib/services/employee.service";
import { DecodedToken } from "@/lib/models/user.model";

/**
 * GET handler to fetch all employees for the admin's firm.
 * Wrapped with `withAuth` to ensure only 'firmAdmin' can access it.
 */
const getEmployeesHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 });
        }
        
        const employees = await getEmployeesByFirm(token.firmId);

        const formattedEmployees = employees.map(emp => ({
            ...emp,
            id: emp._id.toString(),
            status: emp.status || "active",
            createdAt: emp.createdAt || new Date(),
        }));

        return NextResponse.json(formattedEmployees);
    } catch (err) {
        console.error("Failed to fetch employees:", err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
};

/**
 * POST handler to create a new employee.
 * Wrapped with `withAuth` to ensure only 'firmAdmin' can access it.
 */
const createEmployeeHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 });
        }
        
        const body = await request.json();
        const newEmployee = await createEmployee(body, token.firmId);
        
        return NextResponse.json(newEmployee, { status: 201 });

    } catch (err) {
        if (err instanceof HttpError) return errorResponse(err);
        if (isEntitlementError(err)) return NextResponse.json(err.toBody(), { status: err.status });
        console.error("Failed to create employee:", err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        if (errorMessage.includes("already exists")) {
            return NextResponse.json({ error: errorMessage }, { status: 409 });
        }
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
};

// Export the handlers wrapped in the `withAuth` middleware
export const GET = withAuth(getEmployeesHandler, ['firmAdmin']);
export const POST = withAuth(createEmployeeHandler, ['firmAdmin']);
