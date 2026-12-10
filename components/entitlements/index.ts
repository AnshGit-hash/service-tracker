// components/entitlements/index.ts
export * from "./module-keys";
export * from "./types";
export { LEGACY_ENTITLEMENTS, normalizeEntitlements } from "./legacy";
export { canUse, isModuleOn } from "./access";
export * from "./surfaces";
export * from "./error-codes";
export { EntitlementsProvider, useEntitlements, useCanUse } from "./entitlements-provider";
export { AccessBanner, LimitBanners, useUsage, useMonthlyRequestsUsed, useIsReadOnly, limitLevel } from "./banners";
export * from "./gate";
export { useDashboardTab } from "./use-dashboard-tab";
export { permissionPickerState } from "./permission-picker";
