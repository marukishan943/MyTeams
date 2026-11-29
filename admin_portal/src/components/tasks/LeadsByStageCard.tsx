import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';
import type { Lead } from '../../types/crm';

/** Leads per stage (bars), shown beside Top clients / Top products; a click opens those leads. */
export const LeadsByStageCard: React.FC<{
  leads: Lead[];
  stages: { key: string; name: string; color: string; order_no: number }[];
  onStageClick?: (stageKey: string) => void;
}> = ({ leads, stages, onStageClick }) => {
  const rows = useMemo(
    () =>
      [...stages]
        .sort((a, b) => a.order_no - b.order_no)
        .map((s) => ({ key: s.key, label: s.name, color: s.color || '#3949ab', value: leads.filter((l) => l.stage === s.key).length })),
    [leads, stages]
  );
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#3949ab]" /> Leads by Stage
        </h3>
        <span className="text-[11px] text-gray-500">Total: <b className="text-gray-800">{leads.length.toLocaleString('en-IN')}</b></span>
      </div>
      <div className="space-y-2.5">
        {rows.map((r) => (
          <div
            key={r.key}
            onClick={onStageClick ? () => onStageClick(r.key) : undefined}
            title={onStageClick ? `Show ${r.label} leads` : undefined}
            className={`text-xs rounded ${onStageClick ? 'cursor-pointer hover:bg-gray-50' : ''}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-gray-800 truncate" title={r.label}>{r.label}</span>
              <span className="font-bold text-gray-900 tabular-nums">{r.value.toLocaleString('en-IN')}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-gray-100 overflow-hidden">
              <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, backgroundColor: r.color }} />
            </div>
          </div>
        ))}
        {rows.length === 0 && <p className="text-xs text-gray-400 text-center py-6">No stages yet</p>}
      </div>
    </div>
  );
};
