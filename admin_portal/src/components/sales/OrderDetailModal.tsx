import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { X, Download, Edit2, Share2, Ban, Trash2, CreditCard, User, Mail, MoreHorizontal, Check, MessageCircle, Link2, Truck, PackageCheck } from 'lucide-react';
import type { Customer, Lead, SalesOrder, Warehouse } from '../../types/crm';
import { salesService } from '../../services/salesService';
import { supabase } from '../../lib/supabase';
import {
  docLabel,
  docName,
  fmtDate,
  fmtINR,
  orderStatusKey,
  resolveContact,
  useCompany,
} from './salesUtils';
import { copyBillLink, shareBillWithImage, sharePdfOnWhatsApp } from './shareBill';
import { PaymentRowMenu } from './EditPaymentModal';
import { BILL_CSS, billDue, buildBillHtml, downloadBillImage, downloadBillPdf, upiQrDataUrl } from './orderDocument';

import { confirmDialog } from '../common/confirmDialog';
import { DispatchPanel } from './DispatchPanel';
import type { DispatchChoiceValue } from './DispatchChoice';
/** product id / upteams id / name → image url (for the bill) */
function useProductImages(enabled: boolean) {
  const [map, setMap] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!enabled) return;
    supabase
      .from('inventory')
      .select('id,name,image_url,upteams_id')
      .then(({ data }) => {
        const m: Record<string, string> = {};
        (data || []).forEach((p: { id: string; name: string; image_url?: string; upteams_id?: string }) => {
          if (!p.image_url) return;
          m[p.id] = p.image_url;
          if (p.upteams_id) m[p.upteams_id] = p.image_url;
          if (p.name) m[p.name] = p.image_url;
        });
        setMap(m);
      });
  }, [enabled]);
  return map;
}

interface OrderDetailModalProps {
  order: SalesOrder | null;
  isOpen: boolean;
  onClose: () => void;
  customers?: Customer[];
  leads?: Lead[];
  onEdit: (order: SalesOrder) => void;
  onDelete?: (id: string) => void;
  canDelete?: boolean;
  onRequestCancel?: (order: SalesOrder) => void;
  onConvert?: (order: SalesOrder) => void;
  onRecordPayment?: (order: SalesOrder) => void;
  onDeletePayment?: (id: string) => Promise<void>;
  /** opens the Edit Payment dialog (payment row "..." menu) */
  onEditPayment?: (id: string) => void;
  /** bump to reload the Payments tab after a payment was recorded */
  paymentsVersion?: number;
  /** used for Re-Open of a cancelled Proforma Invoice (UpTeams) */
  onUpdateStatus?: (id: string, newStatus: SalesOrder['status']) => Promise<void>;
  /** Dispatch department / Admin: may enter the courier + tracking details */
  canDispatch?: boolean;
  /** flag `multi_warehouse`: shows which warehouse an invoice is dispatched from */
  warehouses?: Warehouse[];
  /** flag `dispatch_notify`: the dispatch form asks for the invoice number to tell the customer */
  invoiceNoField?: boolean;
  /** an invoice the user may only dispatch (not edit): hides Edit and the actions menu */
  restricted?: boolean;
  onDispatchSaved?: (updated: SalesOrder) => void;
  /** menu: send an invoice (made before dispatch tracking) to dispatch, or mark it self-dispatched */
  onSetDispatch?: (order: SalesOrder, choice: DispatchChoiceValue) => void;
}

type PaymentRow = Awaited<ReturnType<typeof salesService.fetchOrderPayments>>[number];

export const OrderDetailModal: React.FC<OrderDetailModalProps> = ({
  order,
  isOpen,
  onClose,
  customers = [],
  leads = [],
  onEdit,
  onDelete,
  canDelete = false,
  onRequestCancel,
  onConvert,
  onRecordPayment,
  onDeletePayment,
  onEditPayment,
  paymentsVersion = 0,
  onUpdateStatus,
  canDispatch = false,
  warehouses,
  invoiceNoField,
  restricted = false,
  onDispatchSaved,
  onSetDispatch,
}) => {
  const company = useCompany();
  const [tab, setTab] = useState<'doc' | 'payments'>('doc');
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const leadMap = useMemo(() => new Map(leads.map((l) => [l.id, l])), [leads]);

  const loadPayments = useCallback(() => {
    if (!order || order.type !== 'invoice') return setPayments([]);
    salesService.fetchOrderPayments(order.id).then(setPayments).catch(() => setPayments([]));
  }, [order]);

  useEffect(() => {
    if (isOpen) loadPayments();
  }, [isOpen, loadPayments, paymentsVersion]);

  useEffect(() => {
    if (isOpen) {
      setTab('doc');
      setMenuOpen(false);
      setShareOpen(false);
    }
  }, [isOpen, order?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', onKey);
    }
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  const productImages = useProductImages(isOpen);
  const [qr, setQr] = useState('');
  const [exporting, setExporting] = useState<'' | 'pdf' | 'image'>('');

  const paidFromRows = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const paid = order?.type === 'invoice' ? (payments.length ? paidFromRows : Number(order.payment_amount || 0)) : 0;
  const payable = order ? billDue(order, paid) : 0;

  // UPI QR (Settings → Sales → UPI) for the amount still payable — same as UpTeams
  useEffect(() => {
    let alive = true;
    if (!isOpen || !order || !company.upi_id || payable <= 0) {
      setQr('');
      return;
    }
    upiQrDataUrl(company.upi_id, payable).then((d) => alive && setQr(d));
    return () => {
      alive = false;
    };
  }, [isOpen, order, company.upi_id, payable]);

  if (!isOpen || !order) return null;

  const contact = resolveContact(order, customerMap, leadMap);
  const isInvoice = order.type === 'invoice';
  const status = orderStatusKey(order);
  const due = Math.max(0, Number(order.total_amount || 0) - paid);
  const billHtml = buildBillHtml(order, contact, company, { paid, qr, productImages });

  // PDF / Image are rendered off-screen at full A4 width, so nothing is cropped
  const exportBill = async (kind: 'pdf' | 'image') => {
    setExporting(kind);
    try {
      const input = { order, contact, company, paid, productImages };
      if (kind === 'pdf') await downloadBillPdf(input);
      else await downloadBillImage(input);
    } catch (err) {
      alert(`Could not create the ${kind === 'pdf' ? 'PDF' : 'image'}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting('');
    }
  };
  const cancelled = status === 'cancelled';
  const canEdit = !cancelled && status !== 'converted';

  const act = (fn?: (o: SalesOrder) => void) => () => {
    setMenuOpen(false);
    fn?.(order);
  };

  const menuBtn = 'w-full flex items-center gap-2.5 px-3.5 py-2 text-gray-700 hover:bg-gray-50 cursor-pointer text-xs';

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-[#f4f5fb] rounded-xl shadow-2xl w-full max-w-5xl my-4 border border-gray-200" onClick={(e) => e.stopPropagation()}>
        {/* ── Header ── */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-white border-b border-gray-200 rounded-t-xl">
          <div className="min-w-0 flex-1 basis-56">
            <div className="text-[11px] text-gray-500">Sales › {isInvoice ? 'Invoices' : 'Proforma Invoices'} › View {docName(order.type)}</div>
            <h3 className="text-base font-bold text-gray-900 truncate">
              #{order.order_number} - {contact.name || 'Customer'}
            </h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => exportBill('pdf')}
              disabled={!!exporting}
              title={`Download ${docName(order.type)} PDF`}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" /> {exporting === 'pdf' ? 'Creating…' : 'Download'}
            </button>
            <div className="relative">
              <button
                onClick={() => {
                  setMenuOpen(false);
                  setShareOpen((v) => !v);
                }}
                title={`Share ${docName(order.type)}`}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-[#1a237e] text-[#1a237e] hover:bg-blue-50 rounded text-xs font-semibold cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" /> Share
              </button>
              {shareOpen && (
                <div className="absolute right-0 top-9 z-50 w-52 bg-white rounded-md shadow-xl border border-gray-200 py-1.5">
                  <button
                    className={menuBtn}
                    onClick={() => {
                      setShareOpen(false);
                      sharePdfOnWhatsApp({ order, contact, company, paid, productImages });
                    }}
                  >
                    <MessageCircle className="w-4 h-4 text-emerald-600" /> Share PDF on WhatsApp
                  </button>
                  <button
                    className={menuBtn}
                    onClick={() => {
                      setShareOpen(false);
                      copyBillLink({ order, contact, company, paid, productImages });
                    }}
                  >
                    <Link2 className="w-4 h-4 text-[#1a237e]" /> Copy link
                  </button>
                </div>
              )}
            </div>
            {canEdit && !restricted && (
              <button
                onClick={act((o) => {
                  onClose();
                  onEdit(o);
                })}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-[#1a237e] text-[#1a237e] hover:bg-blue-50 rounded text-xs font-semibold cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" /> Edit
              </button>
            )}
            {!restricted && <div className="relative">
              <button
                onClick={() => {
                  setShareOpen(false);
                  setMenuOpen((v) => !v);
                }}
                className="p-1.5 border border-gray-300 rounded hover:bg-gray-50 text-[#1a237e] cursor-pointer"
                title="More actions"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-9 z-50 w-48 bg-white rounded-md shadow-xl border border-gray-200 py-1.5">
                  {/* WhatsApp sharing is in the Share button */}
                  <button
                    className={menuBtn}
                    onClick={() => {
                      setMenuOpen(false);
                      shareBillWithImage('email', { order, contact, company, paid, productImages });
                    }}
                  >
                    <Mail className="w-4 h-4 text-[#1a237e]" /> Email
                  </button>
                  {isInvoice && !cancelled && !order.dispatch && onSetDispatch && (
                    <>
                      <button className={menuBtn} onClick={() => { setMenuOpen(false); onSetDispatch(order, 'department'); }}>
                        <Truck className="w-4 h-4 text-[#1a237e]" /> Send to Dispatch
                      </button>
                      <button className={menuBtn} onClick={() => { setMenuOpen(false); onSetDispatch(order, 'self'); }}>
                        <PackageCheck className="w-4 h-4 text-emerald-600" /> Self Dispatch Done
                      </button>
                    </>
                  )}
                  {order.type === 'proforma_invoice' && status === 'open' && onConvert && (
                    <button className={menuBtn} onClick={act(onConvert)}>
                      <Share2 className="w-4 h-4 text-[#1a237e]" /> Convert to Invoice
                    </button>
                  )}
                  {isInvoice && !cancelled && onRecordPayment && (
                    <button className={menuBtn} onClick={act(onRecordPayment)}>
                      <CreditCard className="w-4 h-4 text-[#1a237e]" /> Record Payment
                    </button>
                  )}
                  {/* UpTeams: an invoice can be cancelled only while nothing is paid on it */}
                  {!cancelled && (!isInvoice || paid === 0) && onRequestCancel && (
                    <button className={`${menuBtn} text-rose-600`} onClick={act(onRequestCancel)}>
                      <Ban className="w-4 h-4 text-rose-500" /> Cancel
                    </button>
                  )}
                  {order.type === 'proforma_invoice' && cancelled && onUpdateStatus && (
                    <button
                      className={menuBtn}
                      onClick={async () => {
                        setMenuOpen(false);
                        if (await confirmDialog(`Re-open Proforma Invoice ${docLabel(order)}?`, { title: 'Re-Open', confirmText: 'Re-Open', danger: false }))
                          await onUpdateStatus(order.id, 'open');
                      }}
                    >
                      <Check className="w-4 h-4 text-[#1a237e]" /> Re-Open
                    </button>
                  )}
                  {/* UpTeams: a PI or Invoice can be deleted only after it is cancelled */}
                  {canDelete && onDelete && cancelled && (
                    <button
                      className={`${menuBtn} text-rose-600`}
                      onClick={async () => {
                        setMenuOpen(false);
                        if ((await confirmDialog(`Delete ${docName(order.type)} ${docLabel(order)} permanently? This cannot be undone.`))) {
                          onDelete(order.id);
                          onClose();
                        }
                      }}
                    >
                      <Trash2 className="w-4 h-4 text-rose-500" /> Delete
                    </button>
                  )}
                </div>
              )}
            </div>}
            <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-gray-600 rounded hover:bg-gray-100 cursor-pointer" title="Close">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* ── Tabs (Invoice / Payments) ── */}
        <div className="flex items-center justify-between px-5 bg-white border-b border-gray-200 text-xs">
          <div className="flex gap-5">
            <button
              onClick={() => setTab('doc')}
              className={`py-2.5 border-b-2 font-semibold cursor-pointer ${tab === 'doc' ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500'}`}
            >
              {docName(order.type)}
            </button>
            {isInvoice && (
              <button
                onClick={() => setTab('payments')}
                className={`py-2.5 border-b-2 font-semibold cursor-pointer ${tab === 'payments' ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500'}`}
              >
                Payments {payments.length > 0 && <span className="ml-1 text-gray-400">({payments.length})</span>}
              </button>
            )}
          </div>
          <div className="flex items-center gap-1 text-gray-600">
            <User className="w-3.5 h-3.5" /> Staff: <b className="text-gray-800">{order.staff_name || '—'}</b>
          </div>
        </div>

        <div className="p-5">
          {tab === 'doc' ? (
            /* ── Document view: the same bill as the PDF / image (UpTeams layout) ── */
            <div className="space-y-3">
              {warehouses && isInvoice && (
                <div className="text-xs text-gray-600 flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-[#1a237e]" /> Dispatch from warehouse:{' '}
                  <b className="text-gray-900">{warehouses.find((w) => w.id === order.warehouse_id)?.name || warehouses.find((w) => w.is_default)?.name || '—'}</b>
                </div>
              )}
              <DispatchPanel order={order} canAct={canDispatch} onSaved={(u) => onDispatchSaved?.(u)} invoiceNoField={invoiceNoField} />
              <div className="bg-white rounded-lg border border-gray-200 shadow-xs overflow-x-auto">
                <style>{BILL_CSS}</style>
                {/* full A4 width, centred; scrolls sideways on small screens instead of squeezing */}
                <div className="w-fit mx-auto" dangerouslySetInnerHTML={{ __html: billHtml }} />
              </div>
            </div>
          ) : (
            /* ── Payments tab ── */
            <div className="bg-white rounded-lg border border-gray-200 shadow-xs text-xs">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-200">
                <span className="font-semibold text-gray-700">Payments</span>
                {!cancelled && due > 0.009 && onRecordPayment && (
                  <button
                    onClick={() => onRecordPayment(order)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5" /> Record Payment
                  </button>
                )}
              </div>
              <table className="w-full">
                <thead className="bg-gray-50 text-gray-600">
                  <tr>
                    <th className="px-4 py-2 text-left">Date</th>
                    <th className="px-4 py-2 text-left">Mode</th>
                    <th className="px-4 py-2 text-left">Staff</th>
                    <th className="px-4 py-2 text-right">Amount (₹)</th>
                    <th className="px-4 py-2 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5">{fmtDate(p.date)}</td>
                      <td className="px-4 py-2.5">
                        <span className="px-1.5 py-0.5 border border-gray-400 rounded text-[10px]">{p.mode}</span>
                      </td>
                      <td className="px-4 py-2.5">{p.staff_name || order.staff_name || ''}</td>
                      <td className="px-4 py-2.5 text-right">{fmtINR(p.amount)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {/* "..." → Edit (mode / amount / date / payment status) · Delete — like UpTeams */}
                        {onEditPayment ? (
                          <PaymentRowMenu
                            onEdit={() => onEditPayment(p.id)}
                            onDelete={
                              canDelete && onDeletePayment
                                ? async () => {
                                    if (!(await confirmDialog(`Delete this payment of ₹${fmtINR(p.amount)}?`))) return;
                                    await onDeletePayment(p.id);
                                    loadPayments();
                                  }
                                : undefined
                            }
                          />
                        ) : (
                          canDelete &&
                          onDeletePayment && (
                            <button
                              title="Delete payment"
                              onClick={async () => {
                                if (!(await confirmDialog(`Delete this payment of ₹${fmtINR(p.amount)}?`))) return;
                                await onDeletePayment(p.id);
                                loadPayments();
                              }}
                              className="p-1 text-gray-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                  {payments.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center py-8 text-gray-400">
                        No payments recorded
                      </td>
                    </tr>
                  )}
                  <tr className="font-bold bg-gray-50">
                    <td className="px-4 py-2.5" colSpan={3}>
                      Total
                    </td>
                    <td className="px-4 py-2.5 text-right">{fmtINR(paid)}</td>
                    <td />
                  </tr>
                  <tr className="font-semibold">
                    <td className="px-4 py-2.5" colSpan={3}>
                      Due
                    </td>
                    <td className="px-4 py-2.5 text-right">{cancelled ? '—' : fmtINR(due)}</td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
