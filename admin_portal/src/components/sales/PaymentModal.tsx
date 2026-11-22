import React, { useEffect, useState } from 'react';
import { Modal } from '../common/Modal';
import type { PaymentRecord } from '../../types/crm';
import { settingsService } from '../../services/settingsService';

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payment: Partial<PaymentRecord>) => Promise<void>;
  staffList: string[];
  /** Prefill when opened from an invoice ("Record Payment") */
  initial?: { salesId: string; contactName?: string; companyName?: string; amount?: number; staffName?: string } | null;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  staffList,
  initial = null,
}) => {
  const [salesId, setSalesId] = useState('');
  const [contactName, setContactName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [mode, setMode] = useState<PaymentRecord['mode']>('Online');
  const [modes, setModes] = useState<string[]>(['Online', 'Cash']);
  const [amount, setAmount] = useState(0);
  const [staffName, setStaffName] = useState(staffList[0] || '');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Reset / prefill every time the dialog opens; payment modes come from Settings → Sales → Payment Modes
  useEffect(() => {
    if (!isOpen) return;
    setSalesId(initial?.salesId || '');
    setContactName(initial?.contactName || '');
    setCompanyName(initial?.companyName || '');
    setAmount(initial?.amount ? Math.round(initial.amount * 100) / 100 : 0);
    setStaffName(initial?.staffName || staffList[0] || '');
    setDate(new Date().toISOString().split('T')[0]);
    setError('');
    settingsService.fetchList('payment_mode').then((list) => {
      if (!list.length) return;
      setModes(list.map((m) => m.name));
      const def = list.find((m) => m.is_default) || list[0];
      setMode(def.name as PaymentRecord['mode']);
    });
  }, [isOpen, initial, staffList]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salesId.trim() || amount <= 0) {
      setError('Invoice ID (e.g. INV-96) and a valid Amount are required.');
      return;
    }

    setIsSubmitting(true);
    setError('');
    try {
      await onSubmit({
        sales_id: salesId.trim(),
        contact_name: contactName,
        company_name: companyName,
        mode,
        amount,
        staff_name: staffName,
        date,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Record Client Payment Collection" maxWidth="md">
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-gray-700 mb-1">
              Sales / Invoice ID
            </label>
            <input
              type="text"
              value={salesId}
              onChange={(e) => setSalesId(e.target.value)}
              placeholder="e.g. INV-045"
              className="w-full border border-gray-300 rounded-lg p-2 font-mono uppercase"
            />
          </div>
          <div>
            <label className="block font-semibold text-gray-700 mb-1">
              Collection Mode
            </label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as PaymentRecord['mode'])}
              className="w-full border border-gray-300 rounded-lg p-2"
            >
              {modes.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block font-semibold text-gray-700 mb-1">
            Client Contact Name
          </label>
          <input
            type="text"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            placeholder="e.g. Jignesh Mehta"
            className="w-full border border-gray-300 rounded-lg p-2"
          />
        </div>

        <div>
          <label className="block font-semibold text-gray-700 mb-1">
            Company Name
          </label>
          <input
            type="text"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            placeholder="e.g. Express Modify Pvt Ltd"
            className="w-full border border-gray-300 rounded-lg p-2"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-gray-700 mb-1">
              Amount Received (₹) <span className="text-rose-500">*</span>
            </label>
            <input
              type="number"
              required
              step="any"
              value={amount}
              onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
              placeholder="e.g. 2500"
              className="w-full border border-gray-300 rounded-lg p-2 font-bold text-sm"
            />
          </div>
          <div>
            <label className="block font-semibold text-gray-700 mb-1">
              Payment Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full border border-gray-300 rounded-lg p-2"
            />
          </div>
        </div>

        <div>
          <label className="block font-semibold text-gray-700 mb-1">
            Collecting Staff
          </label>
          <select
            value={staffName}
            onChange={(e) => setStaffName(e.target.value)}
            className="w-full border border-gray-300 rounded-lg p-2"
          >
            {staffList.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="pt-4 border-t border-gray-100 flex items-center justify-end space-x-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'Recording...' : 'Record Payment'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
