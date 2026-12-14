import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { useAuth } from './context/AuthContext';
import { LoginView } from './components/auth/LoginView';
import { ResetPasswordView } from './components/auth/ResetPasswordView';
import { Sidebar } from './components/common/Sidebar';
// Field Tracking loads its map library only when opened (company flag `geo_tracking`)
const TrackingView = lazy(() => import('./components/tracking/TrackingView'));
import { Menu } from 'lucide-react';
import { ToastContainer, type ToastMessage } from './components/common/Toast';
import { QuickAskBot } from './components/common/QuickAskBot';
import { DashboardView } from './components/dashboard/DashboardView';
import { TaskBoard } from './components/tasks/TaskBoard';
import { DashboardCharts } from './components/tasks/DashboardCharts';
import { LeadActivityCard } from './components/tasks/LeadActivityCard';
import { LeadsByStageCard } from './components/tasks/LeadsByStageCard';
import { CycleDecisionModal } from './components/tasks/CycleDecisionModal';
import { followupEngine, logLeadEvent } from './services/followupEngine';
import { phoneService, describeOwner, type PhoneExclude, type PhoneOwner } from './services/phoneService';
import type { TaskEditPatch } from './components/tasks/TaskEditModal';
import { resolveFollowupRules, followupLabel, type FollowupRules } from './lib/followupRules';
import { devFlagOverrides } from './lib/devFlags';
import { TaskFormModal, type TaskRelation } from './components/tasks/TaskFormModal';
import { crmTasksService, type NewCrmTask } from './services/crmTasksService';

// Leads Components
import { LeadsList } from './components/leads/LeadsList';
import { LeadFormModal } from './components/leads/LeadFormModal';
import { LeadDetailModal } from './components/leads/LeadDetailModal';

// Customers Components
import { CustomersList } from './components/customers/CustomersList';
import { CustomerFormModal } from './components/customers/CustomerFormModal';
import { CustomerDetailModal } from './components/customers/CustomerDetailModal';

// Sales Components
import { SalesList } from './components/sales/SalesList';
import { OrderFormModal } from './components/sales/OrderFormModal';
import { OrderDetailModal } from './components/sales/OrderDetailModal';
import { PaymentModal } from './components/sales/PaymentModal';
import { EditPaymentModal } from './components/sales/EditPaymentModal';
import { CancelOrderModal } from './components/sales/CancelOrderModal';
import { docLabel, paymentStatusFor } from './components/sales/salesUtils';
import { InventoryModal } from './components/sales/InventoryModal';

// Expenses Components
import { ExpensesList } from './components/expenses/ExpensesList';
import { ExpenseFormModal } from './components/expenses/ExpenseFormModal';
import { ExpenseApproveModal } from './components/expenses/ExpenseApproveModal';

// Reports & Settings Components
import { ReportsView } from './components/reports/ReportsView';
import { PurchaseView } from './components/purchase/PurchaseView';
import { canSeeAnyPurchase, DEFAULT_ROLE_PERMISSIONS, findRolePermissions, purchasePermission, purchaseSections, roleService } from './services/roleService';
import type { RoleModulePermission, RolePermissions, Warehouse, WarehouseStockMap } from './types/crm';
import { newDispatch, type DispatchChoiceValue } from './components/sales/DispatchChoice';
import { SettingsView } from './components/settings/SettingsView';
import { ModuleVisibilityModal } from './components/common/ModuleVisibilityModal';
import { PlatformConsole } from './components/platform/PlatformConsole';
import { BillingOnlyView } from './components/settings/BillingOnlyView';

// Services
import { leadsService } from './services/leadsService';
import { customersService } from './services/customersService';
import { salesService } from './services/salesService';
import { expensesService } from './services/expensesService';
import { inventoryService } from './services/inventoryService';
import { paymentsService } from './services/paymentsService';
import { settingsService } from './services/settingsService';
import { usersService } from './services/usersService';
import { companySettingsService } from './services/companySettingsService';
import { applyBrandTheme } from './lib/applyBrandTheme';
import { crmConfigService, DEFAULT_CONFIG } from './services/crmConfigService';
import { templateService } from './services/templateService';
import { TemplatesPanel } from './components/settings/TemplatesPanel';
import { warehouseService } from './services/warehouseService';

import type {
  CrmConfig,
  Lead,
  Customer,
  SalesOrder,
  Expense,
  InventoryItem,
  PaymentRecord,
  TeamUser,
  ModuleVisibilityConfig,
  DashboardCardsConfig,
  CrmTask,
} from './types/crm';

const DEFAULT_MODULES: ModuleVisibilityConfig = {
  leads: true,
  customers: true,
  sales: true,
  expenses: true,
  reports: true,
  settings: true,
};

const DEFAULT_DASHBOARD_CARDS: DashboardCardsConfig = {
  quickStats: true,
  leadsChart: false,
  attendanceChart: true,
  visitsChart: true,
  tasksChart: true,
  callsSummary: true,
  visitsList: true,
  tasksList: true,
  ordersList: true,
  customerReminders: true,
};

export function App() {
  const { isAuthenticated, isLoading: authLoading, user, refreshAccount, recoveryMode } = useAuth();
  const currentUserName = user?.name || '';
  const [crmConfig, setCrmConfig] = useState<CrmConfig>(DEFAULT_CONFIG);

  // Navigation & Layout State
  const [currentTab, setCurrentTab] = useState<string>('dashboard');
  const [isSidebarOpenMobile, setIsSidebarOpenMobile] = useState<boolean>(false);
  // the top-bar "All Staff" filter was removed; each module has its own Staff filter
  const [selectedStaff] = useState<string>('All');

  // Module & Dashboard Card Visibility Customizer
  const [moduleVisibility, setModuleVisibility] = useState<ModuleVisibilityConfig>(() => {
    try {
      const saved = localStorage.getItem('myteams_module_visibility');
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return DEFAULT_MODULES;
  });

  const [dashboardCards, setDashboardCards] = useState<DashboardCardsConfig>(() => {
    try {
      const saved = localStorage.getItem('myteams_dashboard_cards');
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return DEFAULT_DASHBOARD_CARDS;
  });

  // per-company feature flags (company_settings.feature_flags); empty = all off
  const [featureFlags, setFeatureFlags] = useState<Record<string, boolean>>({});
  const [optionalPhone, setOptionalPhone] = useState(false);
  // "Contacts Duplicate" (Settings → Customer Settings): off (default) = one mobile number can have only one lead / customer
  const [contactsDuplicate, setContactsDuplicate] = useState(false);
  // Tasks / follow-ups (flag `task_manager`, off unless a company is switched on)
  const taskManager = featureFlags.task_manager === true;
  // automatic follow-up cycle per lead stage (needs task_manager), and "keep Dispatch / Stock / Targets on the task dashboard"
  const autoFollowups = taskManager && featureFlags.auto_followups === true;
  const keepClassicSections = featureFlags.keep_classic_sections === true;
  // several warehouses (IV SQUARE): Warehouses tab in Purchase, a warehouse on purchases / invoices / stock entries
  const multiWarehouse = featureFlags.multi_warehouse === true;
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseStock, setWarehouseStock] = useState<WarehouseStockMap>({});
  const [followupRules, setFollowupRules] = useState<FollowupRules>(() => resolveFollowupRules(undefined));
  const [cycleDecision, setCycleDecision] = useState<{ lead: Lead; task: CrmTask } | null>(null);
  const [crmTasks, setCrmTasks] = useState<CrmTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState('');
  const [taskForm, setTaskForm] = useState<{ open: boolean; relation: TaskRelation | null }>({ open: false, relation: null });
  const [taskStaffFilter, setTaskStaffFilter] = useState('all');
  // a dashboard click that opens the Leads list already filtered by stage / country
  const [leadsPreset, setLeadsPreset] = useState<{ stage?: string; country?: string; ids?: string[]; label?: string; nonce: number } | null>(null);
  const openLeadsWith = (p: { stage?: string; country?: string; ids?: string[]; label?: string }) => {
    setLeadsPreset({ ...p, nonce: Date.now() });
    setCurrentTab('leads');
  };
  // the preset only applies to the Leads list opened by that click, not to a later visit from the menu
  useEffect(() => {
    if (currentTab !== 'leads') setLeadsPreset(null);
  }, [currentTab]);

  const [isModuleModalOpen, setIsModuleModalOpen] = useState(false);
  const [isSavingVisibility, setIsSavingVisibility] = useState(false);

  // Sync to localStorage and Supabase Cloud — with loading + toast feedback
  const handleToggleModule = async (key: keyof ModuleVisibilityConfig) => {
    if (isSavingVisibility) return;
    const next: ModuleVisibilityConfig = { ...moduleVisibility, [key]: !moduleVisibility[key] };
    setModuleVisibility(next);
    localStorage.setItem('myteams_module_visibility', JSON.stringify(next));
    setIsSavingVisibility(true);
    try {
      await companySettingsService.updateModuleVisibility(next, dashboardCards);
      addToast('success', `Module "${key}" ${next[key] ? 'enabled' : 'hidden'} successfully.`);
    } catch {
      addToast('error', 'Failed to save module visibility. Please try again.');
    } finally {
      setIsSavingVisibility(false);
    }
  };

  const handleSetAllModules = async (visible: boolean) => {
    if (isSavingVisibility) return;
    const next: ModuleVisibilityConfig = {
      leads: visible,
      customers: visible,
      sales: visible,
      expenses: visible,
      reports: visible,
      settings: visible,
    };
    setModuleVisibility(next);
    localStorage.setItem('myteams_module_visibility', JSON.stringify(next));
    setIsSavingVisibility(true);
    try {
      await companySettingsService.updateModuleVisibility(next, dashboardCards);
      addToast('success', visible ? 'All modules are now visible.' : 'All modules hidden.');
    } catch {
      addToast('error', 'Failed to save module visibility. Please try again.');
    } finally {
      setIsSavingVisibility(false);
    }
  };

  const handleToggleCard = async (key: keyof DashboardCardsConfig) => {
    if (isSavingVisibility) return;
    const next: DashboardCardsConfig = { ...dashboardCards, [key]: !dashboardCards[key] };
    setDashboardCards(next);
    localStorage.setItem('myteams_dashboard_cards', JSON.stringify(next));
    setIsSavingVisibility(true);
    try {
      await companySettingsService.updateModuleVisibility(moduleVisibility, next);
      addToast('success', `Card "${key}" ${next[key] ? 'shown' : 'hidden'} successfully.`);
    } catch {
      addToast('error', 'Failed to save card visibility. Please try again.');
    } finally {
      setIsSavingVisibility(false);
    }
  };

  const handleSetAllCards = async (visible: boolean) => {
    if (isSavingVisibility) return;
    const next: DashboardCardsConfig = {
      quickStats: visible,
      leadsChart: visible,
      attendanceChart: visible,
      visitsChart: visible,
      tasksChart: visible,
      callsSummary: visible,
      visitsList: visible,
      tasksList: visible,
      ordersList: visible,
      customerReminders: visible,
    };
    setDashboardCards(next);
    localStorage.setItem('myteams_dashboard_cards', JSON.stringify(next));
    setIsSavingVisibility(true);
    try {
      await companySettingsService.updateModuleVisibility(moduleVisibility, next);
      addToast('success', visible ? 'All dashboard cards are now visible.' : 'All dashboard cards hidden.');
    } catch {
      addToast('error', 'Failed to save card visibility. Please try again.');
    } finally {
      setIsSavingVisibility(false);
    }
  };

  const handleResetDefaults = async () => {
    if (isSavingVisibility) return;
    setModuleVisibility(DEFAULT_MODULES);
    setDashboardCards(DEFAULT_DASHBOARD_CARDS);
    localStorage.removeItem('myteams_module_visibility');
    localStorage.removeItem('myteams_dashboard_cards');
    setIsSavingVisibility(true);
    try {
      await companySettingsService.updateModuleVisibility(DEFAULT_MODULES, DEFAULT_DASHBOARD_CARDS);
      addToast('info', 'Visibility preferences reset to default.');
    } catch {
      addToast('error', 'Failed to reset visibility defaults.');
    } finally {
      setIsSavingVisibility(false);
    }
  };

  // Redirect if current tab becomes hidden
  useEffect(() => {
    if (
      currentTab !== 'dashboard' &&
      ((currentTab === 'tasks' && featureFlags.task_manager !== true) ||
        moduleVisibility[currentTab as keyof ModuleVisibilityConfig] === false ||
        (currentTab === 'settings' && user?.role !== 'admin') ||
        (currentTab === 'platform' && !user?.is_platform_admin))
    ) {
      setCurrentTab('dashboard');
    }
  }, [currentTab, moduleVisibility, user?.role, user?.is_platform_admin, featureFlags.task_manager]);

  // CRM Data State
  const [leads, setLeads] = useState<Lead[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [users, setUsers] = useState<TeamUser[]>([]);

  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // Toast Alerts State
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Modals: Leads
  const [isAddLeadOpen, setIsAddLeadOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [detailLead, setDetailLead] = useState<Lead | null>(null);

  // Modals: Customers
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [detailCustomer, setDetailCustomer] = useState<Customer | null>(null);

  // Modals: Sales Orders / Invoices
  const [isAddOrderOpen, setIsAddOrderOpen] = useState(false);
  const [defaultOrderType, setDefaultOrderType] = useState<SalesOrder['type']>('invoice');
  const [orderCustomerId, setOrderCustomerId] = useState('');
  const [editingOrder, setEditingOrder] = useState<SalesOrder | null>(null);
  const [detailOrder, setDetailOrder] = useState<SalesOrder | null>(null);
  const [isRecordPaymentOpen, setIsRecordPaymentOpen] = useState(false);
  const [paymentPrefill, setPaymentPrefill] = useState<{
    salesId: string;
    contactName?: string;
    companyName?: string;
    amount?: number;
    staffName?: string;
  } | null>(null);
  const [paymentsVersion, setPaymentsVersion] = useState(0);
  const [editPaymentId, setEditPaymentId] = useState<string | null>(null);
  const [orderConfirm, setOrderConfirm] = useState<{ order: SalesOrder; mode: 'cancel' | 'convert' } | null>(null);
  const [isOrderConfirmBusy, setIsOrderConfirmBusy] = useState(false);
  const [isAddInventoryOpen, setIsAddInventoryOpen] = useState(false);

  // Modals: Expenses
  const [isAddExpenseOpen, setIsAddExpenseOpen] = useState(false);
  const [reviewExpense, setReviewExpense] = useState<Expense | null>(null);

  const addToast = (type: 'success' | 'error' | 'info', message: string) => {
    const id = Date.now().toString();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Fetch all CRM records
  const loadAllData = useCallback(async () => {
    try {
      setIsRefreshing(true);
      const [
        leadsData,
        customersData,
        ordersData,
        expensesData,
        inventoryData,
        paymentsData,
        usersData,
        settingsData,
        configData,
      ] = await Promise.all([
        leadsService.fetchLeads(),
        customersService.fetchCustomers(),
        salesService.fetchOrders(),
        expensesService.fetchExpenses(),
        inventoryService.fetchInventory(),
        paymentsService.fetchPayments(),
        usersService.fetchUsers(),
        companySettingsService.fetchSettings(),
        crmConfigService.fetchConfig(),
        templateService.fetchTemplates(),
      ]);

      setCrmConfig(configData);
      setLeads(leadsData);
      setCustomers(customersData);
      setOrders(ordersData);
      setExpenses(expensesData);
      setInventory(inventoryData);
      setPayments(paymentsData);
      setUsers(usersData);

      if (settingsData?.modules) {
        setModuleVisibility(settingsData.modules);
        localStorage.setItem('myteams_module_visibility', JSON.stringify(settingsData.modules));
      }
      setFeatureFlags({ ...(settingsData?.featureFlags ?? {}), ...devFlagOverrides() });
      setFollowupRules(resolveFollowupRules(settingsData?.followupRules));
      setOptionalPhone(settingsData?.optionalPhone === true);
      setContactsDuplicate(settingsData?.contactsDuplicate === true);
      applyBrandTheme(settingsData?.theme);
      if (settingsData?.cards) {
        setDashboardCards(settingsData.cards);
        localStorage.setItem('myteams_dashboard_cards', JSON.stringify(settingsData.cards));
      }
    } catch (err: unknown) {
      console.error('Failed to load CRM data:', err);
      addToast('error', 'Failed to synchronize latest data.');
    } finally {
      setIsLoadingData(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      loadAllData();
    }
  }, [isAuthenticated, loadAllData]);

  // Role-based access (the database enforces the same rules through RLS):
  // Admin -> everyone, Manager -> self + reporting chain, Staff -> self.
  const isAdmin = user?.role === 'admin';
  // flag `admin_only_download` (company-specific): hides "Download All" on Leads/Customers/PI/Invoice from non-admins
  const canDownloadAll = featureFlags.admin_only_download !== true || isAdmin;

  // Purchase module access comes from Settings → Roles (re-read when switching modules,
  // so a change saved in Settings applies straight away)
  const [purchasePerm, setPurchasePerm] = useState<RoleModulePermission>({ enabled: false });
  // Dispatch department = a role with the Dispatch right ticked (Settings → Roles)
  const [roleCanDispatch, setRoleCanDispatch] = useState(false);
  // Dashboard sections the user's role may see (Settings → Roles); only used when flag `dashboard_roles` is on
  const [roleDashboard, setRoleDashboard] = useState<RolePermissions['dashboard']>(undefined);
  // Templates module (flag `templates_module`): rights of the user's role, Settings → Roles → Templates
  const [templatePerm, setTemplatePerm] = useState<RoleModulePermission | undefined>(undefined);
  // Purchase → Warehouses (flag `multi_warehouse`): rights of the user's role, Settings → Roles → Warehouses
  const [warehousePerm, setWarehousePerm] = useState<RoleModulePermission | undefined>(undefined);
  // the whole role (Quick Questions shows only the questions the role has rights for); null = not loaded yet
  const [rolePerms, setRolePerms] = useState<RolePermissions | null>(null);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    roleService
      .fetchRoles()
      .then((roles) => {
        if (!alive) return;
        const perms = findRolePermissions(roles, user.role_name, user.role);
        setPurchasePerm(purchasePermission(perms, user.role));
        setRoleCanDispatch(perms.dispatch === true);
        setRoleDashboard(perms.dashboard);
        setTemplatePerm(perms.templates);
        setWarehousePerm(perms.warehouses);
        setRolePerms(perms);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user, currentTab]);
  // Warehouses: Admin always; other roles only when Settings → Roles → Warehouses is ticked
  const warehouseAccess = {
    view: multiWarehouse && (isAdmin || warehousePerm?.enabled === true),
    add: multiWarehouse && (isAdmin || warehousePerm?.add === true),
    edit: multiWarehouse && (isAdmin || warehousePerm?.edit === true),
    delete: multiWarehouse && (isAdmin || warehousePerm?.delete === true),
  };
  // the Purchase menu also opens for someone who has only the Warehouses right
  const canSeePurchase = canSeeAnyPurchase(purchasePerm) || warehouseAccess.view;
  const canSeeTemplates = featureFlags.templates_module === true && (isAdmin || templatePerm?.enabled === true);
  // Field Tracking (flag `geo_tracking`): Admin, or a role with Settings → Roles → Location Tracking ticked
  const geoTracking = featureFlags.geo_tracking === true;
  const canSeeTracking = geoTracking && (isAdmin || rolePerms?.location_tracking === true);
  // Quick Questions: a module right from Settings → Roles (Admin always; a role saved without it gets its level's default;
  // until the role is loaded nothing extra is shown)
  const roleAllows = (m: 'leads' | 'inventory' | 'expenses' | 'invoices') => {
    if (isAdmin) return true;
    if (!rolePerms) return false;
    const level = user?.role === 'manager' ? 'manager' : 'staff';
    return (rolePerms[m] ?? DEFAULT_ROLE_PERMISSIONS[level][m])?.enabled === true;
  };
  const fullName = (u: TeamUser) => `${u.first_name} ${u.last_name}`.trim();
  const myTeamNames = (() => {
    const me = currentUserName.trim().toLowerCase();
    const names = new Set<string>(me ? [me] : []);
    let grew = true;
    while (grew) {
      grew = false;
      users.forEach((u) => {
        const n = fullName(u).toLowerCase();
        if (!names.has(n) && names.has((u.reporting_head || '').trim().toLowerCase())) {
          names.add(n);
          grew = true;
        }
      });
    }
    return names;
  })();

  // Staff list = people this user may assign records to (Admin: everyone)
  const staffList = (() => {
    const seen = new Map<string, string>();
    [
      ...users.filter((u) => u.is_active !== false).map(fullName),
      ...leads.map((l) => l.staff_name),
      ...customers.map((c) => c.staff_name),
      ...orders.map((o) => o.staff_name),
    ].forEach((s) => {
      const name = (s || '').trim();
      if (!name || seen.has(name.toLowerCase())) return;
      if (!isAdmin && !myTeamNames.has(name.toLowerCase())) return;
      seen.set(name.toLowerCase(), name);
    });
    const list = [...seen.values()].sort((a, b) => a.localeCompare(b));
    // Put the signed-in user first so new records default to them
    const mine = list.findIndex((n) => n.toLowerCase() === currentUserName.trim().toLowerCase());
    if (mine > 0) list.unshift(...list.splice(mine, 1));
    return list;
  })();

  // ── Tasks / follow-ups (flag `task_manager`) ──
  const canAssignTasks = isAdmin || user?.role === 'manager';
  // tasks go to real users only (not to names that merely appear on old leads), limited to the user's team
  const taskStaff = (() => {
    const seen = new Map<string, string>();
    users
      .filter((u) => u.is_active !== false)
      .map(fullName)
      .forEach((n) => {
        const name = n.trim();
        if (!name || seen.has(name.toLowerCase())) return;
        if (!isAdmin && !myTeamNames.has(name.toLowerCase())) return;
        seen.set(name.toLowerCase(), name);
      });
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  })();

  const loadTasks = useCallback(async () => {
    setTasksLoading(true);
    try {
      setCrmTasks(await crmTasksService.fetchTasks());
      setTasksError('');
    } catch (err) {
      console.warn('Could not load tasks:', err);
      setTasksError('Tasks could not be loaded. If this is new, the tasks table has not been set up yet.');
    } finally {
      setTasksLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!taskManager || !user?.id) {
      setCrmTasks([]);
      return;
    }
    loadTasks();
    const timer = setInterval(loadTasks, 120000); // pick up tasks given by others
    return () => clearInterval(timer);
  }, [taskManager, user?.id, loadTasks]);

  // An automatic follow-up belongs to the stage it was made for: when the lead has moved to another stage (also from
  // another device) the old follow-up is hidden and cancelled, so only the current stage's follow-ups show.
  const staleAutoIds = useMemo(() => {
    if (!autoFollowups) return [] as string[];
    const stageOf = new Map(leads.map((l) => [l.id, l.stage]));
    return crmTasks
      .filter((t) => t.status === 'pending' && t.auto_stage && t.lead_id && stageOf.has(t.lead_id) && stageOf.get(t.lead_id) !== t.auto_stage)
      .map((t) => t.id);
  }, [autoFollowups, crmTasks, leads]);
  const staleSet = useMemo(() => new Set(staleAutoIds), [staleAutoIds]);
  const visibleTasks = useMemo(() => (staleSet.size ? crmTasks.filter((t) => !staleSet.has(t.id)) : crmTasks), [crmTasks, staleSet]);
  const cancelledStale = useRef<Set<string>>(new Set());
  useEffect(() => {
    const fresh = staleAutoIds.filter((id) => !cancelledStale.current.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => cancelledStale.current.add(id));
    crmTasksService.cancelStaleAuto(fresh).catch((err) => console.warn('Could not cancel stale follow-ups:', err));
  }, [staleAutoIds]);

  // Admin may edit any task and delete any task; others can delete only what they gave themselves (automatic follow-ups: Admin only)
  const canDeleteTask = (t: CrmTask) => isAdmin || (t.assigned_by !== 'Auto follow-up' && t.assigned_by === currentUserName);
  const handleTaskEdit = async (t: CrmTask, patch: TaskEditPatch) => {
    await crmTasksService.updateTask(t.id, patch);
    patchTask(t.id, patch);
    addToast('success', 'Task updated.');
    if (t.lead_id) {
      const changes = [
        patch.due_at !== t.due_at ? `due ${new Date(patch.due_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : '',
        patch.assigned_to !== t.assigned_to ? `now for ${patch.assigned_to}` : '',
        patch.title !== t.title ? 'text changed' : '',
        patch.type !== t.type ? `type ${patch.type}` : '',
        patch.priority !== t.priority ? `priority ${patch.priority}` : '',
      ].filter(Boolean);
      logLeadEvent(t.lead_id, `Task edited by ${currentUserName}: ${t.title}${changes.length ? ` (${changes.join(', ')})` : ''}`, currentUserName).catch(() => undefined);
    }
  };

  // sidebar count: pending tasks whose time has come (overdue + still due today); refreshed with the list
  const taskBadge = taskManager
    ? visibleTasks.filter(
        (t) =>
          t.status === 'pending' &&
          new Date(t.due_at).getTime() < new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 1).getTime() &&
          (canAssignTasks ? true : t.assigned_to === currentUserName)
      ).length
    : 0;

  const handleCreateTask = async (task: NewCrmTask) => {
    const created = await crmTasksService.createTask(task);
    setCrmTasks((prev) => [...prev, created]);
    addToast('success', 'Task saved.');
  };
  // The task window shows the error itself when one of these throws, so they just save, update the list and toast.
  const patchTask = (id: string, patch: Partial<CrmTask>) =>
    setCrmTasks((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const handleTaskComplete = async (t: CrmTask, note: string) => {
    const notes = await crmTasksService.completeTask(t, currentUserName, note);
    patchTask(t.id, { status: 'done', completed_at: new Date().toISOString(), completed_by: currentUserName, ...(notes ? { notes } : {}) });
    addToast('success', 'Task completed.');
    if (!t.lead_id || !autoFollowups) return;
    // the lead's history keeps a line for every finished follow-up
    followupEngine.logCompleted(t, currentUserName, note).catch(() => undefined);
    if (t.auto_stage) {
      const lead = leads.find((l) => l.id === t.lead_id);
      if (!lead) return;
      try {
        const result = await followupEngine.afterComplete({ task: t, lead, rules: followupRules, stageName: stageLabel, actor: currentUserName });
        if (result.next) {
          addToast('info', `Next: ${followupLabel(result.next)} on ${new Date(result.next.due_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}.`);
        }
        if (result.ask) setCycleDecision({ lead, task: t });
        await loadTasks();
      } catch (err) {
        console.warn('Could not schedule the next follow-up:', err);
        addToast('error', 'Task completed, but the next follow-up could not be scheduled.');
      }
    }
  };
  const decideCycle = async (kind: 'repeat' | 'disqualify' | 'skip') => {
    if (!cycleDecision) return;
    const { lead, task } = cycleDecision;
    if (kind === 'repeat') {
      const next = await followupEngine.repeatCycle({ lead, cycle: (task.auto_cycle || 1) + 1, rules: followupRules, stageName: stageLabel, actor: currentUserName });
      if (next) addToast('info', `Cycle ${next.auto_cycle} started: ${followupLabel(next)} on ${new Date(next.due_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}.`);
    } else if (kind === 'disqualify') {
      const target = crmConfig.stages.find((s) => s.key === 'disqualified')?.key;
      if (!target) throw new Error('This company has no "Disqualified" stage.');
      await handleLeadStageChange(lead.id, target);
    } else {
      await followupEngine.stopCycle(lead, stageLabel(task.auto_stage || lead.stage), currentUserName);
    }
    setCycleDecision(null);
    await loadTasks();
  };
  const handleTaskReschedule = async (t: CrmTask, dueIso: string, note: string) => {
    const notes = await crmTasksService.rescheduleTask(t, dueIso, currentUserName, note);
    patchTask(t.id, { due_at: dueIso, ...(notes ? { notes } : {}) });
    addToast('success', 'Task rescheduled.');
  };
  const handleTaskAddNote = async (t: CrmTask, note: string) => {
    const notes = await crmTasksService.addNote(t, note, currentUserName);
    patchTask(t.id, { notes });
  };
  const handleTaskReopen = async (t: CrmTask) => {
    await crmTasksService.reopenTask(t.id);
    patchTask(t.id, { status: 'pending', completed_at: null, completed_by: null });
  };
  const handleTaskDelete = async (t: CrmTask) => {
    await crmTasksService.deleteTask(t.id);
    setCrmTasks((list) => list.filter((x) => x.id !== t.id));
    addToast('success', 'Task deleted.');
  };

  // Settings are Admin-only (UpTeams behaviour)
  const effectiveModules: ModuleVisibilityConfig = isAdmin ? moduleVisibility : { ...moduleVisibility, settings: false };

  // Filter items by staff if selected
  const displayedLeads =
    selectedStaff === 'All'
      ? leads
      : leads.filter((l) => l.staff_name === selectedStaff);

  const displayedCustomers =
    selectedStaff === 'All'
      ? customers
      : customers.filter((c) => c.staff_name === selectedStaff);

  const displayedOrders =
    selectedStaff === 'All'
      ? orders
      : orders.filter((o) => o.staff_name === selectedStaff);

  const displayedExpenses =
    selectedStaff === 'All'
      ? expenses
      : expenses.filter((e) => e.staff_name === selectedStaff);

  // ==========================================
  // LEADS CRUD HANDLERS
  // ==========================================
  const replaceLead = (updated: Lead) => {
    setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
    if (detailLead?.id === updated.id) setDetailLead(updated);
  };

  const stageLabel = (key: string) => crmConfig.stages.find((s) => s.key === key)?.name || key;

  // One mobile number = one lead / customer. null = the number is free (or the company allows duplicates).
  const checkPhone = async (phone: string, exclude: PhoneExclude): Promise<PhoneOwner | null> =>
    contactsDuplicate ? null : phoneService.findOwner(phone, exclude, { leads, customers });
  const checkNumbers = async (keys: string[]): Promise<Map<string, PhoneOwner>> =>
    contactsDuplicate ? new Map() : phoneService.existingKeys(keys, { leads, customers });

  // Automatic follow-ups (flag auto_followups): a lead that moves into a stage with a cycle gets its first follow-up,
  // waiting ones of the old stage are cancelled, and they follow the lead when it gets another sales executive.
  const runLeadFollowups = async (previous: Lead | null, updated: Lead) => {
    if (!autoFollowups) return;
    try {
      if (!previous || previous.stage !== updated.stage) {
        const task = await followupEngine.onStageChange({
          lead: updated,
          previousStage: previous?.stage,
          rules: followupRules,
          stageName: stageLabel,
          actor: currentUserName,
        });
        if (task) {
          addToast('info', `${followupLabel(task)} scheduled for ${new Date(task.due_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} (${task.assigned_to}).`);
        }
        await loadTasks();
      } else if (previous && (previous.staff_name || '') !== (updated.staff_name || '') && updated.staff_name) {
        await crmTasksService.reassignPendingAuto(updated.id, updated.staff_name);
        await loadTasks();
      }
    } catch (err) {
      console.warn('Follow-up scheduling failed:', err);
      addToast('error', 'Lead saved, but its follow-up could not be scheduled.');
    }
  };

  const handleSaveLead = async (leadData: Partial<Lead>) => {
    if (editingLead) {
      const updated = await leadsService.updateLead(
        editingLead.id,
        { ...leadData, updated_by_name: currentUserName },
        editingLead
      );
      replaceLead(updated);
      addToast('success', `Lead #${updated.lead_number} updated successfully.`);
      await runLeadFollowups(editingLead, updated);
    } else {
      const created = await leadsService.createLead({ ...leadData, created_by_name: currentUserName });
      setLeads((prev) => [created, ...prev]);
      addToast('success', `Lead #${created.lead_number} added successfully.`);
      await runLeadFollowups(null, created);
    }
    setEditingLead(null);
  };

  const handleDeleteLead = async (id: string) => {
    try {
      await leadsService.deleteLead(id);
      setLeads((prev) => prev.filter((l) => l.id !== id));
      if (detailLead?.id === id) setDetailLead(null);
      addToast('info', 'Lead deleted from database.');
    } catch {
      addToast('error', 'Could not delete lead.');
    }
  };

  const handleBulkDeleteLeads = async (ids: string[]) => {
    try {
      await leadsService.deleteLeads(ids);
      const gone = new Set(ids);
      setLeads((prev) => prev.filter((l) => !gone.has(l.id)));
      addToast('info', `${ids.length} leads deleted.`);
    } catch {
      addToast('error', 'Could not delete the selected leads.');
    }
  };

  const handleBulkAssignLeads = async (ids: string[], staffName: string) => {
    try {
      await leadsService.assignStaff(ids, staffName);
      const set = new Set(ids);
      setLeads((prev) => prev.map((l) => (set.has(l.id) ? { ...l, staff_name: staffName } : l)));
      addToast('success', `${ids.length} leads assigned to ${staffName}.`);
      if (autoFollowups) {
        // waiting automatic follow-ups move to the new sales executive
        try {
          for (const id of ids) await crmTasksService.reassignPendingAuto(id, staffName);
          await loadTasks();
        } catch (err) {
          console.warn('Could not move follow-ups to the new staff:', err);
        }
      }
    } catch {
      addToast('error', 'Could not assign staff.');
    }
  };

  const handleImportLeads = async (rows: Partial<Lead>[]) => {
    const n = await leadsService.importLeads(
      rows.map((r) => ({ ...r, created_by_name: currentUserName }))
    );
    setLeads(await leadsService.fetchLeads());
    addToast('success', `${n} leads imported.`);
    return n;
  };

  const handleUpdateLeadFields = async (leadId: string, updates: Partial<Lead>) => {
    try {
      const previous = leads.find((l) => l.id === leadId) || null;
      const updated = await leadsService.updateLead(leadId, { ...updates, updated_by_name: currentUserName });
      replaceLead(updated);
      await runLeadFollowups(previous, updated);
    } catch {
      addToast('error', 'Failed to update lead.');
    }
  };

  const handleLeadStageChange = async (leadId: string, stage: string) => {
    const previous = leads.find((l) => l.id === leadId) || null;
    try {
      const updated = await leadsService.updateLead(
        leadId,
        { stage, updated_by_name: currentUserName },
        previous
      );
      replaceLead(updated);
      addToast('success', `Lead stage updated to ${stageLabel(stage)}.`);
      await runLeadFollowups(previous, updated);
    } catch {
      addToast('error', 'Failed to change stage.');
    }
  };

  const handleConvertToCustomer = async (lead: Lead) => {
    try {
      // A converted UpTeams contact is already a customer — reuse it instead of duplicating
      let customer = lead.customer_id ? customers.find((c) => c.id === lead.customer_id) : undefined;
      if (!customer) {
        // the lead's own number is fine, but another customer must not already have it
        const owner = lead.phone ? await checkPhone(lead.phone, { leadId: lead.id, customerId: lead.customer_id }) : null;
        if (owner) {
          addToast('error', `Cannot convert: this mobile number is already used by ${describeOwner(owner)}.`);
          return;
        }
        customer = await customersService.createCustomer({
          name: lead.name,
          company: lead.company || '',
          phone: lead.phone,
          email: lead.email || '',
          website: lead.website || '',
          gst: lead.gst || '',
          territory: lead.territory || '',
          street: lead.street || '',
          area: lead.area || '',
          lat_long: lead.lat_long || '',
          city: lead.city || '',
          state: lead.state || '',
          pincode: lead.pincode || '',
          country: lead.country || '',
          address: lead.address || '',
          reference: lead.contact_reference || '',
          staff_name: lead.staff_name || '',
          category:
            crmConfig.customerCategories.find((c) => c.is_default)?.name ||
            crmConfig.customerCategories[0]?.name ||
            'New',
          status: 'Active',
          created_by: currentUserName,
        });
        setCustomers((prev) => [customer!, ...prev]);
      }

      const closedStage =
        crmConfig.stages.find((s) => s.key === 'converted')?.key ||
        crmConfig.stages.find((s) => s.status === 'closed')?.key ||
        'converted';
      const updatedLead = await leadsService.updateLead(
        lead.id,
        { stage: closedStage, customer_id: customer.id, updated_by_name: currentUserName },
        lead
      );
      replaceLead(updatedLead);
      await runLeadFollowups(lead, updatedLead);

      addToast('success', `Lead #${lead.lead_number} converted to customer #${customer.customer_number}.`);
    } catch (err) {
      console.error('Error converting lead to customer:', err);
      addToast('error', 'Failed to convert lead to customer.');
    }
  };

  // ==========================================
  // CUSTOMERS CRUD HANDLERS
  // ==========================================
  const handleSaveCustomer = async (custData: Partial<Customer>) => {
    if (editingCustomer) {
      const updated = await customersService.updateCustomer(editingCustomer.id, custData, editingCustomer, currentUserName);
      setCustomers((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      if (detailCustomer?.id === updated.id) setDetailCustomer(updated);
      addToast('success', `Customer #${updated.customer_number} updated.`);
    } else {
      const created = await customersService.createCustomer({ ...custData, created_by: currentUserName || undefined });
      setCustomers((prev) => [created, ...prev]);
      addToast('success', `Customer #${created.customer_number} added.`);
    }
    setEditingCustomer(null);
  };

  const handleImportCustomers = async (rows: Partial<Customer>[]) => {
    const n = await customersService.importCustomers(
      rows.map((r) => ({ ...r, created_by: currentUserName }))
    );
    setCustomers(await customersService.fetchCustomers());
    addToast('success', `${n} customers imported.`);
    return n;
  };

  const handleDeleteCustomer = async (id: string) => {
    try {
      await customersService.deleteCustomer(id);
      setCustomers((prev) => prev.filter((c) => c.id !== id));
      if (detailCustomer?.id === id) setDetailCustomer(null);
      addToast('info', 'Customer deleted from database.');
    } catch {
      addToast('error', 'Could not delete customer.');
    }
  };

  const handleBulkDeleteCustomers = async (ids: string[]) => {
    try {
      await customersService.deleteCustomers(ids);
      const gone = new Set(ids);
      setCustomers((prev) => prev.filter((c) => !gone.has(c.id)));
      addToast('info', `${ids.length} customers deleted.`);
    } catch {
      addToast('error', 'Could not delete the selected customers.');
    }
  };

  const handleBulkAssignCustomers = async (ids: string[], staffName: string) => {
    try {
      await customersService.assignStaff(ids, staffName);
      const set = new Set(ids);
      setCustomers((prev) => prev.map((c) => (set.has(c.id) ? { ...c, staff_name: staffName } : c)));
      addToast('success', `${ids.length} customers assigned to ${staffName}.`);
    } catch {
      addToast('error', 'Could not assign staff.');
    }
  };

  const handleCustomerToggleStatus = async (
    customerId: string,
    newStatus: 'Active' | 'Inactive'
  ) => {
    try {
      const previous = customers.find((c) => c.id === customerId) || null;
      const updated = await customersService.updateCustomer(customerId, { status: newStatus }, previous, currentUserName);
      setCustomers((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      if (detailCustomer?.id === updated.id) setDetailCustomer(updated);
      addToast('success', `Customer marked as ${newStatus}.`);
    } catch {
      addToast('error', 'Failed to update customer status.');
    }
  };

  // ==========================================
  // SALES CRUD HANDLERS
  // ==========================================
  // Stock (net = purchases − invoiced qty) is recalculated by the database on every invoice change;
  // reload it so the Inventory tab shows the new figures.
  const refreshInventory = () => {
    inventoryService
      .fetchInventory()
      .then(setInventory)
      .catch(() => undefined);
    if (multiWarehouse) refreshWarehouses();
  };
  // multiple warehouses (flag `multi_warehouse`): the list and the stock of every product in each
  const refreshWarehouses = () => {
    warehouseService.fetchWarehouses().then(setWarehouses).catch(() => undefined);
    warehouseService.fetchStock().then(setWarehouseStock).catch(() => undefined);
  };
  useEffect(() => {
    if (multiWarehouse) refreshWarehouses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiWarehouse, currentTab]);

  // the arranged dashboard shows a low stock warning: re-read the stock whenever the dashboard is opened,
  // so a Low Stock Level just saved in Settings, or a purchase / invoice, shows up without reloading the page
  useEffect(() => {
    if (currentTab === 'dashboard' && keepClassicSections) refreshInventory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTab, keepClassicSections]);

  const handleSaveOrder = async (orderData: Partial<SalesOrder>) => {
    if (editingOrder) {
      if (editingOrder.type === 'invoice' && orderData.total_amount !== undefined) {
        // keep the invoice payment status right when its total changes
        orderData.payment_status = paymentStatusFor(Number(editingOrder.payment_amount || 0), Number(orderData.total_amount));
      }
      const updated = await salesService.updateOrder(editingOrder.id, orderData);
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (detailOrder?.id === updated.id) setDetailOrder(updated);
      addToast('success', `${updated.type.replace('_', ' ')} #${updated.order_number} updated.`);
    } else {
      const created = await salesService.createOrder(orderData);
      setOrders((prev) => [created, ...prev]);
      addToast('success', `${created.type.replace('_', ' ')} #${created.order_number} created.`);
    }
    setEditingOrder(null);
    refreshInventory();
  };

  const handleDeleteOrder = async (id: string) => {
    try {
      await salesService.deleteOrder(id);
      setOrders((prev) => prev.filter((o) => o.id !== id));
      if (detailOrder?.id === id) setDetailOrder(null);
      addToast('info', 'Sales document deleted.');
      refreshInventory();
    } catch {
      addToast('error', 'Could not delete sales document.');
    }
  };

  // flag `dispatch_notify`: the courier details were sent to the customer on WhatsApp: remember it on the invoice
  const handleCustomerNotified = async (order: SalesOrder) => {
    if (!order.dispatch) return;
    try {
      const dispatch = await salesService.markCustomerNotified(order, currentUserName);
      setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, dispatch } : o)));
      setDispatchQueue((prev) => ({ ...prev, orders: prev.orders.map((o) => (o.id === order.id ? { ...o, dispatch } : o)) }));
      addToast('success', 'Courier details sent. Order complete.');
    } catch (e) {
      addToast('error', `The message was opened, but it could not be marked as sent: ${e instanceof Error ? e.message : ''}`);
    }
  };

  const handleOrderStatusChange = async (
    id: string,
    newStatus: SalesOrder['status']
  ) => {
    try {
      const updated = await salesService.updateOrder(id, { status: newStatus });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (detailOrder?.id === updated.id) setDetailOrder(updated);
      addToast(
        'success',
        newStatus === 'open' && updated.type === 'proforma_invoice'
          ? `Proforma Invoice #${updated.order_number} re-opened.`
          : `Status updated to ${newStatus}.`
      );
      refreshInventory();
    } catch {
      addToast('error', 'Failed to update order status.');
    }
  };

  // Cancel / Convert to Invoice (UpTeams actions) — shared by the list and the detail view
  const handleOrderConfirm = async (id: string, opts?: { dispatch?: DispatchChoiceValue; warehouseId?: string }) => {
    if (!orderConfirm || orderConfirm.order.id !== id) return;
    setIsOrderConfirmBusy(true);
    try {
      if (orderConfirm.mode === 'convert') {
        const company = await settingsService.fetchCompany();
        const { invoice, proforma } = await salesService.convertToInvoice(
          orderConfirm.order,
          company?.invoice_prefix || 'INV-',
          newDispatch(opts?.dispatch || 'department', currentUserName),
          opts?.warehouseId
        );
        setOrders((prev) => [invoice, ...prev.map((o) => (o.id === proforma.id ? proforma : o))]);
        setDetailOrder(invoice);
        addToast(
          'success',
          `${docLabel(orderConfirm.order)} converted to Invoice ${docLabel(invoice)}. ${opts?.dispatch === 'self' ? 'Marked as self dispatched.' : 'Sent to Dispatch.'}`
        );
        refreshInventory();
      } else {
        await handleOrderStatusChange(id, 'cancelled');
      }
    } catch (e) {
      addToast('error', e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setIsOrderConfirmBusy(false);
    }
  };

  // ── Dispatch (invoice → dispatch department → courier / tracking → Dispatch Done) ──
  const canMarkDispatch = roleCanDispatch || isAdmin;
  // Dispatch department: their own role only sees their own sales, so the queue comes from a safe database function
  const [dispatchQueue, setDispatchQueue] = useState<{ orders: SalesOrder[]; customers: Customer[] }>({ orders: [], customers: [] });
  const loadDispatchQueue = useCallback(() => {
    if (!roleCanDispatch) return;
    salesService
      .fetchDispatchQueue()
      .then(setDispatchQueue)
      .catch(() => undefined);
  }, [roleCanDispatch]);
  useEffect(() => {
    if (user) loadDispatchQueue();
  }, [user, currentTab, loadDispatchQueue]);

  // flag `dispatch_notify`: while the Dashboard is open, keep the invoices (and so the Dispatch box) up to date: every
  // minute and whenever the user comes back to this tab, so an invoice sent to dispatch by someone else shows without a reload
  useEffect(() => {
    if (!isAuthenticated || featureFlags.dispatch_notify !== true || currentTab !== 'dashboard') return;
    let busy = false;
    const refresh = () => {
      if (busy || document.hidden) return;
      busy = true;
      salesService
        .fetchOrders('invoice')
        .then((invoices) => setOrders((prev) => [...invoices, ...prev.filter((o) => o.type !== 'invoice')]))
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
      loadDispatchQueue();
    };
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [isAuthenticated, featureFlags.dispatch_notify, currentTab, loadDispatchQueue]);

  /** every invoice in the dispatch flow that this user may see (Admin: all · Sales: own · Dispatch role: the whole queue) */
  const dispatchOrders = useMemo(() => {
    const byId = new Map<string, SalesOrder>();
    [...dispatchQueue.orders, ...orders].forEach((o) => {
      if (o.type === 'invoice' && o.dispatch && o.status !== 'cancelled') byId.set(o.id, o);
    });
    return [...byId.values()].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created_at || '').localeCompare(a.created_at || ''));
  }, [dispatchQueue.orders, orders]);

  // the dispatch department may not see these customers through the normal lists
  const detailCustomers = useMemo(() => {
    if (!dispatchQueue.customers.length) return customers;
    const have = new Set(customers.map((c) => c.id));
    return [...customers, ...dispatchQueue.customers.filter((c) => !have.has(c.id))];
  }, [customers, dispatchQueue.customers]);

  /** keep every list in step after the dispatch details of an invoice changed */
  const applyDispatchUpdate = (updated: SalesOrder) => {
    setOrders((prev) => prev.map((o) => (o.id === updated.id ? { ...o, ...updated, items: o.items } : o)));
    setDispatchQueue((q) => ({ ...q, orders: q.orders.map((o) => (o.id === updated.id ? { ...o, ...updated, items: o.items } : o)) }));
    setDetailOrder((cur) => (cur && cur.id === updated.id ? { ...cur, ...updated, items: cur.items } : cur));
  };
  const handleDispatchSaved = (updated: SalesOrder) => {
    applyDispatchUpdate(updated);
    addToast('success', `${docLabel(updated)} dispatched. Tracking ${updated.dispatch?.tracking_no || ''}`.trim());
    loadDispatchQueue();
  };
  /** old invoices (made before dispatch tracking): send to dispatch, or mark as self dispatched */
  const handleSetDispatch = async (order: SalesOrder, choice: DispatchChoiceValue) => {
    try {
      const updated = await salesService.updateOrder(order.id, { dispatch: newDispatch(choice, currentUserName) });
      applyDispatchUpdate(updated);
      addToast('success', choice === 'self' ? `${docLabel(order)} marked as self dispatched.` : `${docLabel(order)} sent to Dispatch.`);
    } catch (e) {
      addToast('error', e instanceof Error ? e.message : 'Could not update the dispatch status.');
    }
  };

  const openRecordPaymentFor = (order: SalesOrder) => {
    const c = order.customer_id ? customers.find((x) => x.id === order.customer_id) : leads.find((x) => x.id === order.lead_id);
    setPaymentPrefill({
      salesId: docLabel(order),
      contactName: c?.name || '',
      companyName: c?.company || '',
      amount: Math.max(0, Number(order.total_amount || 0) - Number(order.payment_amount || 0)),
      staffName: order.staff_name || '',
    });
    setIsRecordPaymentOpen(true);
  };

  const refreshSalesAfterPayment = async () => {
    const [p, o] = await Promise.all([paymentsService.fetchPayments(), salesService.fetchOrders()]);
    setPayments(p);
    setOrders(o);
    setDetailOrder((cur) => (cur ? o.find((x) => x.id === cur.id) || cur : cur));
    setPaymentsVersion((v) => v + 1);
  };

  // Payments Handlers
  const handleRecordPayment = async (data: Partial<PaymentRecord>) => {
    const created = await paymentsService.recordPayment(data);
    await refreshSalesAfterPayment();
    addToast('success', `Payment of ₹${created.amount} recorded against ${created.sales_id}.`);
  };

  const handleDeletePayment = async (id: string) => {
    try {
      await paymentsService.deletePayment(id);
      await refreshSalesAfterPayment();
      addToast('info', 'Payment record deleted.');
    } catch {
      addToast('error', 'Could not delete payment.');
    }
  };

  // Inventory Handlers
  const handleAddProduct = async (data: Partial<InventoryItem>) => {
    const created = await inventoryService.addProduct(data);
    setInventory((prev) => [created, ...prev]);
    addToast('success', `Product "${created.name}" added to catalog.`);
  };


  // ==========================================
  // EXPENSES CRUD HANDLERS
  // ==========================================
  const handleSaveExpense = async (data: Partial<Expense>) => {
    const created = await expensesService.createExpense(data);
    setExpenses((prev) => [created, ...prev]);
    addToast('success', `Expense claim #${created.expense_number} submitted.`);
  };

  const handleDecideExpense = async (
    id: string,
    status: 'Approved' | 'Rejected',
    approvedAmount: number,
    comments?: string
  ) => {
    await expensesService.updateExpenseStatus(id, status, approvedAmount, comments);
    setExpenses((prev) =>
      prev.map((e) =>
        e.id === id
          ? {
              ...e,
              status,
              approved_amount: approvedAmount,
              decision_comments: comments,
            }
          : e
      )
    );
    addToast(
      status === 'Approved' ? 'success' : 'info',
      `Expense claim #${id} marked as ${status}.`
    );
  };

  const handleDeleteExpense = async (id: string) => {
    await expensesService.deleteExpense(id);
    setExpenses((prev) => prev.filter((e) => e.id !== id));
    addToast('info', 'Expense claim deleted.');
  };

  // ==========================================
  // USERS & SETTINGS HANDLERS
  // ==========================================
  // Seat limit, "only admin" and "not yourself" rules come back from the database as messages
  const userError = (e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    addToast('error', msg.replace(/^Could not (add|update) team member: /, ''));
  };

  const handleAddUser = async (data: Partial<TeamUser>) => {
    try {
      const created = await usersService.createUser(data);
      setUsers((prev) => [...prev, created]);
      addToast('success', `Team member ${created.first_name} added.`);
    } catch (e) {
      userError(e);
      throw e;
    } finally {
      refreshAccount();
    }
  };

  const handleUpdateUser = async (id: string, data: Partial<TeamUser>) => {
    try {
      const updated = await usersService.updateUser(id, data);
      setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
      addToast('success', `Team member ${updated.first_name} ${updated.last_name} updated successfully.`);
    } catch (e) {
      userError(e);
      throw e;
    } finally {
      refreshAccount();
    }
  };

  const handleDeleteUser = async (id: string) => {
    const target = users.find((u) => u.id === id);
    try {
      await usersService.deleteUser(id);
      setUsers((prev) => prev.filter((u) => u.id !== id));
      addToast('info', `Team member ${target ? target.first_name : ''} removed.`);
    } catch (e) {
      userError(e);
    } finally {
      refreshAccount();
    }
  };

  const handleToggleTracking = async (id: string) => {
    await usersService.toggleTracking(id);
    setUsers((prev) =>
      prev.map((u) => (u.id === id ? { ...u, location_tracking: !u.location_tracking } : u))
    );
    addToast('info', 'GPS Tracking status toggled.');
  };

  const handleToggleActive = async (id: string) => {
    try {
      await usersService.toggleActive(id);
      setUsers((prev) =>
        prev.map((u) => (u.id === id ? { ...u, is_active: !u.is_active } : u))
      );
      addToast('info', 'User active status updated.');
    } catch (e) {
      userError(e);
    } finally {
      refreshAccount();
    }
  };

  // If checking authentication
  if (authLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-[#3949ab] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-semibold text-gray-500">Initializing MyTeams Portal...</p>
        </div>
      </div>
    );
  }

  // If not logged in, render the login view
  // Opened from a "Reset password" email: set a new password before anything else
  if (recoveryMode) {
    return <ResetPasswordView />;
  }

  if (!isAuthenticated) {
    return <LoginView />;
  }

  // Platform owner without a company: only the Companies console
  if (user?.platform_only) {
    return <PlatformConsole standalone />;
  }

  // Company expired / suspended: its Admin can only renew
  if (user?.billing_only) {
    return <BillingOnlyView />;
  }

  return (
    <div className="min-h-screen bg-[#f4f6f9] flex">
      {/* Sidebar with all 7 MyTeams main sections */}
      <Sidebar
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
        isOpen={isSidebarOpenMobile}
        onCloseMobile={() => setIsSidebarOpenMobile(false)}
        counts={{
          leads: leads.length,
          customers: customers.length,
          sales: orders.length,
          expenses: expenses.length,
        }}
        moduleVisibility={effectiveModules}
        onOpenModuleVisibility={() => setIsModuleModalOpen(true)}
        canSeePurchase={canSeePurchase}
        showTasks={taskManager}
        showTracking={canSeeTracking}
        showTemplates={canSeeTemplates}
        taskBadge={taskBadge}
      />

      {/* Main Content Area */}
      <div className="flex-1 lg:ml-[168px] flex flex-col min-h-screen min-w-0 max-w-full">
        {/* top header bar removed (user request); phones keep a small button to open the menu */}
        <button
          onClick={() => setIsSidebarOpenMobile((prev) => !prev)}
          aria-label="Open menu"
          className="lg:hidden fixed top-3 left-3 z-30 p-2 rounded-lg bg-white border border-gray-200 shadow-sm text-gray-700 cursor-pointer"
        >
          <Menu className="w-5 h-5" />
        </button>

        <main className={currentTab === 'leads' || currentTab === 'customers' || currentTab === 'sales' || currentTab === 'purchase' ? 'flex-1 w-full p-0' : currentTab === 'settings' ? 'flex-1 w-full min-w-0 max-w-full p-4 sm:p-6' : 'flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto min-w-0'}>
          {isLoadingData ? (
            <div className="flex items-center justify-center py-24">
              <div className="text-center space-y-3">
                <div className="w-8 h-8 border-3 border-[#3949ab] border-t-transparent rounded-full animate-spin mx-auto" />
              </div>
            </div>
          ) : (
            <>
              {currentTab === 'dashboard' && (
                <DashboardView
                  leads={displayedLeads}
                  customers={displayedCustomers}
                  orders={displayedOrders}
                  moduleVisibility={effectiveModules}
                  onNavigateTab={(tab) => setCurrentTab(tab)}
                  onOpenAddLead={() => {
                    setEditingLead(null);
                    setIsAddLeadOpen(true);
                  }}
                  onOpenAddCustomer={() => {
                    setEditingCustomer(null);
                    setIsAddCustomerOpen(true);
                  }}
                  onOpenAddOrder={() => {
                    setEditingOrder(null);
                    setDefaultOrderType('invoice');
                    setIsAddOrderOpen(true);
                  }}
                  onOpenAddProforma={() => {
                    setEditingOrder(null);
                    setDefaultOrderType('proforma_invoice');
                    setIsAddOrderOpen(true);
                  }}
                  onSelectLead={(lead) => setDetailLead(lead)}
                  onSelectOrder={(order) => setDetailOrder(order)}
                  onSelectCustomer={taskManager ? (c) => setDetailCustomer(c) : undefined}
                  onOpenLeads={taskManager ? openLeadsWith : undefined}
                  dispatch={roleCanDispatch || isAdmin || dispatchOrders.length > 0 ? { orders: dispatchOrders, customers: detailCustomers, canAct: canMarkDispatch, onOpen: (o) => setDetailOrder(o), warehouses: multiWarehouse ? warehouses : undefined, notify: featureFlags.dispatch_notify === true ? { onNotified: handleCustomerNotified } : undefined } : undefined}
                  stock={
                    // Admin and Manager see the stock; so does the Dispatch department (a role with the Dispatch right ticked)
                    isAdmin || user?.role === 'manager' || roleCanDispatch
                      ? { items: inventory, warehouses: multiWarehouse && warehouses.length ? { list: warehouses, stock: warehouseStock } : undefined, onOpen: purchaseSections(purchasePerm).inventory.view ? () => { try { sessionStorage.setItem('mt-purchase-tab', 'inventory'); } catch { /* ignore */ } setCurrentTab('purchase'); } : undefined }
                      : undefined
                  }
                  roleDashboard={featureFlags.dashboard_roles === true ? roleDashboard : undefined}
                  taskLayout={
                    taskManager
                      ? {
                          keepClassic: keepClassicSections,
                          stageCard: (
                            <LeadsByStageCard leads={displayedLeads} stages={crmConfig.stages} onStageClick={(stage) => openLeadsWith({ stage })} />
                          ),
                          tasks: (
                            <TaskBoard
                              variant={keepClassicSections ? 'mini' : undefined}
                              upcomingDays={autoFollowups ? 3 : undefined}
                              onEditTask={autoFollowups && isAdmin ? handleTaskEdit : undefined}
                              whatsApp={autoFollowups}
                              stageName={stageLabel}
                              canDeleteTask={autoFollowups ? canDeleteTask : undefined}
                              tasks={visibleTasks}
                              leads={leads}
                              customers={customers}
                              currentUserName={currentUserName}
                              canAssign={canAssignTasks}
                              staffList={taskStaff}
                              staffFilter={taskStaffFilter}
                              onStaffFilterChange={setTaskStaffFilter}
                              loading={tasksLoading}
                              error={tasksError}
                              onAdd={() => setTaskForm({ open: true, relation: null })}
                              onOpenLead={(l) => setDetailLead(l)}
                              onOpenCustomer={(c) => setDetailCustomer(c)}
                              onComplete={handleTaskComplete}
                              onReschedule={handleTaskReschedule}
                              onAddNote={handleTaskAddNote}
                              onReopen={handleTaskReopen}
                              onDelete={handleTaskDelete}
                            />
                          ),
                          activity: (
                            <LeadActivityCard
                              leads={displayedLeads}
                              tasks={visibleTasks}
                              canAssign={canAssignTasks}
                              currentUserName={currentUserName}
                              staffList={taskStaff}
                              onOpenLeads={(p) => openLeadsWith(p)}
                            />
                          ),
                          charts: (
                            <DashboardCharts
                              leads={displayedLeads}
                              tasks={visibleTasks}
                              stages={crmConfig.stages}
                              showStaffTasks={canAssignTasks}
                              onStageClick={(stage) => openLeadsWith({ stage })}
                              onCountryClick={(country) => openLeadsWith({ country })}
                              onStaffClick={(staff) => {
                                setTaskStaffFilter(staff);
                                document.getElementById('task-board')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }}
                            />
                          ),
                        }
                      : undefined
                  }
                  allowCustomize={featureFlags.dashboard_customize === true}
                  customizeStorageKey={user?.id ? `myteams_dash_hidden_${user.company_id ?? ''}_${user.id}` : undefined}
                  cardsConfig={dashboardCards}
                  onToggleCard={handleToggleCard}
                  onResetCards={handleResetDefaults}
                  onSetAllCards={handleSetAllCards}
                  isSaving={isSavingVisibility}
                  performance={{
                    orders,
                    customers,
                    leads,
                    staffList,
                    currentUserName,
                    canPickStaff: isAdmin || user?.role === 'manager',
                    payments,
                  }}
                />
              )}

              {currentTab === 'tasks' && taskManager && (
                <TaskBoard
                  variant="page"
                  upcomingDays={autoFollowups ? 3 : undefined}
                  onEditTask={autoFollowups && isAdmin ? handleTaskEdit : undefined}
                  whatsApp={autoFollowups}
                  stageName={stageLabel}
                  canDeleteTask={autoFollowups ? canDeleteTask : undefined}
                  tasks={visibleTasks}
                  leads={leads}
                  customers={customers}
                  currentUserName={currentUserName}
                  canAssign={canAssignTasks}
                  staffList={taskStaff}
                  loading={tasksLoading}
                  error={tasksError}
                  onAdd={() => setTaskForm({ open: true, relation: null })}
                  onOpenLead={(l) => setDetailLead(l)}
                  onOpenCustomer={(c) => setDetailCustomer(c)}
                  onComplete={handleTaskComplete}
                  onReschedule={handleTaskReschedule}
                  onAddNote={handleTaskAddNote}
                  onReopen={handleTaskReopen}
                  onDelete={handleTaskDelete}
                />
              )}
              {currentTab === 'leads' && (
                <LeadsList
                  canDownloadAll={canDownloadAll}
                  preset={leadsPreset}
                  countryFilterEnabled={featureFlags.phone_country_code === true}
                  leads={displayedLeads}
                  config={crmConfig}
                  onBulkDelete={handleBulkDeleteLeads}
                  onBulkAssign={handleBulkAssignLeads}
                  onImport={handleImportLeads}
                  checkNumbers={checkNumbers}
                  onRefresh={loadAllData}
                  isRefreshing={isRefreshing}
                  onOpenAdd={() => {
                    setEditingLead(null);
                    setIsAddLeadOpen(true);
                  }}
                  onOpenEdit={(lead) => {
                    setEditingLead(lead);
                    setIsAddLeadOpen(true);
                  }}
                  onOpenDetail={(lead) => setDetailLead(lead)}
                  onDelete={handleDeleteLead}
                  onConvertToCustomer={handleConvertToCustomer}
                  staffList={staffList}
                />
              )}

              {currentTab === 'customers' && (
                <CustomersList
                  canDownloadAll={canDownloadAll}
                  customers={displayedCustomers}
                  orders={displayedOrders}
                  onOpenAdd={() => {
                    setEditingCustomer(null);
                    setIsAddCustomerOpen(true);
                  }}
                  onOpenEdit={(customer) => {
                    setEditingCustomer(customer);
                    setIsAddCustomerOpen(true);
                  }}
                  onOpenDetail={(customer) => setDetailCustomer(customer)}
                  onDelete={handleDeleteCustomer}
                  onToggleStatus={handleCustomerToggleStatus}
                  onImport={handleImportCustomers}
                  checkNumbers={checkNumbers}
                  onBulkDelete={handleBulkDeleteCustomers}
                  onBulkAssign={handleBulkAssignCustomers}
                  onRefresh={loadAllData}
                  isRefreshing={isRefreshing}
                  config={crmConfig}
                  staffList={staffList}
                />
              )}

              {currentTab === 'sales' && (
                <SalesList
                  canDownloadAll={canDownloadAll}
                  orders={displayedOrders}
                  payments={payments}
                  customers={customers}
                  leads={leads}
                  onOpenAdd={(type) => {
                    setEditingOrder(null);
                    setDefaultOrderType(type);
                    setIsAddOrderOpen(true);
                  }}
                  onOpenEdit={(order) => {
                    setEditingOrder(order);
                    setIsAddOrderOpen(true);
                  }}
                  onOpenDetail={(order) => setDetailOrder(order)}
                  onDeleteOrder={handleDeleteOrder}
                  onOpenRecordPayment={() => {
                    setPaymentPrefill(null);
                    setIsRecordPaymentOpen(true);
                  }}
                  onRecordPaymentFor={openRecordPaymentFor}
                  onRequestCancel={(order) => setOrderConfirm({ order, mode: 'cancel' })}
                  onRequestConvert={(order) => setOrderConfirm({ order, mode: 'convert' })}
                  onRefresh={loadAllData}
                  canDelete={isAdmin}
                  onDeletePayment={handleDeletePayment}
                  onEditPayment={setEditPaymentId}
                  onUpdateStatus={handleOrderStatusChange}
                  staffList={staffList}
                />
              )}

              {currentTab === 'purchase' && canSeePurchase && (
                <PurchaseView
                  inventory={inventory}
                  customers={customers}
                  leads={leads}
                  staffList={staffList}
                  currentUserName={currentUserName}
                  perm={purchaseSections(purchasePerm)}
                  onStockChanged={refreshInventory}
                  multiWarehouse={multiWarehouse}
                  warehouseAccess={warehouseAccess}
                  onAddProduct={() => setIsAddInventoryOpen(true)}
                  notify={addToast}
                />
              )}
              {currentTab === 'purchase' && !canSeePurchase && (
                <div className="p-10 text-center text-sm text-gray-500">Your role does not have access to the Purchase module.</div>
              )}

              {currentTab === 'expenses' && (
                <ExpensesList
                  expenses={displayedExpenses}
                  onOpenAdd={() => setIsAddExpenseOpen(true)}
                  onReview={(exp) => setReviewExpense(exp)}
                  onDelete={handleDeleteExpense}
                  canManagePayments={isAdmin}
                  staffList={staffList}
                  currentUserName={currentUserName}
                />
              )}

              {currentTab === 'reports' && (
                <ReportsView
                  leads={displayedLeads}
                  customers={displayedCustomers}
                  orders={displayedOrders}
                  expenses={displayedExpenses}
                  staffList={staffList}
                />
              )}

              {currentTab === 'templates' && canSeeTemplates && (
                <TemplatesPanel
                  access={{
                    add: isAdmin || templatePerm?.add === true,
                    edit: isAdmin || templatePerm?.edit === true,
                    delete: isAdmin || templatePerm?.delete === true,
                    ownOnly: !isAdmin,
                    me: currentUserName,
                  }}
                />
              )}
              {currentTab === 'tracking' && canSeeTracking && (
                <Suspense fallback={<div className="p-10 text-center text-sm text-gray-500">Loading map…</div>}>
                  <TrackingView isAdmin={isAdmin} />
                </Suspense>
              )}
              {currentTab === 'tracking' && !canSeeTracking && (
                <div className="p-10 text-center text-sm text-gray-500">Field Tracking is not available for your company or role.</div>
              )}
              {currentTab === 'templates' && !canSeeTemplates && (
                <div className="p-10 text-center text-sm text-gray-500">Your role does not have access to the Templates module.</div>
              )}

              {currentTab === 'platform' && user?.is_platform_admin && <PlatformConsole />}

              {currentTab === 'settings' && isAdmin && (
                <SettingsView
                  onCrmConfigChanged={() => crmConfigService.fetchConfig().then(setCrmConfig)}
                  crmConfig={crmConfig}
                  currentUserEmail={user?.email || ''}
                  dashboardRolesEnabled={featureFlags.dashboard_roles === true}
                  templatesModuleEnabled={featureFlags.templates_module === true}
                  warehousesEnabled={multiWarehouse}
                  dispatchNotifyEnabled={featureFlags.dispatch_notify === true}
                  trackingEnabled={geoTracking}
                  users={users}
                  onAddUser={handleAddUser}
                  onUpdateUser={handleUpdateUser}
                  onDeleteUser={handleDeleteUser}
                  onToggleTracking={handleToggleTracking}
                  onToggleActive={handleToggleActive}
                  moduleVisibility={moduleVisibility}
                  onToggleModule={handleToggleModule}
                  dashboardCards={dashboardCards}
                  onToggleCard={handleToggleCard}
                  onResetDefaults={handleResetDefaults}
                  isSaving={isSavingVisibility}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Leads Modals */}
      <LeadFormModal
        isOpen={isAddLeadOpen}
        onClose={() => {
          setIsAddLeadOpen(false);
          setEditingLead(null);
        }}
        onSubmit={handleSaveLead}
        initialData={editingLead}
        staffList={staffList}
        config={crmConfig}
        phoneOptional={optionalPhone}
        phoneCountryCode={featureFlags.phone_country_code === true}
        attachmentEnabled={featureFlags.lead_attachment === true}
        companyId={user?.company_id}
        checkPhone={checkPhone}
        extraContacts={featureFlags.extra_contacts === true}
      />

      <LeadDetailModal
        lead={detailLead}
        isOpen={!!detailLead}
        onClose={() => setDetailLead(null)}
        onEdit={(lead) => {
          setEditingLead(lead);
          setIsAddLeadOpen(true);
        }}
        onDelete={handleDeleteLead}
        onStageChange={handleLeadStageChange}
        onUpdateLead={handleUpdateLeadFields}
        onOpenOrder={(order) => setDetailOrder(order)}
        config={crmConfig}
        orders={orders}
        currentUserName={currentUserName}
        onAddTask={taskManager ? (l) => setTaskForm({ open: true, relation: { type: 'lead', id: l.id } }) : undefined}
        followupsKey={
          autoFollowups && detailLead
            ? crmTasks.filter((t) => t.lead_id === detailLead.id).map((t) => `${t.id}:${t.status}:${t.due_at}:${(t.notes || []).length}`).join('|')
            : undefined
        }
      />

      {/* Customers Modals */}
      <CustomerFormModal
        isOpen={isAddCustomerOpen}
        onClose={() => {
          setIsAddCustomerOpen(false);
          setEditingCustomer(null);
        }}
        onSubmit={handleSaveCustomer}
        initialData={editingCustomer}
        staffList={staffList}
        config={crmConfig}
        existingNumbers={customers.map((c) => c.customer_number)}
        phoneOptional={optionalPhone}
        phoneCountryCode={featureFlags.phone_country_code === true}
        checkPhone={checkPhone}
        extraContacts={featureFlags.extra_contacts === true}
      />

      <CustomerDetailModal
        customer={detailCustomer}
        isOpen={!!detailCustomer}
        onClose={() => setDetailCustomer(null)}
        onEdit={(cust) => {
          setEditingCustomer(cust);
          setIsAddCustomerOpen(true);
        }}
        onDelete={handleDeleteCustomer}
        onToggleStatus={handleCustomerToggleStatus}
        config={crmConfig}
        orders={orders}
        onOpenOrder={(order) => setDetailOrder(order)}
        onAddOrder={(type, cust) => {
          setEditingOrder(null);
          setDefaultOrderType(type);
          setOrderCustomerId(cust.id);
          setIsAddOrderOpen(true);
        }}
        currentUserName={currentUserName}
        onAddTask={taskManager ? (c) => setTaskForm({ open: true, relation: { type: 'customer', id: c.id } }) : undefined}
      />

      {/* Task form (flag task_manager); after the detail modals so it opens on top of them */}
      {taskManager && (
        <TaskFormModal
          isOpen={taskForm.open}
          onClose={() => setTaskForm({ open: false, relation: null })}
          onSubmit={handleCreateTask}
          leads={leads}
          customers={customers}
          staffList={taskStaff}
          currentUserName={currentUserName}
          canAssign={canAssignTasks}
          initialRelation={taskForm.relation}
        />
      )}

      {/* End of an automatic follow-up cycle: repeat it or disqualify the lead (flag auto_followups) */}
      {autoFollowups && cycleDecision && (
        <CycleDecisionModal
          lead={cycleDecision.lead}
          stageName={stageLabel(cycleDecision.task.auto_stage || cycleDecision.lead.stage)}
          cycle={cycleDecision.task.auto_cycle || 1}
          steps={cycleDecision.task.auto_total || 0}
          onRepeat={() => decideCycle('repeat')}
          onDisqualify={() => decideCycle('disqualify')}
          onLater={() => decideCycle('skip')}
        />
      )}

      {/* Sales Orders Modals */}
      <OrderFormModal
        isOpen={isAddOrderOpen}
        onClose={() => {
          setIsAddOrderOpen(false);
          setEditingOrder(null);
          setOrderCustomerId('');
        }}
        onSubmit={handleSaveOrder}
        initialData={editingOrder}
        defaultType={defaultOrderType}
        defaultCustomerId={orderCustomerId}
        customers={customers}
        leads={leads}
        staffList={staffList}
        orders={orders}
        customFields={crmConfig.customFields}
        currentUserName={currentUserName}
        warehouses={multiWarehouse ? warehouses : undefined}
      />

      <OrderDetailModal
        invoiceNoField={featureFlags.dispatch_notify === true}
        warehouses={multiWarehouse ? warehouses : undefined}
        order={detailOrder}
        isOpen={!!detailOrder}
        onClose={() => setDetailOrder(null)}
        customers={detailCustomers}
        leads={leads}
        canDispatch={canMarkDispatch}
        restricted={roleCanDispatch && !isAdmin && !!detailOrder && !orders.some((o) => o.id === detailOrder.id)}
        onDispatchSaved={handleDispatchSaved}
        onSetDispatch={handleSetDispatch}
        onEdit={(order) => {
          setEditingOrder(order);
          setIsAddOrderOpen(true);
        }}
        onDelete={handleDeleteOrder}
        canDelete={isAdmin}
        onRequestCancel={(order) => setOrderConfirm({ order, mode: 'cancel' })}
        onConvert={(order) => setOrderConfirm({ order, mode: 'convert' })}
        onRecordPayment={openRecordPaymentFor}
        onDeletePayment={handleDeletePayment}
        onEditPayment={setEditPaymentId}
        paymentsVersion={paymentsVersion}
        onUpdateStatus={handleOrderStatusChange}
      />

      <CancelOrderModal
        warehouses={multiWarehouse ? warehouses : undefined}
        order={orderConfirm?.order || null}
        isOpen={!!orderConfirm}
        mode={orderConfirm?.mode}
        contactName={(() => {
          const o = orderConfirm?.order;
          if (!o) return '';
          return (o.customer_id && customers.find((c) => c.id === o.customer_id)?.name) || (o.lead_id && leads.find((l) => l.id === o.lead_id)?.name) || '';
        })()}
        onClose={() => setOrderConfirm(null)}
        onConfirm={handleOrderConfirm}
        isCancelling={isOrderConfirmBusy}
      />

      {/* Record Payment & Inventory Modals */}
      <EditPaymentModal
        paymentId={editPaymentId}
        onClose={() => setEditPaymentId(null)}
        onSaved={async () => {
          await refreshSalesAfterPayment();
          addToast('success', 'Payment updated.');
        }}
      />

      <PaymentModal
        isOpen={isRecordPaymentOpen}
        onClose={() => {
          setIsRecordPaymentOpen(false);
          setPaymentPrefill(null);
        }}
        onSubmit={handleRecordPayment}
        staffList={staffList}
        initial={paymentPrefill}
      />

      <InventoryModal
        isOpen={isAddInventoryOpen}
        onClose={() => setIsAddInventoryOpen(false)}
        onSubmit={handleAddProduct}
      />

      {/* Expenses Modals */}
      <ExpenseFormModal
        isOpen={isAddExpenseOpen}
        onClose={() => setIsAddExpenseOpen(false)}
        onSubmit={handleSaveExpense}
        staffList={staffList}
      />

      <ExpenseApproveModal
        expense={reviewExpense}
        isOpen={!!reviewExpense}
        onClose={() => setReviewExpense(null)}
        onDecide={handleDecideExpense}
      />

      {/* Module & Dashboard Cards Visibility Customizer Modal */}
      <ModuleVisibilityModal
        isOpen={isModuleModalOpen}
        onClose={() => setIsModuleModalOpen(false)}
        modules={moduleVisibility}
        onToggleModule={handleToggleModule}
        onSetAllModules={handleSetAllModules}
        cards={dashboardCards}
        onToggleCard={handleToggleCard}
        onSetAllCards={handleSetAllCards}
        onResetDefaults={handleResetDefaults}
        isSaving={isSavingVisibility}
      />

      {/* Quick-question chat (general, every company): fixed queries, no AI */}
      {!isLoadingData && (
        <QuickAskBot
          currentUserName={currentUserName}
          canSeeTeam={isAdmin || user?.role === 'manager'}
          show={{
            leads_week: moduleVisibility.leads !== false && roleAllows('leads'),
            leads_by_stage: moduleVisibility.leads !== false && roleAllows('leads'),
            // follow-ups: the Tasks module itself (each user only gets the tasks they can see)
            tasks_today: taskManager,
            overdue: taskManager,
            // same rule as the target card on the dashboard
            sales_target: moduleVisibility.sales !== false,
            top_customers: moduleVisibility.sales !== false && roleAllows('invoices'),
            pending_payments: moduleVisibility.sales !== false && roleAllows('invoices'),
            dispatch_pending: moduleVisibility.sales !== false && (isAdmin || user?.role === 'manager'),
            low_stock: moduleVisibility.sales !== false && roleAllows('inventory'),
            expenses_month: moduleVisibility.expenses !== false && roleAllows('expenses'),
          }}
          nav={{
            leadsCreated: (from, to, staff) => {
              const who = staff && staff !== 'Unassigned' ? staff.trim().toLowerCase() : staff === 'Unassigned' ? '' : null;
              const ids = leads
                .filter((l) => {
                  const t = new Date(l.date || l.created_at).getTime();
                  return t >= from && t < to && (who === null || (l.staff_name || '').trim().toLowerCase() === who);
                })
                .map((l) => l.id);
              openLeadsWith({ ids, label: `Leads this week${staff ? ` · ${staff}` : ''}` });
            },
            leadsInStage: (stage) => openLeadsWith({ stage }),
            openLead: (id) => {
              const l = leads.find((x) => x.id === id);
              if (l) setDetailLead(l);
            },
            openTasks: taskManager ? () => setCurrentTab('tasks') : undefined,
            openSales: () => setCurrentTab('sales'),
            openOrder: (id) => {
              const o = orders.find((x) => x.id === id);
              if (o) setDetailOrder(o);
            },
            openCustomer: (id) => {
              const c = customers.find((x) => x.id === id);
              if (c) setDetailCustomer(c);
            },
            openInventory: purchaseSections(purchasePerm).inventory.view
              ? () => {
                  try {
                    sessionStorage.setItem('mt-purchase-tab', 'inventory');
                  } catch {
                    /* ignore */
                  }
                  setCurrentTab('purchase');
                }
              : undefined,
            openExpenses: () => setCurrentTab('expenses'),
            stageLabel,
          }}
        />
      )}

      {/* Toast Alerts */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}

export default App;
