// components/entitlements/permission-picker.ts
// Which employee permission keys a firm admin may grant: only those whose module is on (T-135).

import { EMPLOYEE_MODULE_PERMISSIONS, type EmployeeModulePermission } from "@/lib/permissions";
import { OPT_IN_MODULES, isModuleKey, moduleName } from "./module-keys";
import type { Entitlements } from "./types";

export interface PermissionPickerState {
  /** Rows to render. */
  available: EmployeeModulePermission[];
  /** Keys of the permission list that belong to modules that are off. */
  offKeys: string[];
  /** "Only features in your plan are shown..." or null when nothing is hidden. */
  note: string | null;
}

export function permissionPickerState(ent: Entitlements): PermissionPickerState {
  const on = (key: string) => !isModuleKey(key) || ent.modules[key] !== false;
  const available = EMPLOYEE_MODULE_PERMISSIONS.filter((p) => on(p.key));
  const off = EMPLOYEE_MODULE_PERMISSIONS.filter((p) => !on(p.key));
  // An opt-in module that is off was never offered to this firm, so the note does not bring it up.
  const told = off.filter((p) => !(isModuleKey(p.key) && OPT_IN_MODULES.includes(p.key)));
  const names = told.map((p) => (isModuleKey(p.key) ? moduleName(p.key) : p.label));
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const note = told.length
    ? `Only features in ${ent.edition === "single-firm" ? "your license" : "your plan"} are shown. ${list} ${told.length > 1 ? "are" : "is"} not in ${ent.edition === "single-firm" ? "your license" : "your plan"}, so ${off.length > 1 ? "they" : "it"} cannot be given to anyone.`
    : null;
  return { available, offKeys: off.map((p) => p.key), note };
}
