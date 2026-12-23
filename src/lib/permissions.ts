/** Permission flags from docs/api-contract.md#permission-flags. */
export const PERMISSION_FLAGS = [
  "products.manage",
  "enquiries.manage",
  "settings.manage",
  "users.manage",
  "payments.approve",
  "dispatch.mark",
  "reports.export",
  "proformas.view_all",
  "visits.view_all",
  "customers.assign",
  "data.import",
  "sales.work",
] as const;

export type Permission = (typeof PERMISSION_FLAGS)[number];

export const ALL_PERMISSIONS: Permission[] = [...PERMISSION_FLAGS];

/** Default permission sets per role (docs/database.md#users). */
export const ROLE_DEFAULT_PERMISSIONS: Record<string, Permission[]> = {
  ADMIN: ALL_PERMISSIONS,
  EDITOR: ["products.manage", "enquiries.manage"],
  SALES_EXEC: ["sales.work"],
  DISPATCH: ["dispatch.mark", "proformas.view_all"],
  MANAGER: [
    "proformas.view_all",
    "visits.view_all",
    "reports.export",
    "customers.assign",
    "data.import",
  ],
};

export function isPermission(value: string): value is Permission {
  return (PERMISSION_FLAGS as readonly string[]).includes(value);
}

/** Effective permissions = stored flags, except ADMIN always has all flags. */
export function effectivePermissions(user: { role: string; permissions: unknown }): Permission[] {
  if (user.role === "ADMIN") return ALL_PERMISSIONS;
  if (!Array.isArray(user.permissions)) return [];
  return user.permissions.filter((p): p is Permission => typeof p === "string" && isPermission(p));
}
