// components/entitlements/access.ts
// Pure web-side access check. Same semantics as P2.4 (delegates to lib/modules/access.ts `canUse`;
// platform and cross-firm roles are never gated).
//
//   canUse = firmModuleOn AND roleAllowed AND (not employee OR permissions undefined OR has key)

import { canUse as registryCanUse } from "@/lib/modules/access";
import type { Role } from "@/lib/modules/registry";
import type { ModuleKey } from "./module-keys";
import type { Entitlements } from "./types";

export interface AccessUser {
  role?: string;
  /** Employee permission keys. undefined = legacy full access. */
  permissions?: string[];
}

/** Roles whose screens are not governed by a firm's modules (platform / cross-firm tenants). */
const UNGATED_ROLES = new Set(["masterAdmin", "customer", "service-center"]);

export function isModuleOn(ent: Entitlements, key: ModuleKey): boolean {
  return ent.modules[key] !== false;
}

export function canUse(user: AccessUser | null | undefined, ent: Entitlements, key: ModuleKey): boolean {
  if (user?.role && UNGATED_ROLES.has(user.role)) return true;
  if (!isModuleOn(ent, key)) return false;
  if (!user?.role) return true;
  // lib/modules/access.ts holds the real rule (adminOnly modules, employee permission keys).
  return registryCanUse({ role: user.role as Role, permissions: user.permissions }, { modules: ent.modules }, key);
}
