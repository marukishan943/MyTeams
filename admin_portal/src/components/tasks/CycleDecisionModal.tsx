import React, { useState } from 'react';
import { RefreshCw, UserX } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { Lead } from '../../types/crm';

interface CycleDecisionModalProps {
  lead: Lead | null;
  stageName: string;
  cycle: number;
  steps: number;
  onRepeat: () => Promise<void>;
  onDisqualify: () => Promise<void>;
  onLater: () => Promise<void>;
}

/** shown when the last automatic follow-up of a cycle is completed and the rule says "ask the sales executive" */
export const CycleDecisionModal: React.FC<CycleDecisionModalProps> = ({ lead, stageName, cycle, steps, onRepeat, onDisqualify, onLater }) => {
  const [busy, setBusy] = useState<'repeat' | 'disq' | 'later' | null>(null);
  const [error, setError] = useState('');
  if (!lead) return null;

  const run = async (kind: 'repeat' | 'disq' | 'later', fn: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal isOpen onClose={() => run('later', onLater)} title="Follow-up cycle finished" maxWidth="md">
      <div className="space-y-4 text-xs">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">{error}</div>}
        <p className="text-gray-700 leading-relaxed">
          All <b>{steps}</b> follow-ups of cycle <b>{cycle}</b> are done for <b>{lead.name}</b>
          {lead.company ? <> ({lead.company})</> : null}, stage <b>{stageName}</b>. What next?
        </p>
        <div className="space-y-2">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => run('repeat', onRepeat)}
            className="w-full flex items-start gap-3 text-left p-3 rounded-lg border border-gray-200 hover:border-[#3949ab] hover:bg-gray-50 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className="w-4 h-4 text-[#3949ab] mt-0.5 shrink-0" />
            <span>
              <span className="block font-semibold text-gray-900">{busy === 'repeat' ? 'Starting…' : 'Repeat the cycle'}</span>
              <span className="block text-gray-500">Start the same follow-ups again for this lead.</span>
            </span>
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => run('disq', onDisqualify)}
            className="w-full flex items-start gap-3 text-left p-3 rounded-lg border border-gray-200 hover:border-rose-400 hover:bg-rose-50/40 cursor-pointer disabled:opacity-60"
          >
            <UserX className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
            <span>
              <span className="block font-semibold text-gray-900">{busy === 'disq' ? 'Moving…' : 'Move to Disqualified'}</span>
              <span className="block text-gray-500">The lead moves to the Disqualified stage. No more follow-ups.</span>
            </span>
          </button>
        </div>
        <div className="flex justify-end">
          <button type="button" disabled={!!busy} onClick={() => run('later', onLater)} className="text-gray-500 hover:text-gray-800 font-semibold cursor-pointer">
            Skip: no more automatic follow-ups
          </button>
        </div>
      </div>
    </Modal>
  );
};
