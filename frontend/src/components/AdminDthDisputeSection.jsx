import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import AutoRefreshControl from './AutoRefreshControl';
import StatusBadge from './StatusBadge';
import ManualActionModal from './ManualActionModal';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminDthDisputeSection({ onPendingCountChange, onDataUpdated, onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [txnId, setTxnId] = useState('');
  const [wrongId, setWrongId] = useState('');
  const [rightId, setRightId] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [disputes, setDisputes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checkingId, setCheckingId] = useState(null);
  const [manualTarget, setManualTarget] = useState(null);

  const fetchDisputes = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [listRes, countRes] = await Promise.all([
          client.get('/admin/complaints', { params: { search: 'DTH Wrong-to-Right' } }),
          client.get('/admin/complaints/pending-count'),
        ]);
        setDisputes(listRes.data.complaints || []);
        onPendingCountChange?.(Number(countRes.data.pending_count || 0));
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load DTH disputes') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onPendingCountChange, onBanner]
  );

  useEffect(() => {
    fetchDisputes(false);
  }, [fetchDisputes]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (
        !refreshEvent.manual &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      fetchDisputes(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchDisputes]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const formattedReason = `DTH Wrong-to-Right | Wrong: ${
        wrongId.trim() || 'N/A'
      } -> Right: ${rightId.trim()}${note.trim() ? ` | ${note.trim()}` : ''}`;

      const { data } = await client.post('/admin/complaints', {
        txn_id: txnId.trim(),
        reason: formattedReason,
      });
      onBanner?.({
        type: 'success',
        text: `DTH Wrong-to-Right dispute #${data.complaint?.id} logged for ${data.complaint?.txn_id}.`,
      });
      setTxnId('');
      setWrongId('');
      setRightId('');
      setNote('');
      await fetchDisputes(true);
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to submit DTH dispute') });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAutoCheck(c) {
    setCheckingId(c.id);
    try {
      const { data } = await client.post(`/admin/complaints/${c.id}/auto-check`);
      onBanner?.({
        type: data.outcome?.status === 'PENDING' ? 'error' : 'success',
        text: `Auto-Check #${c.id}: ${data.outcome?.status || data.complaint?.status}`,
      });
      await fetchDisputes(true);
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Auto-check failed') });
    } finally {
      setCheckingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Submit DTH Wrong-to-Right Dispute</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Log wrong-subscriber DTH recharge corrections for reversal or manual settlement.
        </p>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              TxnId / RecId *
            </label>
            <input
              type="text"
              required
              value={txnId}
              onChange={(e) => setTxnId(e.target.value)}
              placeholder="TXN... or RecId"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Wrong DTH Number
            </label>
            <input
              type="text"
              value={wrongId}
              onChange={(e) => setWrongId(e.target.value)}
              placeholder="3000123456"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Right DTH Number *
            </label>
            <input
              type="text"
              required
              value={rightId}
              onChange={(e) => setRightId(e.target.value)}
              placeholder="3000654321"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Note</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Customer request on call"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : 'Submit DTH Dispute'}
          </button>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-bold text-slate-900">DTH Wrong-to-Right Disputes</h3>
            <span className="text-xs text-slate-500">{disputes.length} record(s)</span>
          </div>
          <AutoRefreshControl refreshing={loading} />
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading DTH disputes...</div>
        ) : disputes.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No DTH Wrong-to-Right disputes logged yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">RecId / Txn</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Wrong → Right</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {disputes.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {c.user_name || `User #${c.user_id}`}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(c.created_at)}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono">
                      <div>{c.txn_id}</div>
                      <div className="text-slate-500">
                        {c.operator} · {c.customer_no} · {formatINR(c.amount)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{c.reason}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={c.status} />
                      {c.admin_remark && (
                        <div className="mt-1 text-xs text-slate-500">{c.admin_remark}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {c.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            disabled={checkingId === c.id}
                            onClick={() => handleAutoCheck(c)}
                            className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            Auto-Check
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setManualTarget({
                                complaint_id: c.id,
                                txn_id: c.txn_id,
                                mobile: c.customer_no,
                                operator: c.operator,
                                amount: c.amount,
                                reason: c.reason,
                                status: c.rc_status,
                              })
                            }
                            className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Manual Action
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ManualActionModal
        target={manualTarget}
        onClose={() => setManualTarget(null)}
        onSuccess={async (msg) => {
          onBanner?.({ type: 'success', text: msg });
          await fetchDisputes(true);
          await onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />
    </div>
  );
}
