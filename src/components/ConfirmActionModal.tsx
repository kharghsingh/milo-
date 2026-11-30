import React from 'react';
import { AlertTriangle } from 'lucide-react';

export interface PendingConfirmation {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface ConfirmActionModalProps {
  confirmation: PendingConfirmation | null;
  busy?: boolean;
  onCancel: () => void;
  onProceed: () => void;
}

export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  confirmation,
  busy = false,
  onCancel,
  onProceed,
}) => {
  if (!confirmation) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#101222] border border-white/15 p-6 space-y-4 shadow-2xl">
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              confirmation.destructive ? 'bg-rose-500/15 text-rose-300' : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="space-y-1 min-w-0">
            <h3 className="text-base font-semibold text-white">{confirmation.title}</h3>
            <p className="text-xs text-slate-300 leading-relaxed">{confirmation.description}</p>
          </div>
        </div>

        {confirmation.details && confirmation.details.length > 0 && (
          <div className="rounded-xl bg-[#090A14] border border-white/8 p-3 space-y-1 text-xs text-slate-300">
            {confirmation.details.map((line, idx) => (
              <div key={idx} className="truncate">
                {line}
              </div>
            ))}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-3.5 py-2 rounded-lg bg-white/6 hover:bg-white/10 text-xs text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onProceed}
            disabled={busy}
            className={`px-4 py-2 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-60 ${
              confirmation.destructive ? 'bg-rose-600 hover:bg-rose-500' : 'milo-gradient-bg hover:opacity-95'
            }`}
          >
            {busy ? 'Executing...' : confirmation.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
