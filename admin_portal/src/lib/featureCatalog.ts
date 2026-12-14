/**
 * Every per-company feature switch (company_settings.feature_flags) the Platform console can change.
 * Keep the keys in step with public._platform_known_flags() in supabase_schema_platform_features.sql.
 */
export interface FeatureInfo {
  key: string;
  name: string;
  /** what the company's users get */
  what: string;
  /** 'adds' = only adds an option; 'changes' = changes screens or daily work, check with the company first */
  impact: 'adds' | 'changes';
  /** must be ON first */
  needs?: string;
  /** reminder shown when switching it on */
  afterOn?: string;
}

export interface FeatureGroup {
  title: string;
  features: FeatureInfo[];
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    title: 'Tasks & follow-ups',
    features: [
      {
        key: 'task_manager',
        name: 'Tasks & Follow-ups',
        what: 'Tasks module in the sidebar, "Add task" on leads and customers, and the task-based dashboard.',
        impact: 'changes',
        afterOn: 'The dashboard changes to the task layout. Also turn on "Keep Dispatch / Stock / Targets" if they still need those on the dashboard.',
      },
      {
        key: 'auto_followups',
        name: 'Automatic follow-ups',
        what: 'When a lead moves to a stage, follow-up tasks are created for it automatically.',
        impact: 'changes',
        needs: 'task_manager',
        afterOn: 'New tasks will appear for staff as leads change stage.',
      },
      {
        key: 'keep_classic_sections',
        name: 'Keep Dispatch / Stock / Targets',
        what: 'Keeps Dispatch, Current Stock and Team Targets on the task dashboard.',
        impact: 'adds',
      },
    ],
  },
  {
    title: 'Dashboard',
    features: [
      {
        key: 'dashboard_customize',
        name: 'Customise dashboard',
        what: 'Each user can show or hide their own dashboard sections.',
        impact: 'adds',
      },
      {
        key: 'dashboard_roles',
        name: 'Dashboard sections per role',
        what: 'Settings → Roles → "Dashboard sections": each role sees only the sections it is allowed.',
        impact: 'changes',
        afterOn: 'Their Admin should check Settings → Roles → Dashboard sections for every role.',
      },
    ],
  },
  {
    title: 'Leads & customers',
    features: [
      {
        key: 'phone_country_code',
        name: 'Phone country code',
        what: 'Country-code dropdown (+91 India, …) for phone numbers, and a country filter.',
        impact: 'adds',
      },
      {
        key: 'extra_contacts',
        name: 'Extra contacts',
        what: '"Add more contact number / email" on leads and customers.',
        impact: 'adds',
      },
      {
        key: 'lead_attachment',
        name: 'Lead attachment',
        what: 'One file (up to 1 MB) can be attached to each lead.',
        impact: 'adds',
      },
      {
        key: 'templates_module',
        name: 'Templates module',
        what: 'Message templates module, allowed per role.',
        impact: 'changes',
        afterOn: 'Their Admin should tick Templates for the roles that need it (Settings → Roles).',
      },
      {
        key: 'admin_only_download',
        name: 'Only Admin can "Download All"',
        what: 'Hides "Download All" on Leads, Customers, PI and Invoice from everyone except the Admin.',
        impact: 'changes',
      },
    ],
  },
  {
    title: 'Sales & stock',
    features: [
      {
        key: 'dispatch_notify',
        name: 'Dispatch notify',
        what: 'Invoice number on dispatch, WhatsApp courier details to the customer, and a self-updating Dispatch box.',
        impact: 'changes',
      },
      {
        key: 'multi_warehouse',
        name: 'Multiple warehouses',
        what: 'Warehouses tab in Purchase, and a warehouse on purchases, invoices and stock entries.',
        impact: 'changes',
        afterOn:
          'If the company has no warehouse yet, "Warehouse 1" is created and all its current stock counts there. Their Admin can rename it and set Warehouses rights in Settings → Roles. Turning this off later never deletes warehouses or stock.',
      },
    ],
  },
  {
    title: 'Field staff',
    features: [
      {
        key: 'geo_tracking',
        name: 'GPS tracking',
        what: 'Punch In / Punch Out with GPS in the mobile app, route and km tracking while on duty, and a Field Tracking page (live map, routes, attendance). Who is tracked: the "GPS Tracking" switch per user (Settings → Users); who sees the map: Admin, and roles with "Location Tracking" ticked (Settings → Roles).',
        impact: 'adds',
        afterOn:
          'Needs the database script supabase_schema_geo_tracking.sql. Ask the company to install the latest MyTeams mobile app. Turning this off later hides tracking but keeps the recorded days.',
      },
    ],
  },
];

export const ALL_FEATURES: FeatureInfo[] = FEATURE_GROUPS.flatMap((g) => g.features);
export const featureByKey = (key: string) => ALL_FEATURES.find((f) => f.key === key);
