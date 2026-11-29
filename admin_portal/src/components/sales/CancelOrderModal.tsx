import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  FileText,
  User,
  Loader2,
  Calendar,
} from 'lucide-react';
import type { SalesOrder, Warehouse } from '../../types/crm';
import { DispatchChoice, type DispatchChoiceValue } from './DispatchChoice';

interface CancelOrderModalProps {
  order: SalesOrder | null;
  isOpen: boolean;
  onClose: () => void;
  /** `dispatch` is the sales person's choice when a Proforma Invoice is converted */
  onConfirm: (orderId: string, opts?: { dispatch?: DispatchChoiceValue; warehouseId?: string }) => Promise<void>;
  isCancelling?: boolean;
  /** 'cancel' (default) or 'convert' (Proforma Invoice → Invoice) */
  mode?: 'cancel' | 'convert';
  contactName?: string;
  /** flag `multi_warehouse`: converting asks which warehouse the invoice is dispatched from */
  warehouses?: Warehouse[];
}

export const CancelOrderModal: React.FC<CancelOrderModalProps> = ({
  order,
  isOpen,
  onClose,
  onConfirm,
  isCancelling = false,
  mode = 'cancel',
  contactName,
  warehouses,
}) => {
  const isConvert = mode === 'convert';
  const [dispatchChoice, setDispatchChoice] = useState<DispatchChoiceValue>('department');
  const [warehouseId, setWarehouseId] = useState('');
  useEffect(() => {
    if (isOpen) {
      setDispatchChoice('department');
      setWarehouseId(warehouses?.find((w) => w.is_default)?.id || warehouses?.[0]?.id || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, order?.id]);
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isCancelling) onClose();
    };
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, isCancelling]);

  if (!isOpen || !order) return null;

  const isPFI = order.type === 'proforma_invoice';
  const docTypeLabel = isPFI ? 'Proforma Invoice' : 'Invoice';
  const prefix = order.id_prefix || (isPFI ? 'PFI-' : 'INV-');
  const formattedId =
    order.order_number.startsWith('PFI-') || order.order_number.startsWith('INV-')
      ? order.order_number
      : `${prefix}${order.order_number}`;

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 text-center border border-gray-100 transform transition-all animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Animated Circular Warning Icon */}
        <div
          className={`w-16 h-16 rounded-full border-4 flex items-center justify-center mx-auto mb-4 shadow-sm ${
            isConvert ? 'bg-blue-50 border-blue-100 text-[#1a237e]' : 'bg-rose-50 border-rose-100 text-rose-500'
          }`}
        >
          <AlertTriangle className="w-8 h-8" />
        </div>

        {/* Big Alert Headline */}
        <h3 className="text-xl font-bold text-gray-900 tracking-tight">
          {isConvert ? 'Convert to Invoice?' : `Cancel ${docTypeLabel}?`}
        </h3>

        {/* Description */}
        <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
          {isConvert ? (
            <>
              A new Invoice will be created with the same customer, items and totals, and this proforma invoice will be marked{' '}
              <span className="font-semibold text-emerald-600">Converted</span>.
            </>
          ) : (
            <>
              Are you sure you want to cancel this {docTypeLabel.toLowerCase()}? Its status will be updated to{' '}
              <span className="font-semibold text-rose-600">Cancelled</span>.
            </>
          )}
        </p>

        {/* Document Summary Box */}
        <div className="mt-4 bg-gray-50 rounded-xl p-3.5 border border-gray-200 text-left text-xs space-y-2">
          <div className="flex items-center justify-between pb-2 border-b border-gray-200">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#1a237e]" />
              <span className="font-mono font-bold text-[#1a237e] text-sm">
                {formattedId}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase bg-amber-50 text-amber-700 border border-amber-200">
              {order.status}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-gray-600 pt-0.5">
            <div className="flex items-center gap-1.5 truncate">
              <User className="w-3.5 h-3.5 text-gray-400 shrink-0" />
              <span className="truncate font-medium text-gray-800">
                {contactName || order.reference_name || 'Customer'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-gray-400 shrink-0" />
              <span>{new Date(order.date).toLocaleDateString('en-GB')}</span>
            </div>
          </div>

          <div className="pt-2 border-t border-gray-200 flex items-center justify-between font-semibold">
            <span className="text-gray-500">Total Amount:</span>
            <span className="text-gray-900 font-bold text-sm">
              ₹{Number(order.total_amount || 0).toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {isConvert && warehouses && (
          <div className="mt-4 text-left">
            <label className="block text-xs font-semibold text-gray-700 mb-1">Dispatch from warehouse</label>
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="w-full text-xs border border-gray-300 rounded-md px-2.5 py-2 bg-white cursor-pointer">
              {warehouses.filter((w) => w.is_active).map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
        )}
        {isConvert && <DispatchChoice value={dispatchChoice} onChange={setDispatchChoice} className="mt-4 text-left" />}

        {/* Action Buttons */}
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isCancelling}
            className="flex-1 px-4 py-2.5 rounded-xl border border-gray-300 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {isConvert ? 'No' : 'No, Keep Open'}
          </button>
          <button
            type="button"
            disabled={isCancelling}
            onClick={async () => {
              await onConfirm(order.id, isConvert ? { dispatch: dispatchChoice, warehouseId: warehouses ? warehouseId : undefined } : undefined);
              onClose();
            }}
            className={`flex-1 px-4 py-2.5 rounded-xl text-white text-xs font-bold transition-all shadow-md disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer ${
              isConvert ? 'bg-[#1a237e] hover:bg-[#151c65]' : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
            }`}
          >
            {isCancelling ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isConvert ? 'Converting...' : 'Cancelling...'}</span>
              </>
            ) : (
              <span>{isConvert ? 'Yes, Convert' : 'Yes, Cancel'}</span>
            )}
          </button>
        </div>
      </div>
    </div>
    ,
    document.body
  );
};
