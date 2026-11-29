import React, { useMemo } from 'react';
import { Target, Users, TrendingUp, CheckCircle, ArrowRight } from 'lucide-react';
import type { Customer, Lead, SalesOrder } from '../../types/crm';
import { timeOf } from '../../lib/period';
import { PeriodStaffBar, usePeriodStaffFilter } from './PeriodStaffFilter';

interface DashboardTotalsProps {
  leads: Lead[];
  customers: Customer[];
  orders: SalesOrder[];
  staffList: string[];
  /** Admin / Manager can pick a staff member; others only see their own (the database already limits the rows) */
  canPickStaff: boolean;
  showLeads: boolean;
  showCustomers: boolean;
  showInvoiced: boolean;
  onNavigateTab: (tab: string) => void;
  onOpenLeads?: (preset: { ids: string[]; label: string }) => void;
}

const money = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

/** Total Leads / Customers / Invoiced for the chosen staff and period (Orders Pipeline is not shown here). */
export const DashboardTotals: React.FC<DashboardTotalsProps> = ({ leads, customers, orders, staffList, canPickStaff, showLeads, showCustomers, showInvoiced, onNavigateTab, onOpenLeads }) => {
  const f = usePeriodStaffFilter('thismonth');

  const data = useMemo(() => {
    const ls = leads.filter((l) => f.matchesStaff(l.staff_name) && f.inRange(timeOf(l.date || l.created_at)));
    const cs = customers.filter((c) => f.matchesStaff(c.staff_name) && f.inRange(timeOf(c.created_at)));
    const inv = orders.filter((o) => o.type === 'invoice' && f.matchesStaff(o.staff_name) && f.inRange(timeOf(o.date || o.created_at)));
    return {
      ls,
      converted: ls.filter((l) => l.stage === 'converted').length,
      cs,
      active: cs.filter((c) => c.status === 'Active').length,
      inv,
      invoiced: inv.reduce((s, o) => s + (o.total_amount || 0), 0),
      proforma: orders.filter((o) => o.type === 'proforma_invoice' && f.matchesStaff(o.staff_name) && f.inRange(timeOf(o.date || o.created_at))).length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, customers, orders, f.staff, f.from, f.to]);

  const periodText = f.periodText;
  const whoText = f.whoText;
  const count = [showLeads, showCustomers, showInvoiced].filter(Boolean).length;
  if (count === 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-gray-900">Totals</h3>
          <p className="text-[11px] text-gray-500">{periodText} · {whoText}</p>
        </div>
        <PeriodStaffBar f={f} staffList={staffList} canPickStaff={canPickStaff} />
      </div>

      <div className={`grid grid-cols-1 gap-4 ${count >= 3 ? 'md:grid-cols-3' : count === 2 ? 'md:grid-cols-2' : ''}`}>
        {showLeads && (
          <div
            onClick={() => (onOpenLeads && data.ls.length ? onOpenLeads({ ids: data.ls.map((l) => l.id), label: `Total leads · ${periodText} · ${whoText}` }) : onNavigateTab('leads'))}
            className="bg-white p-5 rounded-xl border border-gray-200 shadow-2xs hover:border-[#3949ab]/40 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Leads</span>
              <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#3949ab] flex items-center justify-center group-hover:bg-[#3949ab] group-hover:text-white transition-colors"><Target className="w-5 h-5" /></div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-gray-900">{data.ls.length}</span>
              <span className="text-xs font-semibold text-emerald-600 flex items-center gap-0.5"><CheckCircle className="w-3.5 h-3.5" />{data.converted} Converted</span>
            </div>
            <div className="mt-4 pt-3 border-t border-gray-100 text-[11px] text-gray-500">Leads added in {periodText}</div>
          </div>
        )}
        {showCustomers && (
          <div onClick={() => onNavigateTab('customers')} className="bg-white p-5 rounded-xl border border-gray-200 shadow-2xs hover:border-emerald-500/40 transition-all cursor-pointer group">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Customers</span>
              <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors"><Users className="w-5 h-5" /></div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-gray-900">{data.cs.length}</span>
              <span className="text-xs font-medium text-gray-500">{data.active} Active</span>
            </div>
            <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
              <span>Customers added in {periodText}</span>
              <span className="text-emerald-600 font-semibold flex items-center">View List <ArrowRight className="w-3 h-3 ml-0.5" /></span>
            </div>
          </div>
        )}
        {showInvoiced && (
          <div onClick={() => onNavigateTab('sales')} className="bg-white p-5 rounded-xl border border-gray-200 shadow-2xs hover:border-purple-500/40 transition-all cursor-pointer group">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Invoiced</span>
              <div className="w-9 h-9 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center group-hover:bg-purple-600 group-hover:text-white transition-colors"><TrendingUp className="w-5 h-5" /></div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-gray-900">{money(data.invoiced)}</span>
              <span className="text-xs text-gray-500">{data.inv.length} Invoices</span>
            </div>
            <div className="mt-4 pt-3 border-t border-gray-100 text-[11px] text-gray-500">Proforma invoices: <b>{data.proforma}</b></div>
          </div>
        )}
      </div>
    </div>
  );
};
