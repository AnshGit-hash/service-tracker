"use client";

// components/owner/users-panel.tsx
// Administration > Users and permissions. Reuses the firm's existing employee management (the same Create and Edit employee
// dialogs and /api/firm-admin/employees routes the firm-admin dashboard uses), so the permission picker only ever lists
// modules that are in the license. The owner sees the employee limit as a read-only line; there is no control to change it.

import { useState } from "react";
import { Pencil, Plus, Power } from "lucide-react";
import { useEntitlements, useUsage, useWriteGate, Gated } from "@/components/entitlements";
import { CreateEmployeeModal } from "@/components/modals/create-employee-modal";
import { EditEmployeeModal } from "@/components/modals/edit-employee-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { ownerRequest, useOwnerResource } from "./api";
import { formatDate } from "./logic";
import { PanelEmpty, PanelError, PanelLoading, PanelUnavailable } from "./panel-states";
import { OFF_BADGE, OK_BADGE, PRIMARY_BTN } from "./styles";

interface Employee {
    id: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: "active" | "inactive";
    createdAt: string;
    permissions?: string[];
}

export function UsersPanel() {
    const { toast } = useToast();
    const { isModuleOn } = useEntitlements();
    const { usage } = useUsage();
    const gate = useWriteGate(usage);
    const employeesOn = isModuleOn("employees");
    const { state, reload } = useOwnerResource<Employee[]>(employeesOn ? "/api/firm-admin/employees" : null);
    const [creating, setCreating] = useState(false);
    const [editing, setEditing] = useState<Employee | null>(null);

    if (!employeesOn) {
        return (
            <section aria-labelledby="users-title" className="space-y-4">
                <h2 id="users-title" className="text-xl font-semibold text-white">Users and permissions</h2>
                <PanelUnavailable title="Employees are not in your license">Ask SmartCare for a new key if you want to add them.</PanelUnavailable>
            </section>
        );
    }

    const employeeUsage = usage.find((u) => u.resource === "employees");
    const addGate = gate("employees", state.kind === "ready" ? state.data.length : undefined);

    const toggle = async (employee: Employee) => {
        const next = employee.status === "active" ? "inactive" : "active";
        const result = await ownerRequest("PUT", `/api/firm-admin/employees/${employee.id}/status`, { status: next });
        if (result.ok) {
            toast({ title: next === "active" ? "User switched on" : "User switched off", description: employee.name });
            reload();
        } else {
            toast({ title: "Could not change the status", description: result.message, variant: "destructive" });
        }
    };

    return (
        <section aria-labelledby="users-title" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h2 id="users-title" className="text-xl font-semibold text-white">Users and permissions</h2>
                    <p className="text-sm text-gray-400">
                        Choose what each employee can open. Only features in your license are listed.
                        {employeeUsage && employeeUsage.limit !== null && <> <span data-testid="employee-usage">{employeeUsage.used} of {employeeUsage.limit} employees used.</span></>}
                    </p>
                </div>
                <Gated gate={addGate}>
                    <Button onClick={() => setCreating(true)} disabled={addGate.disabled || state.kind !== "ready"} className={PRIMARY_BTN}>
                        <Plus className="h-4 w-4 mr-2" aria-hidden="true" />Add employee
                    </Button>
                </Gated>
            </div>
            {addGate.disabled && addGate.reason && <p className="text-sm text-yellow-300" role="status">{addGate.reason}</p>}

            {state.kind === "loading" && <PanelLoading label="Loading users" />}
            {state.kind === "error" && <PanelError message={state.message} onRetry={reload} />}
            {state.kind === "unavailable" && <PanelUnavailable title="Users are not available yet" />}
            {state.kind === "ready" && (
                state.data.length === 0 ? (
                    <PanelEmpty>No employees yet. Add the first one.</PanelEmpty>
                ) : (
                    <Card className="bg-gray-800 border-gray-700">
                        <CardContent className="p-0 overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow className="border-gray-700 hover:bg-transparent">
                                        <TableHead className="text-white">Name</TableHead>
                                        <TableHead className="text-white">Username</TableHead>
                                        <TableHead className="text-white">Mobile</TableHead>
                                        <TableHead className="text-white">Status</TableHead>
                                        <TableHead className="text-white text-right">Actions</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {state.data.map((employee) => (
                                        <TableRow key={employee.id} className="border-gray-700 hover:bg-gray-700/40">
                                            <TableCell className="text-white"><div className="font-medium">{employee.name}</div><div className="text-xs text-gray-500">Joined {formatDate(employee.createdAt)}</div></TableCell>
                                            <TableCell className="text-gray-300 break-all">{employee.email}</TableCell>
                                            <TableCell className="text-gray-300 font-mono">{employee.phone}</TableCell>
                                            <TableCell><Badge variant="outline" className={employee.status === "active" ? OK_BADGE : OFF_BADGE}>{employee.status === "active" ? "Active" : "Switched off"}</Badge></TableCell>
                                            <TableCell>
                                                <div className="flex justify-end gap-1">
                                                    <Button variant="ghost" size="sm" onClick={() => setEditing(employee)} aria-label={`Edit permissions for ${employee.name}`} className="text-gray-300 hover:text-white hover:bg-gray-700"><Pencil className="h-4 w-4 mr-1" aria-hidden="true" />Permissions</Button>
                                                    <Button variant="ghost" size="icon" onClick={() => toggle(employee)} aria-label={employee.status === "active" ? `Switch off ${employee.name}` : `Switch on ${employee.name}`} title={employee.status === "active" ? "Switch off" : "Switch on"} className="text-gray-300 hover:text-white hover:bg-gray-700"><Power className="h-4 w-4" /></Button>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                )
            )}

            {creating && <CreateEmployeeModal onClose={() => setCreating(false)} onSubmit={() => { setCreating(false); reload(); }} />}
            {editing && <EditEmployeeModal employee={editing} onClose={() => setEditing(null)} onSubmit={() => { setEditing(null); reload(); }} />}
        </section>
    );
}
