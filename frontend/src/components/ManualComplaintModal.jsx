import { useEffect, useState } from 'react';
import client from '../api/client';
import { getApiErrorMessage } from '../utils/formatters';

export default function ManualComplaintModal({
  isOpen,
  initialTxnId = '',
  onClose,
  onSuccess,
  onError,
}) {
  const [txnId, setTxnId] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setTxnId(initialTxnId || '');
      setReason('');
    }
  }, [isOpen, initialTxnId]);

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const { data } = await client.post('/admin/complaints', {
        txn_id: txnId.trim(),
        reason: reason.trim() || undefined,
      });
      const c = data.complaint;
      const autoNote =
        c?.status === 'RESOLVED'
          ? ` — auto-resolved (${c.admin_remark || c.rc_status})`
          : ' — queued as PENDING';
      onSuccess?.(`Manual complaint #${c?.id} created for ${c?.txn_id}${autoNote}.`, c);
      onClose?.();
    } catch (err) {
      onError?.(getApiErrorMessage(err, 'Failed to raise manual complaint'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Add Manual Complaint</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Raise a dispute on behalf of a retailer (e.g. WhatsApp/call) and run an instant vendor
              status check.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              TxnId / RecId *
            </label>
            <input
              type="text"
              required
              value={txnId}
              onChange={(e) => setTxnId(e.target.value)}
              placeholder="e.g., TXN1797... or RecId number"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Reason (optional)
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Retailer called on WhatsApp — customer did not receive recharge"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Complaint'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
