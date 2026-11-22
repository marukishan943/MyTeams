import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertTriangle } from 'lucide-react';

/**
 * Centered confirmation dialog (replaces the browser's window.confirm, which always
 * opens at the top of the window).  Usage:  if (!(await confirmDialog('Delete this?'))) return;
 */
export interface ConfirmOptions {
  title?: string;
  confirmText?: string;
  cancelText?: string;
  /** red confirm button (default true for messages mentioning delete/remove/cancel) */
  danger?: boolean;
}

function ConfirmBox({
  message,
  opts,
  onDone,
}: {
  message: string;
  opts: ConfirmOptions;
  onDone: (ok: boolean) => void;
}) {
  const danger = opts.danger ?? /delete|remove|cancel|permanent/i.test(message);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDone(false);
      if (e.key === 'Enter') onDone(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);

  return (
    <div
      className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => onDone(false)}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 text-center border border-gray-100 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
      >
        <div
          className={`w-16 h-16 rounded-full border-4 flex items-center justify-center mx-auto mb-4 ${
            danger ? 'bg-rose-50 border-rose-100 text-rose-500' : 'bg-blue-50 border-blue-100 text-[#1a237e]'
          }`}
        >
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-bold text-gray-900">{opts.title || 'Are you sure?'}</h3>
        <p className="text-sm text-gray-600 mt-2 whitespace-pre-line leading-relaxed">{message}</p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onDone(false)}
            className="flex-1 px-4 py-2.5 rounded-xl border border-gray-300 text-gray-700 text-xs font-semibold hover:bg-gray-50 cursor-pointer"
          >
            {opts.cancelText || 'No'}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => onDone(true)}
            className={`flex-1 px-4 py-2.5 rounded-xl text-white text-xs font-bold shadow-md cursor-pointer ${
              danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#1a237e] hover:bg-[#151c65]'
            }`}
          >
            {opts.confirmText || 'Yes'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function confirmDialog(message: string, opts: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      document.body.style.overflow = prevOverflow;
      root.unmount();
      host.remove();
      resolve(ok);
    };
    root.render(<ConfirmBox message={message} opts={opts} onDone={done} />);
  });
}
