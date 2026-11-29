import React, { useMemo } from 'react';
import { Users, Package } from 'lucide-react';
import type { Customer, Lead, SalesOrder } from '../../types/crm';
import { calcLine } from '../sales/salesUtils';
import { isStaff } from '../../services/targetService';
import { TopList } from './StaffPerformance';
import { PeriodStaffBar, usePeriodStaffFilter } from './PeriodStaffFilter';

interface TopClientsProductsProps {
  orders: SalesOrder[];
  customers: Customer[];
  leads: Lead[];
  staffList: string[];
  canPickStaff: boolean;
  onPickClient?: (name: string) => void;
  onPickProduct?: (name: string) => void;
  /** a third card in the same line (Leads by Stage) */
  extraCard?: React.ReactNode;
}

const invTime = (o: SalesOrder) => new Date(`${String(o.date || o.created_at).slice(0, 10)}T00:00:00`).getTime();

/** Top 10 clients and products of the chosen staff and period (its own Staff + period filter, like Totals). */
export const TopClientsProducts: React.FC<TopClientsProductsProps> = ({ orders, customers, leads, staffList, canPickStaff, onPickClient, onPickProduct, extraCard }) => {
  const f = usePeriodStaffFilter('thismonth');

  const { clients, products, total } = useMemo(() => {
    const custName = new Map(customers.map((c) => [c.id, c.company || c.name]));
    const leadName = new Map(leads.map((l) => [l.id, l.company || l.name]));
    const invoices = orders.filter(
      (o) => o.type === 'invoice' && o.status !== 'cancelled' && (f.staff === 'all' || isStaff(o.staff_name, f.staff)) && f.inRange(invTime(o))
    );
    const cm = new Map<string, { name: string; amount: number; count: number }>();
    const pm = new Map<string, { name: string; amount: number; qty: number; unit: string }>();
    invoices.forEach((o) => {
      const name = (o.customer_id && custName.get(o.customer_id)) || (o.lead_id && leadName.get(o.lead_id)) || o.reference_name || 'Unknown';
      const key = o.customer_id || o.lead_id || name;
      const c = cm.get(key) || { name, amount: 0, count: 0 };
      c.amount += Number(o.total_amount || 0);
      c.count += 1;
      cm.set(key, c);
      (o.items || []).forEach((it) => {
        const pname = (it.product || '').trim() || 'Item';
        const p = pm.get(pname.toLowerCase()) || { name: pname, amount: 0, qty: 0, unit: it.unit || '' };
        p.amount += calcLine(it).amount;
        p.qty += Number(it.quantity || 0);
        if (!p.unit && it.unit) p.unit = it.unit;
        pm.set(pname.toLowerCase(), p);
      });
    });
    return {
      total: invoices.length,
      clients: [...cm.values()].sort((a, b) => b.amount - a.amount).slice(0, 10)
        .map((c) => ({ name: c.name, sub: `${c.count} invoice${c.count === 1 ? '' : 's'}`, amount: c.amount })),
      products: [...pm.values()].sort((a, b) => b.amount - a.amount).slice(0, 10)
        .map((p) => ({ name: p.name, sub: `Qty ${Math.round(p.qty * 100) / 100}${p.unit ? ` ${p.unit}` : ''}`, amount: p.amount })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, customers, leads, f.staff, f.from, f.to]);

  const who = f.staff === 'all' ? 'all staff' : f.staff;
  const animKey = `${f.staff}-${f.from}-${f.to}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-gray-900">Top Clients &amp; Products</h3>
          <p className="text-[11px] text-gray-500">{f.periodText} · {who} · {total} invoice{total === 1 ? '' : 's'}</p>
        </div>
        <PeriodStaffBar f={f} staffList={staffList} canPickStaff={canPickStaff} />
      </div>
      <div className={`grid grid-cols-1 gap-4 ${extraCard ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        <TopList
          title="Top 10 Clients"
          icon={<Users className="w-4 h-4 text-[#3949ab]" />}
          rows={clients}
          empty={`No invoices for ${who} in ${f.periodText}.`}
          animKey={`c-${animKey}`}
          color="linear-gradient(90deg,#3949ab,#7c4dff)"
          onPick={onPickClient}
        />
        <TopList
          title="Top 10 Products"
          icon={<Package className="w-4 h-4 text-emerald-600" />}
          rows={products}
          empty={`No products sold by ${who} in ${f.periodText}.`}
          animKey={`p-${animKey}`}
          color="linear-gradient(90deg,#059669,#34d399)"
          onPick={onPickProduct}
        />
        {extraCard}
      </div>
    </div>
  );
};
