export interface Lead {
  id: string;
  lead_number: string;
  name: string;
  company?: string;
  phone: string;
  email?: string;
  website?: string;
  gst?: string;
  territory?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
  date?: string;
  /** key from lead_sources (call | email | website | others | custom) */
  source: string;
  /** key from lead_stages (newLead | contacted | proposalSent | sampleSent | disqualified | converted | custom) */
  stage: string;
  rating?: number;
  title?: string;
  value?: number | null;
  note?: string;
  visit_images?: string[];
  is_closed: boolean;
  staff_name?: string;
  user_id?: string;
  // UpTeams parity fields
  street?: string;
  area?: string;
  lat_long?: string;
  campaign?: string;
  reference?: string;
  contact_reference?: string;
  custom_fields?: Record<string, unknown>;
  customer_id?: string | null;
  created_by_name?: string;
  updated_by_name?: string;
  upteams_id?: string | null;
  upteams_contact_id?: string | null;
  created_at: string;
  updated_at?: string;
}

/** A follow-up / task assigned to a staff member, optionally about a lead or a customer (flag `task_manager`). */
export interface CrmTask {
  id: string;
  lead_id?: string | null;
  customer_id?: string | null;
  title: string;
  type: 'call' | 'whatsapp' | 'meeting' | 'visit' | 'other';
  priority: 'low' | 'medium' | 'high';
  /** staff full name, same value leads.staff_name uses */
  assigned_to: string;
  assigned_by: string;
  due_at: string;
  /** cancelled = an automatic follow-up replaced because the lead moved to another stage (kept as history) */
  status: 'pending' | 'done' | 'cancelled';
  completed_at?: string | null;
  completed_by?: string | null;
  /** automatic follow-up (flag `auto_followups`): stage it was made for, step number, steps in that cycle, cycle number */
  auto_stage?: string | null;
  auto_step?: number | null;
  auto_total?: number | null;
  auto_cycle?: number | null;
  /** notes added on the task (also written when it is completed / rescheduled) */
  notes?: TaskNote[];
  created_at: string;
}

export interface TaskNote {
  text: string;
  by: string;
  at: string;
  kind: 'note' | 'complete' | 'reschedule';
}

export interface LeadNote {
  id: string;
  lead_id: string;
  user_id?: string;
  content: string;
  staff_name?: string;
  is_system?: boolean;
  created_at: string;
  updated_at?: string | null;
}

export interface CustomerNote {
  id: string;
  customer_id: string;
  user_id?: string;
  content: string;
  staff_name?: string;
  is_system?: boolean;
  created_at: string;
  updated_at?: string | null;
}

export interface LeadStageConfig {
  id: string;
  key: string;
  name: string;
  color: string;
  status: 'open' | 'closed';
  order_no: number;
  is_default: boolean;
}

export interface LeadSourceConfig {
  id: string;
  key: string;
  name: string;
  order_no: number;
  is_default: boolean;
}

export type CustomFieldType =
  | 'text' | 'number' | 'textarea' | 'date' | 'time' | 'photo' | 'location'
  | 'dropdown' | 'checkboxes' | 'radiobuttons' | 'image';

export interface CustomFieldConfig {
  id: string;
  /** lead | contact | order | expense | user | form:<form id> */
  module: string;
  field_key: string;
  label: string;
  field_type: CustomFieldType;
  options: string[];
  inactive_options?: string[];
  section?: string;
  section_id?: string | null;
  is_required: boolean;
  is_multiple?: boolean;
  predefined_list?: '' | 'customers' | 'leads';
  is_active: boolean;
  order_no: number;
}

export interface CustomFieldSection {
  id: string;
  module: string;
  name: string;
  is_active: boolean;
  show_in_pdf: boolean;
  categories: string[];
  order_no: number;
}

export type SettingsListType =
  | 'territory' | 'industry' | 'unit' | 'product_category' | 'payment_mode' | 'order_status' | 'expense_category'
  /** Settings → Performance Settings → Targets (incentive stage slabs, see targetService) */
  | 'target_plan';

export interface SettingsListItem {
  id: string;
  list_type: SettingsListType;
  name: string;
  short_code?: string;
  color?: string;
  is_default: boolean;
  order_no: number;
  extra: Record<string, unknown>;
}

export interface CustomForm {
  id: string;
  display_id: number;
  name: string;
  role_permissions: Record<string, { enabled: boolean; add: boolean; edit: boolean; delete: boolean }>;
  is_active: boolean;
  created_at?: string;
}

export interface KpiConfig {
  id: string;
  name: string;
  module: 'leads' | 'customers' | 'invoices' | 'forms';
  field: string;
  option: string;
}

export interface ReminderConfig {
  id: string;
  field: 'visit_purpose' | 'task_type' | 'attendance';
  option: string;
  reminder_time: string;
  duration: 'before' | 'after';
}

export interface CustomerCategoryConfig {
  id: string;
  name: string;
  color: string;
  order_no: number;
  is_default: boolean;
}

export interface CrmConfig {
  stages: LeadStageConfig[];
  sources: LeadSourceConfig[];
  campaigns: { id: string; name: string }[];
  customFields: CustomFieldConfig[];
  customerCategories: CustomerCategoryConfig[];
}

/** An additional phone number or email of a lead / customer (flag `extra_contacts`); the main Phone / Email stay as they are. */
export interface ExtraContact {
  value: string;
  /** optional, e.g. Office / Owner / Accounts */
  label?: string;
}
export interface ExtraContacts {
  phones: ExtraContact[];
  emails: ExtraContact[];
}

export interface Customer {
  id: string;
  /** additional phone numbers / emails (flag `extra_contacts`) */
  extra_contacts?: ExtraContacts | null;
  customer_number: string;
  name: string;
  company?: string;
  phone: string;
  email?: string;
  website?: string;
  /** customer_categories.name (UpTeams: New, Bronze, Silver, Gold, Platinum) */
  category: string;
  status: 'Active' | 'Inactive';
  street?: string;
  area?: string;
  lat_long?: string;
  reference?: string;
  parent_id?: string | null;
  upteams_id?: string | null;
  gst?: string;
  territory?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
  visit_images?: string[];
  staff_name?: string;
  created_by?: string;
  created_at: string;
  updated_at?: string;
}

export interface OrderItem {
  id: string;
  product: string;
  quantity: number;
  rate: number;
  tax_percent: number;
  discount: number;
  description?: string;
  product_id?: string;
  hsn?: string;
  /** UpTeams item discount type: 1 = %, 0 = ₹ per unit */
  discount_type?: number;
  unit?: string;
  order_no?: number;
}

export interface SalesOrder {
  id: string;
  order_number: string;
  lead_id?: string | null;
  customer_id?: string | null;
  reference_name?: string | null;
  notes?: string | null;
  type: 'order' | 'invoice' | 'proforma_invoice';
  status: 'open' | 'pending' | 'delivered' | 'converted' | 'cancelled';
  date: string;
  due_date?: string | null;
  staff_name?: string;
  taxable_amount: number;
  discount_type?: 'fixed' | 'percentage';
  discount_value?: number;
  total_discount?: number;
  round_off?: boolean;
  round_off_amount?: number;
  total_tax?: number;
  total_amount: number;
  payment_amount?: number;
  payment_status?: string;
  id_prefix?: string;
  public_link?: string;
  created_by_name?: string;
  upteams_id?: string | null;
  /** Sales custom fields (REFERANCE → reference, NOTE → note, …) */
  custom_fields?: Record<string, string>;
  /** Dispatch tracking of an invoice (null / missing = not tracked, e.g. old invoices) */
  dispatch?: DispatchInfo | null;
  /** warehouse the invoice is dispatched from (flag `multi_warehouse`); empty = the company's default warehouse */
  warehouse_id?: string | null;
  items: OrderItem[];
  created_at: string;
  updated_at?: string;
}

/** pending = waiting for the dispatch department · done = dispatched (by the department, or "self" by the sales person) */
export interface DispatchInfo {
  status: 'pending' | 'done';
  mode: 'department' | 'self';
  sent_at?: string;
  sent_by?: string;
  done_at?: string;
  done_by?: string;
  tracking_no?: string;
  courier?: string;
  /** flag `dispatch_notify`: invoice number typed in the dispatch form, told to the customer in the courier message */
  invoice_no?: string;
  /** flag `dispatch_notify`: when the courier details were sent to the customer (WhatsApp) and by whom */
  customer_notified_at?: string;
  customer_notified_by?: string;
  note?: string | null;
  date?: string;
}

export interface Expense {
  id: string;
  expense_number: string;
  staff_name: string;
  category: 'Travel' | 'Food' | 'Hotel' | 'Advance' | 'Other';
  units?: number;
  amount: number;
  approved_amount?: number;
  date: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  note?: string;
  receipt_url?: string;
  decision_comments?: string;
  /** "Expense for" text (UpTeams head) */
  head?: string;
  /** bill photos / files */
  attachments?: { id?: number | string; url: string; name?: string }[];
  created_at: string;
}

/** Money paid by the company to a staff member for expenses (advance / settlement) */
export interface ExpensePayment {
  id: string;
  staff_name: string;
  date: string;
  amount: number;
  type: 'Advance' | 'Settlement' | 'Other';
  mode: 'Cash' | 'UPI' | 'Bank Transfer' | 'Cheque';
  reference?: string;
  note?: string;
  created_by?: string;
  created_at?: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  sku: string;
  category: string;
  unit: string;
  quantity: number;
  min_stock: number;
  rate: number;
  status: 'In Stock' | 'Low Stock' | 'Out of Stock';
  updated_at: string;
  tax_percent?: number;
  hsn_code?: string;
  description?: string;
  image_url?: string;
  order_no?: number;
  upteams_id?: string | null;
  /** false for services (e.g. TRANSPORT): no stock is kept */
  track_stock?: boolean;
}

/* ───────────── Purchase module ───────────── */

export interface Vendor {
  id: string;
  vendor_number: number;
  name: string;
  company?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  pan?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  opening_balance?: number;
  status: 'Active' | 'Inactive';
  note?: string;
  created_by_name?: string;
  created_at: string;
  updated_at?: string;
}

export interface PurchaseItem {
  id: string;
  product_id?: string;
  product: string;
  hsn?: string;
  unit?: string;
  quantity: number;
  rate: number;
  /** 1 = %, 0 = ₹ per unit (same as invoices) */
  discount_type?: number;
  discount: number;
  tax_percent: number;
}

export interface BillAttachment {
  name: string;
  url: string;
  path: string;
}

export interface PurchaseBill {
  id: string;
  bill_number: number;
  vendor_bill_no?: string;
  vendor_id: string;
  bill_date: string;
  due_date?: string | null;
  items: PurchaseItem[];
  taxable_amount: number;
  total_tax: number;
  discount_type: 'fixed' | 'percentage';
  discount_value: number;
  total_discount: number;
  round_off: boolean;
  round_off_amount: number;
  total_amount: number;
  paid_amount: number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  status: 'open' | 'cancelled';
  attachments: BillAttachment[];
  note?: string;
  staff_name?: string;
  created_by_name?: string;
  /** warehouse the stock comes into (flag `multi_warehouse`); empty = the default warehouse */
  warehouse_id?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface VendorPayment {
  id: string;
  payment_number: number;
  bill_id: string;
  vendor_id?: string | null;
  amount: number;
  mode?: string;
  date: string;
  reference?: string;
  note?: string;
  staff_name?: string;
  created_at: string;
}

export type StockAdjustmentType = 'opening' | 'sample' | 'wastage' | 'correction';

export interface StockAdjustmentItem {
  id: string;
  product_id?: string;
  product: string;
  unit?: string;
  /** opening/sample/wastage: positive; correction: + adds, − removes */
  quantity: number;
  reason?: string;
}

export interface StockAdjustment {
  id: string;
  adj_number: number;
  type: StockAdjustmentType;
  date: string;
  items: StockAdjustmentItem[];
  contact_kind?: 'customer' | 'lead' | '' | null;
  contact_id?: string | null;
  given_to?: string | null;
  note?: string | null;
  photo_url?: string | null;
  staff_name?: string | null;
  created_by_name?: string | null;
  /** warehouse the stock is added to / taken from (flag `multi_warehouse`); empty = the default warehouse */
  warehouse_id?: string | null;
  created_at: string;
  updated_at?: string;
}

/** flag `multi_warehouse`: a place stock is kept. Stock of documents without a warehouse counts in the default one. */
export interface Warehouse {
  id: string;
  name: string;
  is_default: boolean;
  is_active: boolean;
  note?: string | null;
  created_at: string;
}

export interface StockTransferItem {
  id: string;
  product_id?: string;
  product: string;
  unit?: string;
  quantity: number;
}

export interface StockTransfer {
  id: string;
  transfer_number: number;
  date: string;
  from_warehouse_id: string;
  to_warehouse_id: string;
  items: StockTransferItem[];
  note?: string | null;
  staff_name?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

/** product id -> warehouse id -> quantity (documents without a warehouse are already counted in the default one) */
export type WarehouseStockMap = Record<string, Record<string, number>>;

export interface LedgerRow {
  product_id: string;
  date: string;
  doc_type: 'invoice' | 'purchase' | 'transfer_in' | 'transfer_out' | StockAdjustmentType;
  warehouse_id?: string | null;
  doc_id: string;
  doc_label: string;
  party: string;
  qty_in: number;
  qty_out: number;
  rate: number | null;
  created_at: string;
}

export interface PaymentRecord {
  id: string;
  payment_number: string;
  sales_id: string;
  contact_name: string;
  company_name?: string;
  mode: 'Cash' | 'UPI' | 'Cheque' | 'Bank Transfer' | 'Online';
  amount: number;
  staff_name: string;
  date: string;
  created_at: string;
}

export interface UserModulePermissions {
  leads_view?: 'all' | 'own';
  leads_create?: boolean;
  leads_edit?: boolean;
  leads_delete?: boolean;
  leads_export?: boolean;
  customers_view?: 'all' | 'own';
  customers_create?: boolean;
  customers_edit?: boolean;
  customers_export?: boolean;
  sales_pfi?: boolean;
  sales_invoice?: boolean;
  sales_payment?: boolean;
  sales_export?: boolean;
  visits_tracking?: boolean;
  visits_routes?: boolean;
}

export interface TeamUser {
  id: string;
  user_code: string;
  first_name: string;
  last_name: string;
  mobile: string;
  email: string;
  role: 'Admin' | 'Manager' | 'Staff';
  reporting_head: string;
  location_tracking: boolean;
  is_active: boolean;
  password?: string;
  created_at: string;
  last_login?: string;
  device_info?: string;
  last_location?: {
    lat: number;
    lng: number;
    address?: string;
    updated_at: string;
  };
  permissions?: UserModulePermissions;
  // UpTeams user settings
  designation?: string;
  date_of_birth?: string | null;
  office_ids?: string[];
  checkin_radius?: number | null;
  punchin_radius?: number | null;
  location_interval?: number;
  location_accuracy?: 'low' | 'high' | 'highest';
  attendance_fields?: string[];
  photo_url?: string;
  upteams_id?: string | null;
}

export interface CompanyOffice {
  id: string;
  name: string;
  address: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
  location?: string;
  users_count: number;
  is_default: boolean;
}

export interface CompanyConfig {
  company_name: string;
  brand_name: string;
  phone: string;
  email: string;
  website: string;
  gstin: string;
  billing_address?: string;
  logo_url?: string;
  /** stamp / signature printed above "Authorized Signatory" on PFI & Invoice */
  signature_url?: string;
  timezone: string;
  currency: string;
  is_dsr_email: boolean;
  invoice_prefix: string;
  proforma_prefix: string;
  order_prefix: string;
  quotation_prefix?: string;
  pan?: string;
  bank_name: string;
  bank_branch?: string;
  bank_account_no: string;
  bank_ifsc: string;
  upi_id: string;
  invoice_notes?: string;
  terms: string;
  customer_settings?: {
    optional_phone: boolean;
    contacts_duplicate: boolean;
    multiple_contacts: boolean;
    gst_compulsory: boolean;
  };
}

export interface DSRRecord {
  id: string;
  staff_name: string;
  date: string;
  attendance_status: 'Present' | 'On Leave' | 'Not Punched In';
  punch_in_time: string;
  distance_km: number;
  visits_count: number;
  leads_count: number;
  orders_value: number;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'manager' | 'staff';
  /** team_users.role exactly as stored (matches a Settings → Roles name) */
  role_name?: string;
  company: string;
  /** companies.id of the signed-in user's company (multi-company) */
  company_id?: string;
  /** listed in platform_admins: can open the Companies (platform owner) console */
  is_platform_admin?: boolean;
  /** platform owner who is not a member of any company: sees only the Companies console */
  platform_only?: boolean;
  /** seat usage of the company: active users vs the limit set by the platform owner */
  seats?: { used: number; max: number };
  valid_until?: string | null;
  /** company expired / suspended: its Admin may open only Settings > Billing to renew */
  billing_only?: boolean;
  blocked_reason?: 'suspended' | 'expired';
}

export type BillingPeriod = 'quarterly' | 'half_yearly' | 'yearly';

export interface BillingInvoice {
  id: string;
  invoice_no: string;
  period: BillingPeriod;
  months: number;
  users: number;
  price_per_user_month: number;
  taxable: number;
  gst_percent: number;
  gst_amount: number;
  total: number;
  period_start: string;
  period_end: string;
  status: 'pending' | 'paid' | 'rejected' | 'cancelled';
  payment_mode: string;
  payment_ref: string;
  payment_date: string | null;
  note: string;
  reject_reason: string;
  created_at: string;
  decided_at: string | null;
  /* owner list only */
  company_id?: string;
  company_name?: string;
  requested_by?: string;
}

export interface BillingOverview {
  company: {
    id: string;
    name: string;
    status: string;
    plan: string;
    max_users: number;
    valid_until: string | null;
    period_start: string | null;
    used_users: number;
    days_left: number | null;
    next_period_start: string;
  };
  pricing: { plan_name: string; price_per_user_month: number; standard_price: number; gst_percent: number; included_modules: string[] };
  payment: { upi_id: string; upi_payee_name: string; bank_details: string; payment_note: string };
  seller: { name: string; address: string; phone: string; email: string; gstin: string };
  invoices: BillingInvoice[];
}

export interface PlatformBillingSettings {
  plan_name: string;
  price_per_user_month: number;
  gst_percent: number;
  included_modules: string[];
  seller_name: string;
  seller_address: string;
  seller_phone: string;
  seller_email: string;
  seller_gstin: string;
  upi_id: string;
  upi_payee_name: string;
  bank_details: string;
  payment_note: string;
}

export interface PlatformCompany {
  id: string;
  name: string;
  status: 'active' | 'suspended';
  max_users: number;
  valid_until: string | null;
  plan: string;
  notes: string;
  created_at: string;
  used_users: number;
  total_users: number;
  admins: { name: string; email: string; active: boolean }[];
  /** special price for this company; null = standard price */
  price_per_user_month?: number | null;
  pending_payments?: number;
}

export interface ModuleVisibilityConfig {
  leads: boolean;
  customers: boolean;
  sales: boolean;
  expenses: boolean;
  reports: boolean;
  settings: boolean;
}

export interface DashboardCardsConfig {
  quickStats: boolean;
  leadsChart: boolean;
  attendanceChart: boolean;
  visitsChart: boolean;
  tasksChart: boolean;
  callsSummary: boolean;
  visitsList: boolean;
  tasksList: boolean;
  ordersList: boolean;
  customerReminders: boolean;
}

export interface MessageTemplate {
  id: string;
  name: string;
  module: 'Leads' | 'Customers' | 'Invoices' | 'Proforma Invoices' | 'General';
  channel?: 'whatsapp' | 'email';
  subject?: string;
  content: string;
  is_default: boolean;
  updated_at?: string;
  /** staff who created it (only set from the Templates module, flag `templates_module`); empty = company template */
  created_by?: string;
}


export interface RoleModulePermission {
  enabled: boolean;
  add?: boolean;
  edit?: boolean;
  delete?: boolean;
  decision?: boolean; // Approve/Reject for expenses
  reports?: boolean;
  /** Purchase module only: separate View / Add / Edit / Delete for each part (falls back to enabled / add / edit / delete above) */
  sections?: Partial<Record<PurchaseSection, Partial<PurchaseActions>>>;
}

export type PurchaseSection = 'vendors' | 'bills' | 'payments' | 'stock' | 'inventory';
export interface PurchaseActions {
  /** the part is shown in the Purchase menu */
  view: boolean;
  add: boolean;
  edit: boolean;
  delete: boolean;
}

export interface RolePermissions {
  location_tracking: boolean;
  visits: boolean;
  tasks: boolean;
  leads: RoleModulePermission;
  customers: RoleModulePermission;
  quotations: boolean;
  proforma_invoices: RoleModulePermission;
  invoices: RoleModulePermission;
  orders: boolean;
  inventory: RoleModulePermission;
  payments: boolean;
  attendance: boolean;
  leaves: boolean;
  expenses: RoleModulePermission;
  forms: boolean;
  pms: boolean;
  payroll: boolean;
  users: RoleModulePermission;
  /** Purchase module: Vendors, Purchase Bills, Vendor Payments, Stock Out */
  purchases?: RoleModulePermission;
  /** Dispatch department: sees invoices sent to dispatch and adds the courier / tracking details */
  dispatch?: boolean;
  /**
   * Templates module in the sidebar (only used when the company's `templates_module` flag is on).
   * add = create templates; edit / delete = own templates only (Admin always everything).
   */
  templates?: RoleModulePermission;
  /**
   * Warehouses (Purchase → Warehouses; only used when the company's `multi_warehouse` flag is on):
   * enabled = open the tab, add = new warehouse / stock transfer, edit = rename / edit transfer, delete.
   * Admin always has everything.
   */
  warehouses?: RoleModulePermission;
  /**
   * Dashboard sections this role sees (only used when the company's `dashboard_roles` flag is on).
   * A section set to false is hidden; missing = shown, so roles saved earlier see the same dashboard.
   */
  dashboard?: Partial<Record<DashboardSectionKey, boolean>>;
}

export type DashboardSectionKey =
  | 'actions'
  | 'dispatch'
  | 'performance'
  | 'kpiLeads'
  | 'kpiCustomers'
  | 'kpiInvoiced'
  | 'kpiOrders'
  | 'stock';

export interface AppRole {
  id: string;
  name: string;
  access: 'Admin' | 'Manager' | 'Staff' | string;
  users_count: number;
  permissions: RolePermissions;
  is_system?: boolean;
  created_at?: string;
  updated_at?: string;
}
