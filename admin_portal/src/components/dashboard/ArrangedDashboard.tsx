import React from 'react';
import { Plus } from 'lucide-react';
import type { Customer, InventoryItem, Lead, ModuleVisibilityConfig, SalesOrder, Warehouse } from '../../types/crm';
import { StaffPerformance } from './StaffPerformance';
import { DispatchMini } from './DispatchMini';
import { CurrentStockCard, type StockWarehouses } from './CurrentStockCard';
import { DashboardTotals } from './DashboardTotals';
import { TopClientsProducts } from './TopClientsProducts';
import { LowStockAlert } from './LowStockAlert';

interface ArrangedDashboardProps {
  leads: Lead[];
  customers: Customer[];
  orders: SalesOrder[];
  moduleVisibility: ModuleVisibilityConfig;
  onNavigateTab: (tab: string) => void;
  onOpenAddLead: () => void;
  onOpenAddProforma?: () => void;
  onOpenAddOrder: () => void;
  onSelectCustomer?: (customer: Customer) => void;
  onOpenLeads?: (preset: { ids: string[]; label: string }) => void;
  /** the Tasks & Follow-ups box */
  tasks: React.ReactNode;
  /** Leads by Stage, shown beside Top clients / Top products */
  stageCard?: React.ReactNode;
  stock?: { items: InventoryItem[]; onOpen?: () => void; warehouses?: StockWarehouses };
  dispatch?: { orders: SalesOrder[]; customers: Customer[]; canAct: boolean; onOpen: (order: SalesOrder) => void; warehouses?: Warehouse[]; notify?: { onNotified: (order: SalesOrder) => Promise<void> } };
  performance?: React.ComponentProps<typeof StaffPerformance>;
}

/**
 * The dashboard of a company that uses Tasks (flag `keep_classic_sections`), top to bottom:
 *   1. Add Lead · Add PI · Add Invoice (one line, left)
 *   2. Team Targets (monthly target)
 *   3. Tasks & Follow-ups | Current Stock | Dispatch (same height, each opens a big window on click)
 *   4. Top clients and Top products
 *   5. Total Leads · Total Customers · Total Invoiced, with Staff and Month filters
 */
export const ArrangedDashboard: React.FC<ArrangedDashboardProps> = ({
  leads,
  customers,
  orders,
  moduleVisibility,
  onNavigateTab,
  onOpenAddLead,
  onOpenAddProforma,
  onOpenAddOrder,
  onSelectCustomer,
  onOpenLeads,
  tasks,
  stageCard,
  stock,
  dispatch,
  performance,
}) => {
  const btn = 'inline-flex items-center gap-1.5 px-3.5 py-2 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer';
  const showMiddle = !!stock || !!dispatch;

  return (
    <div className="flex flex-col gap-6">
      {/* low stock warning (Admin / Manager, products with a Low Stock Level) */}
      {stock && <LowStockAlert items={stock.items} onOpen={stock.onOpen} />}

      {/* 1. buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {moduleVisibility.leads !== false && (
          <button onClick={onOpenAddLead} className={`${btn} bg-[#3949ab] hover:bg-[#303f9f]`}>
            <Plus className="w-4 h-4" /> Add Lead
          </button>
        )}
        {moduleVisibility.sales !== false && onOpenAddProforma && (
          <button onClick={onOpenAddProforma} className={`${btn} bg-amber-600 hover:bg-amber-700`}>
            <Plus className="w-4 h-4" /> Add PI
          </button>
        )}
        {moduleVisibility.sales !== false && (
          <button onClick={onOpenAddOrder} className={`${btn} bg-slate-800 hover:bg-slate-900`}>
            <Plus className="w-4 h-4" /> Add Invoice
          </button>
        )}
      </div>

      {/* 2. Monthly target (Team Targets), right under the buttons */}
      {performance && moduleVisibility.sales !== false && <StaffPerformance {...performance} hideTop />}

      {/* 3. Tasks (all the space that is left) | Current Stock | Dispatch: all three the same height (h-48), one line;
             a click on any of them opens a big window, closing it brings back the same small box */}
      <div
        className={`grid grid-cols-1 gap-4 items-start ${
          stock && dispatch ? 'xl:grid-cols-[minmax(0,1fr)_288px_288px]' : showMiddle ? 'xl:grid-cols-[minmax(0,1fr)_288px]' : ''
        }`}
      >
        <div className="min-w-0">{tasks}</div>
        {stock && <CurrentStockCard items={stock.items} onOpen={stock.onOpen} warehouses={stock.warehouses} />}
        {dispatch && <DispatchMini orders={dispatch.orders} customers={dispatch.customers} canAct={dispatch.canAct} onOpen={dispatch.onOpen} warehouses={dispatch.warehouses} leads={leads} notify={dispatch.notify} />}
      </div>

      {/* 4. Top clients / Top products */}
      {performance && moduleVisibility.sales !== false && (
        <>
          <TopClientsProducts
            orders={performance.orders}
            customers={performance.customers}
            leads={performance.leads}
            staffList={performance.staffList}
            canPickStaff={performance.canPickStaff}
            onPickClient={(name) => {
              const c = performance.customers.find((x) => (x.name || '').trim().toLowerCase() === name.trim().toLowerCase() || (x.company || '').trim().toLowerCase() === name.trim().toLowerCase());
              if (c && onSelectCustomer) onSelectCustomer(c);
              else onNavigateTab('customers');
            }}
            onPickProduct={() => onNavigateTab('sales')}
            extraCard={stageCard}
          />
        </>
      )}

      {/* 5. totals with Staff + Month filters (no Orders Pipeline) */}
      <DashboardTotals
        leads={leads}
        customers={customers}
        orders={orders}
        staffList={performance?.staffList || []}
        canPickStaff={!!performance?.canPickStaff}
        showLeads={moduleVisibility.leads !== false}
        showCustomers={moduleVisibility.customers !== false}
        showInvoiced={moduleVisibility.sales !== false}
        onNavigateTab={onNavigateTab}
        onOpenLeads={onOpenLeads}
      />
    </div>
  );
};
