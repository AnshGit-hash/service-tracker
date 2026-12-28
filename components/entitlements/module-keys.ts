// components/entitlements/module-keys.ts
//
// THE ONE IMPORT for module/limit keys on the web. Everything else in components/entitlements
// imports keys, names and permission keys from here only. Backed by the backend registry
// (lib/modules/registry.ts, the single source of truth).

import { LIMITS, LIMIT_KEYS, MODULES, MODULE_KEYS, OPT_IN_MODULES, isLimitKey, isModuleKey } from "@/lib/modules/registry";
import type { LimitKey, ModuleKey } from "@/lib/modules/registry";

export type { LimitKey, ModuleKey };
export { LIMIT_KEYS, MODULE_KEYS, OPT_IN_MODULES, isLimitKey, isModuleKey };

export const moduleName = (key: ModuleKey): string => MODULES[key].name;
export const moduleDescription = (key: ModuleKey): string => MODULES[key].description;
/** Employee permission key from lib/permissions.ts, when the module has one. */
export const modulePermissionKey = (key: ModuleKey): string | undefined => MODULES[key].permissionKey;
/** Plural noun used in "reached its limit of 2 employees". */
export const limitLabel = (key: LimitKey): string =>
  key === "monthlyServiceRequests" ? "service requests this month" : key === "storageGb" ? "GB of storage" : LIMITS[key].unit;
