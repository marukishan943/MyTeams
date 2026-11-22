import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from './context/AuthContext';
import { LoginView } from './components/auth/LoginView';
import { ResetPasswordView } from './components/auth/ResetPasswordView';
import { Sidebar } from './components/common/Sidebar';
import { Menu } from 'lucide-react';
import { ToastContainer, type ToastMessage } from './components/common/Toast';
import { DashboardView } from './components/dashboard/DashboardView';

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
import { canSeeAnyPurchase, findRolePermissions, purchasePermission, purchaseSections, roleService } from './services/roleService';
import type { RoleModulePermission } from './types/crm';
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
import { crmConfigService, DEFAULT_CONFIG } from './services/crmConfigService';
import { templateService } from './services/templateService';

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
      (moduleVisibility[currentTab as keyof ModuleVisibilityConfig] === false ||
        (currentTab === 'settings' && user?.role !== 'admin') ||
        (currentTab === 'platform' && !user?.is_platform_admin))
    ) {
      setCurrentTab('dashboard');
    }
  }, [currentTab, moduleVisibility, user?.role, user?.is_platform_admin]);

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

  // Purchase module access comes from Settings → Roles (re-read when switching modules,
  // so a change saved in Settings applies straight away)
  const [purchasePerm, setPurchasePerm] = useState<RoleModulePermission>({ enabled: false });
  // Dispatch department = a role with the Dispatch right ticked (Settings → Roles)
  const [roleCanDispatch, setRoleCanDispatch] = useState(false);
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
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user, currentTab]);
  const canSeePurchase = canSeeAnyPurchase(purchasePerm);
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

  const handleSaveLead = async (leadData: Partial<Lead>) => {
    if (editingLead) {
      const updated = await leadsService.updateLead(
        editingLead.id,
        { ...leadData, updated_by_name: currentUserName },
        editingLead
      );
      replaceLead(updated);
      addToast('success', `Lead #${updated.lead_number} updated successfully.`);
    } else {
      const created = await leadsService.createLead({ ...leadData, created_by_name: currentUserName });
      setLeads((prev) => [created, ...prev]);
      addToast('success', `Lead #${created.lead_number} added successfully.`);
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
      replaceLead(await leadsService.updateLead(leadId, { ...updates, updated_by_name: currentUserName }));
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
    } catch {
      addToast('error', 'Failed to change stage.');
    }
  };

  const handleConvertToCustomer = async (lead: Lead) => {
    try {
      // A converted UpTeams contact is already a customer — reuse it instead of duplicating
      let customer = lead.customer_id ? customers.find((c) => c.id === lead.customer_id) : undefined;
      if (!customer) {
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
  };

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
  const handleOrderConfirm = async (id: string, opts?: { dispatch?: DispatchChoiceValue }) => {
    if (!orderConfirm || orderConfirm.order.id !== id) return;
    setIsOrderConfirmBusy(true);
    try {
      if (orderConfirm.mode === 'convert') {
        const company = await settingsService.fetchCompany();
        const { invoice, proforma } = await salesService.convertToInvoice(
          orderConfirm.order,
          company?.invoice_prefix || 'INV-',
          newDispatch(opts?.dispatch || 'department', currentUserName)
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
                <p className="text-xs text-gray-500">Connecting to Supabase...</p>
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
                  dispatch={roleCanDispatch || isAdmin || dispatchOrders.length > 0 ? { orders: dispatchOrders, customers: detailCustomers, canAct: canMarkDispatch, onOpen: (o) => setDetailOrder(o) } : undefined}
                  stock={
                    isAdmin || user?.role === 'manager'
                      ? { items: inventory, onOpen: purchaseSections(purchasePerm).inventory.view ? () => { try { sessionStorage.setItem('mt-purchase-tab', 'inventory'); } catch { /* ignore */ } setCurrentTab('purchase'); } : undefined }
                      : undefined
                  }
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

              {currentTab === 'leads' && (
                <LeadsList
                  leads={displayedLeads}
                  config={crmConfig}
                  onBulkDelete={handleBulkDeleteLeads}
                  onBulkAssign={handleBulkAssignLeads}
                  onImport={handleImportLeads}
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

              {currentTab === 'platform' && user?.is_platform_admin && <PlatformConsole />}

              {currentTab === 'settings' && isAdmin && (
                <SettingsView
                  onCrmConfigChanged={() => crmConfigService.fetchConfig().then(setCrmConfig)}
                  crmConfig={crmConfig}
                  currentUserEmail={user?.email || ''}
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
      />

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
      />

      <OrderDetailModal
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

      {/* Toast Alerts */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}

export default App;
