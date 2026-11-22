import React from 'react';
import {
  Target,
  Users,
  FileText,
  TrendingUp,
  Plus,
  ArrowRight,
  CheckCircle,
  Package,
} from 'lucide-react';
import type { Lead, Customer, SalesOrder, DashboardCardsConfig, ModuleVisibilityConfig, InventoryItem } from '../../types/crm';
import { StaffPerformance } from './StaffPerformance';
import { DispatchMini } from './DispatchMini';

interface DashboardViewProps {
  leads: Lead[];
  customers: Customer[];
  orders: SalesOrder[];
  onNavigateTab: (tab: string) => void;
  onOpenAddLead: () => void;
  onOpenAddCustomer: () => void;
  onOpenAddOrder: () => void;
  /** opens the form for a new Proforma Invoice */
  onOpenAddProforma?: () => void;
  onSelectLead?: (lead: Lead) => void;
  onSelectOrder?: (order: SalesOrder) => void;
  cardsConfig?: DashboardCardsConfig;
  onToggleCard?: (key: keyof DashboardCardsConfig) => void;
  onResetCards?: () => void;
  onSetAllCards?: (visible: boolean) => void;
  moduleVisibility?: ModuleVisibilityConfig;
  isSaving?: boolean;
  /** Admin / Manager: current stock of every product (opens Purchase → Inventory when onOpen is given) */
  stock?: { items: InventoryItem[]; onOpen?: () => void };
  /** invoices in the dispatch flow: pending ones to act on, finished ones with courier + tracking */
  dispatch?: { orders: SalesOrder[]; customers: Customer[]; canAct: boolean; onOpen: (order: SalesOrder) => void };
  /** monthly target ladder + top 10 clients / products (staff dashboard) */
  performance?: {
    orders: SalesOrder[];
    customers: Customer[];
    leads: Lead[];
    staffList: string[];
    currentUserName: string;
    canPickStaff: boolean;
    payments?: import('../../types/crm').PaymentRecord[];
  };
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  leads,
  customers,
  orders,
  onNavigateTab,
  onOpenAddLead,
  onOpenAddCustomer,
  onOpenAddOrder,
  onOpenAddProforma,
  performance,
  stock,
  dispatch,
  moduleVisibility = {
    leads: true,
    customers: true,
    sales: true,
    expenses: true,
    reports: true,
    settings: true,
  },
}) => {
  // Statistics Calculations
  const totalLeads = leads.length;
  const convertedLeads = leads.filter((l) => l.stage === 'converted').length;
  const newLeads = leads.filter((l) => l.stage === 'newLead').length;
  const contactedLeads = leads.filter((l) => l.stage === 'contacted').length;
  const proposalLeads = leads.filter((l) => l.stage === 'proposalSent').length;

  const totalCustomers = customers.length;
  const activeCustomers = customers.filter((c) => c.status === 'Active').length;

  const invoices = orders.filter((o) => o.type === 'invoice');
  const proformaInvoices = orders.filter((o) => o.type === 'proforma_invoice');
  const regularOrders = orders.filter((o) => o.type === 'order');

  const totalInvoiceRevenue = invoices.reduce((sum, o) => sum + (o.total_amount || 0), 0);
  const totalOrdersValue = regularOrders.reduce((sum, o) => sum + (o.total_amount || 0), 0);

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(val);
  };

  const showLeadsMetric = moduleVisibility.leads !== false;
  const showCustomersMetric = moduleVisibility.customers !== false;
  const showInvoicesMetric = moduleVisibility.sales !== false;
  const showOrdersMetric = moduleVisibility.sales !== false;
  const visibleKpiCount =
    (showLeadsMetric ? 1 : 0) +
    (showCustomersMetric ? 1 : 0) +
    (showInvoicesMetric ? 1 : 0) +
    (showOrdersMetric ? 1 : 0);

  return (
    <div className="space-y-6">
      {/* Quick Action Bar (+ the small Dispatch box on its right) */}
      <div className="flex flex-col lg:flex-row gap-4 lg:items-stretch">
      <div className="flex-1 min-w-0 bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex flex-wrap content-between items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
            <span>Field Force & CRM Command Center</span>
          </h2>
          <p className="text-xs text-gray-500">
            Real-time pipeline overview, customer accounts, and revenue orders.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {moduleVisibility.leads !== false && (
            <button
              onClick={onOpenAddLead}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-[#3949ab] hover:bg-[#303f9f] text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Lead</span>
            </button>
          )}
          {moduleVisibility.customers !== false && (
            <button
              onClick={onOpenAddCustomer}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Customer</span>
            </button>
          )}
          {moduleVisibility.sales !== false && onOpenAddProforma && (
            <button
              onClick={onOpenAddProforma}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create Proforma Invoice</span>
            </button>
          )}
          {moduleVisibility.sales !== false && (
            <button
              onClick={onOpenAddOrder}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create Invoice</span>
            </button>
          )}
        </div>
      </div>
      {dispatch && <DispatchMini orders={dispatch.orders} customers={dispatch.customers} canAct={dispatch.canAct} onOpen={dispatch.onOpen} />}
      </div>

      {/* Monthly target + top 10 clients / products */}
      {performance && moduleVisibility.sales !== false && <StaffPerformance {...performance} />}

      {/* 4 Metric KPI Cards */}
      {visibleKpiCount > 0 && (
        <div
          className={`grid grid-cols-1 ${
            visibleKpiCount >= 2 ? 'sm:grid-cols-2' : ''
          } ${
            visibleKpiCount >= 4
              ? 'lg:grid-cols-4'
              : visibleKpiCount === 3
              ? 'lg:grid-cols-3'
              : ''
          } gap-4`}
        >
          {/* Metric 1: Leads */}
          {showLeadsMetric && (
            <div
              onClick={() => onNavigateTab('leads')}
              className="bg-white p-5 rounded-xl border border-gray-200 shadow-2xs hover:border-[#3949ab]/40 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                  Total Leads
                </span>
                <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#3949ab] flex items-center justify-center group-hover:bg-[#3949ab] group-hover:text-white transition-colors">
                  <Target className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-gray-900">{totalLeads}</span>
                <span className="text-xs font-semibold text-emerald-600 flex items-center gap-0.5">
                  <CheckCircle className="w-3.5 h-3.5" />
                  {convertedLeads} Converted
                </span>
              </div>
              <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
                <span>New: <b>{newLeads}</b></span>
                <span>Contacted: <b>{contactedLeads}</b></span>
                <span>Proposal: <b>{proposalLeads}</b></span>
              </div>
            </div>
          )}

          {/* Metric 2: Customers */}
          {showCustomersMetric && (
            <div
              onClick={() => onNavigateTab('customers')}
              className="bg-white p-5 rounded-xl border border-gray-200 shadow-2xs hover:border-emerald-500/40 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                  Customers
                </span>
                <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                  <Users className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-gray-900">{totalCustomers}</span>
                <span className="text-xs font-medium text-gray-500">
                  {activeCustomers} Active Accounts
                </span>
              </div>
              <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
                <span>Retailers & Distributors</span>
                <span className="text-emerald-600 font-semibold flex items-center">
                  View List <ArrowRight className="w-3 h-3 ml-0.5" />
                </span>
              </div>
            </div>
          )}

          {/* Metric 3: Invoices Revenue */}
          {showInvoicesMetric && (
            <div
              onClick={() => onNavigateTab('sales')}
              className="bg-white p-5 rounded-xl border border-gray-200 shadow-2xs hover:border-purple-500/40 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                  Total Invoiced
                </span>
                <div className="w-9 h-9 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center group-hover:bg-purple-600 group-hover:text-white transition-colors">
                  <TrendingUp className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-gray-900">
                  {formatCurrency(totalInvoiceRevenue)}
                </span>
                <span className="text-xs text-gray-500">
                  {invoices.length} Invoices
                </span>
              </div>
              <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
                <span>Proforma: <b>{proformaInvoices.length}</b></span>
                <span>Orders: <b>{regularOrders.length}</b></span>
              </div>
            </div>
          )}

          {/* Metric 4: Orders Value */}
          {showOrdersMetric && (
            <div
              onClick={() => onNavigateTab('sales')}
              className="bg-white p-5 rounded-xl border border-gray-200 shadow-2xs hover:border-amber-500/40 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                  Orders Pipeline
                </span>
                <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center group-hover:bg-amber-600 group-hover:text-white transition-colors">
                  <FileText className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-2xl font-bold text-gray-900">
                  {formatCurrency(totalOrdersValue)}
                </span>
                <span className="text-xs font-semibold text-amber-600">
                  Active Orders
                </span>
              </div>
              <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
                <span>Live Field Bookings</span>
                <span className="text-amber-600 font-semibold flex items-center">
                  Inspect <ArrowRight className="w-3 h-3 ml-0.5" />
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Current stock (Admin / Manager): net stock of every product kept by the database */}
      {stock && (() => {
        const tracked = stock.items.filter((p) => p.track_stock !== false);
        const state = (p: InventoryItem) => {
          const q = Number(p.quantity || 0);
          return q <= 0 ? 'out' : q <= Number(p.min_stock || 0) ? 'low' : 'in';
        };
        const out = tracked.filter((p) => state(p) === 'out').length;
        const low = tracked.filter((p) => state(p) === 'low').length;
        const pill = {
          in: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          low: 'bg-amber-50 text-amber-700 border-amber-200',
          out: 'bg-rose-50 text-rose-700 border-rose-200',
        } as const;
        const label = { in: 'In Stock', low: 'Low Stock', out: 'Out of Stock' } as const;
        return (
          <div className="bg-white rounded-xl border border-gray-200 shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#3949ab] flex items-center justify-center">
                  <Package className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900">Current Stock</h3>
                  <p className="text-[11px] text-gray-500">Opening + Purchased − Sold − Sample − Wastage</p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-semibold">
                {low > 0 && <span className={`px-2 py-0.5 rounded-full border ${pill.low}`}>{low} Low</span>}
                {out > 0 && <span className={`px-2 py-0.5 rounded-full border ${pill.out}`}>{out} Out</span>}
                {stock.onOpen && (
                  <button onClick={stock.onOpen} className="text-[#3949ab] hover:underline flex items-center gap-0.5 cursor-pointer">
                    Inventory <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-600">
                  <tr>
                    <th className="px-5 py-2 text-left font-semibold">Product</th>
                    <th className="px-3 py-2 text-right font-semibold">Stock</th>
                    <th className="px-5 py-2 text-left font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {tracked.map((p) => {
                    const s = state(p);
                    return (
                      <tr key={p.id}>
                        <td className="px-5 py-2.5 font-semibold text-gray-900">{p.name}</td>
                        <td className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${Number(p.quantity) < 0 ? 'text-rose-600' : 'text-[#1a237e]'}`}>
                          {Number(p.quantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} {p.unit || ''}
                        </td>
                        <td className="px-5 py-2.5">
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${pill[s]}`}>{label[s]}</span>
                        </td>
                      </tr>
                    );
                  })}
                  {tracked.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-5 py-6 text-center text-gray-400">
                        No products with stock yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}    </div>
  );
};
