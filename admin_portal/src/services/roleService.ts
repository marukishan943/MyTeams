import { supabase } from '../lib/supabase';
import type { AppRole, DashboardSectionKey, ModuleVisibilityConfig, PurchaseActions, PurchaseSection, RoleModulePermission, RolePermissions } from '../types/crm';

export const DEFAULT_ROLE_PERMISSIONS: Record<string, RolePermissions> = {
  admin: {
    location_tracking: false,
    visits: false,
    tasks: true,
    leads: { enabled: true, add: true, edit: true, delete: true, reports: true },
    customers: { enabled: true, add: true, edit: true, delete: true },
    quotations: true,
    proforma_invoices: { enabled: true, add: true, edit: true, delete: true },
    invoices: { enabled: true, add: true, edit: true, delete: true, reports: true },
    orders: true,
    inventory: { enabled: true, add: true },
    payments: true,
    attendance: false,
    leaves: true,
    expenses: { enabled: true, add: true, edit: true, decision: true, delete: true, reports: true },
    forms: true,
    pms: false,
    payroll: false,
    users: { enabled: true, add: true, edit: true, delete: true },
    purchases: { enabled: true, add: true, edit: true, delete: true },
  },
  manager: {
    location_tracking: false,
    visits: false,
    tasks: true,
    leads: { enabled: true, add: true, edit: true, delete: false, reports: true },
    customers: { enabled: true, add: true, edit: true, delete: false },
    quotations: true,
    proforma_invoices: { enabled: true, add: true, edit: true, delete: false },
    invoices: { enabled: true, add: true, edit: true, delete: false, reports: true },
    orders: true,
    inventory: { enabled: true, add: false },
    payments: false,
    attendance: false,
    leaves: false,
    expenses: { enabled: true, add: true, edit: true, decision: true, delete: false, reports: true },
    forms: false,
    pms: false,
    payroll: false,
    users: { enabled: false, add: false, edit: false, delete: false },
    purchases: { enabled: true, add: true, edit: true, delete: false },
  },
  staff: {
    location_tracking: true,
    visits: true,
    tasks: true,
    leads: { enabled: true, add: true, edit: true, delete: false, reports: false },
    customers: { enabled: true, add: true, edit: false, delete: false },
    quotations: true,
    proforma_invoices: { enabled: true, add: true, edit: false, delete: false },
    invoices: { enabled: false, add: false, edit: false, delete: false, reports: false },
    orders: true,
    inventory: { enabled: true, add: false },
    payments: false,
    attendance: true,
    leaves: true,
    expenses: { enabled: true, add: true, edit: false, decision: false, delete: false, reports: false },
    forms: true,
    pms: false,
    payroll: false,
    users: { enabled: false, add: false, edit: false, delete: false },
    purchases: { enabled: false, add: false, edit: false, delete: false },
  },
};

/** Permissions of the signed-in user's role (Settings → Roles), matched by role name, then by access level. */
export function findRolePermissions(roles: AppRole[], roleName?: string, fallback: 'admin' | 'manager' | 'staff' = 'staff'): RolePermissions {
  const n = (roleName || '').trim().toLowerCase();
  const role =
    roles.find((r) => r.name.trim().toLowerCase() === n) ||
    roles.find((r) => String(r.access || '').trim().toLowerCase() === n) ||
    roles.find((r) => r.name.trim().toLowerCase() === fallback);
  return role?.permissions || DEFAULT_ROLE_PERMISSIONS[fallback];
}

/** Purchase permission of a role; roles saved before the Purchase module get the default for their level. */
export function purchasePermission(p: RolePermissions, level: 'admin' | 'manager' | 'staff') {
  return p.purchases || DEFAULT_ROLE_PERMISSIONS[level].purchases || { enabled: false };
}

/** Dashboard sections a role can be allowed / not allowed to see (Settings → Roles, flag `dashboard_roles`). */
export const DASHBOARD_SECTIONS: { id: DashboardSectionKey; label: string }[] = [
  { id: 'actions', label: 'Quick actions (Add Lead, Add Customer, Create Invoice…)' },
  { id: 'dispatch', label: 'Dispatch box' },
  { id: 'performance', label: 'Monthly target & top clients / products' },
  { id: 'kpiLeads', label: 'Total Leads card' },
  { id: 'kpiCustomers', label: 'Customers card' },
  { id: 'kpiInvoiced', label: 'Total Invoiced card' },
  { id: 'kpiOrders', label: 'Orders Pipeline card' },
  { id: 'stock', label: 'Current Stock table' },
];

export const PURCHASE_SECTIONS: { id: PurchaseSection; label: string }[] = [
  { id: 'vendors', label: 'Vendors' },
  { id: 'bills', label: 'Purchase Bills' },
  { id: 'payments', label: 'Vendor Payments' },
  { id: 'stock', label: 'Stock Out' },
  { id: 'inventory', label: 'Inventory' },
];

/**
 * View / Add / Edit / Delete of each Purchase part. A part without its own setting follows the module's
 * enabled / add / edit / delete, so roles saved earlier keep the access they had.
 */
export function purchaseSections(perm: RoleModulePermission | undefined): Record<PurchaseSection, PurchaseActions> {
  const base: PurchaseActions = { view: !!perm?.enabled, add: !!perm?.add, edit: !!perm?.edit, delete: !!perm?.delete };
  const pick = (s: PurchaseSection): PurchaseActions => {
    const x = perm?.sections?.[s];
    if (!x) return base;
    const view = x.view ?? base.view;
    return { view, add: view && !!x.add, edit: view && !!x.edit, delete: view && !!x.delete };
  };
  return { vendors: pick('vendors'), bills: pick('bills'), payments: pick('payments'), stock: pick('stock'), inventory: pick('inventory') };
}

/** true when at least one Purchase part may be opened (decides if the Purchase menu is shown) */
export const canSeeAnyPurchase = (perm: RoleModulePermission | undefined) => Object.values(purchaseSections(perm)).some((s) => s.view);

export const DEFAULT_ROLES: AppRole[] = [
  {
    id: 'role-admin',
    name: 'Admin',
    access: 'Admin',
    users_count: 1,
    permissions: DEFAULT_ROLE_PERMISSIONS.admin,
    is_system: true,
  },
  {
    id: 'role-manager',
    name: 'Manager',
    access: 'Manager',
    users_count: 1,
    permissions: DEFAULT_ROLE_PERMISSIONS.manager,
    is_system: true,
  },
  {
    id: 'role-staff',
    name: 'Staff',
    access: 'Staff',
    users_count: 3,
    permissions: DEFAULT_ROLE_PERMISSIONS.staff,
    is_system: true,
  },
];

export const roleService = {
  async fetchRoles(): Promise<AppRole[]> {
    const local = localStorage.getItem('myteams_roles_config');
    let roles: AppRole[] = local ? JSON.parse(local) : DEFAULT_ROLES;

    // 1. Try Supabase 'roles' table
    try {
      const { data, error } = await supabase
        .from('roles')
        .select('*')
        .order('name');

      if (!error && data && data.length > 0) {
        roles = data.map((r: any) => ({
          id: r.id,
          name: r.name,
          access: r.access || r.name,
          users_count: r.users_count || 0,
          permissions: r.permissions || DEFAULT_ROLE_PERMISSIONS[r.name.toLowerCase()] || DEFAULT_ROLE_PERMISSIONS.staff,
          is_system: r.is_system ?? (['Admin', 'Manager', 'Staff'].includes(r.name)),
        }));
        localStorage.setItem('myteams_roles_config', JSON.stringify(roles));
        return roles;
      }
    } catch (_) {
      // ignore
    }

    // 2. Try SYS_CONFIG record in customers
    try {
      const { data } = await supabase
        .from('customers')
        .select('company')
        .eq('customer_number', 'SYS_CONFIG')
        .maybeSingle();

      if (data?.company) {
        const parsed = JSON.parse(data.company);
        if (parsed?.roles && Array.isArray(parsed.roles) && parsed.roles.length > 0) {
          roles = parsed.roles;
          localStorage.setItem('myteams_roles_config', JSON.stringify(roles));
          return roles;
        }
      }
    } catch (_) {
      // ignore
    }

    localStorage.setItem('myteams_roles_config', JSON.stringify(roles));
    return roles;
  },

  async saveRoles(roles: AppRole[]): Promise<boolean> {
    try {
      localStorage.setItem('myteams_roles_config', JSON.stringify(roles));

      // Try upsert to 'roles' table in Supabase
      try {
        const rows = roles.map((r) => ({
          id: r.id.startsWith('role-') ? undefined : r.id,
          name: r.name,
          access: r.access,
          users_count: r.users_count,
          permissions: r.permissions,
          is_system: r.is_system,
          updated_at: new Date().toISOString(),
        }));
        // role names are unique per company; company_id defaults to the signed-in user's company.
        // Saved roles (with an id) and brand-new roles (no id) go in separate batches: a mixed batch is rejected (400)
        // and a new role would then only exist in this browser.
        const saved = rows.filter((r) => r.id);
        // no `id` key at all (an empty key is sent as null and breaks the NOT NULL id)
        const fresh = rows.filter((r) => !r.id).map(({ id: _id, ...rest }) => rest);
        for (const batch of [saved, fresh]) {
          if (!batch.length) continue;
          const { error } = await supabase.from('roles').upsert(batch, { onConflict: 'company_id,name' });
          if (error) console.warn('Could not save roles:', error.message);
        }
      } catch (_) {
        // ignore
      }

      // Sync to SYS_CONFIG
      try {
        const { data } = await supabase
          .from('customers')
          .select('id, company')
          .eq('customer_number', 'SYS_CONFIG')
          .maybeSingle();

        if (data) {
          let conf: any = {};
          try {
            conf = JSON.parse(data.company || '{}');
          } catch (_) {
            conf = {};
          }
          conf.roles = roles;
          conf.updated_at = new Date().toISOString();

          await supabase
            .from('customers')
            .update({ company: JSON.stringify(conf) })
            .eq('id', data.id);
        }
      } catch (_) {
        // ignore
      }

      return true;
    } catch (e) {
      console.error('Failed to save roles:', e);
      return false;
    }
  },

  /**
   * Maps a role's permissions to module-level visibility.
   * IMPORTANT: Only drives Leads/Customers/Sales/Expenses visibility.
   * Reports and Settings are ALWAYS admin-controlled separately —
   * they are NEVER automatically toggled when role permissions change.
   */
  mapRoleToModuleVisibility(role: AppRole): Partial<ModuleVisibilityConfig> {
    const p = role.permissions;

    const hasSales =
      p.quotations ||
      (p.proforma_invoices && p.proforma_invoices.enabled) ||
      (p.invoices && p.invoices.enabled) ||
      p.orders ||
      (p.inventory && p.inventory.enabled) ||
      p.payments;

    return {
      leads: p.leads ? p.leads.enabled : true,
      customers: p.customers ? p.customers.enabled : true,
      sales: !!hasSales,
      expenses: p.expenses ? p.expenses.enabled : true,
      // reports and settings intentionally omitted — never auto-changed
    };
  },
};
