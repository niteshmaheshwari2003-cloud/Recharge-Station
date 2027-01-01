import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../api/client';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import AutoRefreshControl from './AutoRefreshControl';
import StatusBadge from './StatusBadge';
import ManualActionModal from './ManualActionModal';
import TransactionTraceModal from './TransactionTraceModal';
import AdminBulkActionBar from './AdminBulkActionBar';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminRechargeProcessingSection({
  vendors = [],
  onDataUpdated,
  onBanner,
}) {
  const { refreshEvent } = useAutoRefresh();
  const [queueCounts, setQueueCounts] = useState({
    wait: 0,
    active: 0,
    delayed: 0,
    completed: 0,
    failed: 0,
    total_active: 0,
  });
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [resendingTxn, setResendingTxn] = useState('');
  const [selectedIds, setSelectedIds] = useState({});
  const [manualTarget, setManualTarget] = useState(null);
  const [traceTarget, setTraceTarget] = useState(null);

  const selectedTxns = useMemo(
    () => transactions.filter((txn) => Boolean(selectedIds[txn.txn_id])),
    [transactions, selectedIds]
  );

  const allSelected =
    transactions.length > 0 && transactions.every((txn) => Boolean(selectedIds[txn.txn_id]));

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds({});
      return;
    }
    const next = {};
    for (const txn of transactions) {
      next[txn.txn_id] = true;
    }
    setSelectedIds(next);
  }

  const loadQueue = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/queue-status');
        setQueueCounts(data.queue_counts || {});
        setTransactions(data.transactions || []);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load queue status') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadQueue(false);
  }, [loadQueue]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      loadQueue(!refreshEvent.manual);
    }
  }, [refreshEvent, loadQueue]);

  async function handleResend(txn) {
    setResendingTxn(txn.txn_id);
    try {
      await client.post(`/admin/transactions/${txn.txn_id}/resend`);
      onBanner?.({ type: 'success', text: `Re-queued ${txn.txn_id} for vendor processing.` });
      await loadQueue(true);
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to resend') });
    } finally {
      setResendingTxn('');
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
          <div className="text-[11px] font-bold uppercase text-amber-700">Active Queue</div>
          <div className="mt-1 text-2xl font-bold text-amber-900">
            {queueCounts.total_active ?? 0}
          </div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500">Waiting</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{queueCounts.wait ?? 0}</div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500">Active Workers</div>
          <div className="mt-1 text-2xl font-bold text-indigo-700">{queueCounts.active ?? 0}</div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500">Completed</div>
          <div className="mt-1 text-2xl font-bold text-emerald-700">
            {queueCounts.completed ?? 0}
          </div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase text-slate-500">Job Failures</div>
          <div className="mt-1 text-2xl font-bold text-rose-700">{queueCounts.failed ?? 0}</div>
        </div>
      </div>

      <AdminBulkActionBar
        selectedTxns={selectedTxns}
        vendors={vendors}
        onClearSelection={() => setSelectedIds({})}
        onCompleted={async () => {
          await loadQueue(true);
          onDataUpdated?.();
        }}
        onBanner={onBanner}
      />

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-bold text-slate-900">In-Flight / Processing Recharges</h2>
            {selectedTxns.length > 0 && (
              <span className="inline-flex items-center rounded-full bg-indigo-100 border border-indigo-200 px-2.5 py-0.5 text-xs font-bold text-indigo-800">
                {selectedTxns.length} selected
              </span>
            )}
          </div>
          <AutoRefreshControl refreshing={loading} />
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading processing queue...</div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center text-sm text-emerald-700 font-medium">
            No recharges currently waiting or pending in the processing queue.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left">
                    <input
                      type="checkbox"
                      aria-label="Select all processing recharges"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">RecId</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Number</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">StatusMsg</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">ReqTime</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">ResTime</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">RSND-Time</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {transactions.map((txn) => {
                  const canResend =
                    txn.status === 'PROCESSING' ||
                    txn.status === 'PENDING' ||
                    txn.status === 'ACCEPTED';
                  return (
                  <tr key={txn.txn_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedIds[txn.txn_id])}
                        onChange={() =>
                          setSelectedIds((prev) => ({
                            ...prev,
                            [txn.txn_id]: !prev[txn.txn_id],
                          }))
                        }
                        className="rounded border-slate-300 text-indigo-600"
                      />
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-slate-700">{txn.id}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{txn.user_name}</td>
                    <td className="px-4 py-3 font-medium text-slate-800">{txn.mobile}</td>
                    <td className="px-4 py-3 text-slate-700">{txn.operator}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setTraceTarget(txn)}
                        title="Click to inspect vendor failover trace"
                        className="inline-flex items-center gap-1.5 text-left font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                      >
                        <span>{txn.vendor_name || (txn.vendor_id ? `Vendor #${txn.vendor_id}` : 'Trace')}</span>
                        {Number(txn.attempts_count || 0) > 1 && (
                          <span className="rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            {txn.attempts_count} Tries
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right font-bold">{formatINR(txn.amount)}</td>
                    <td className="px-4 py-3">
                      {txn.status === 'SUCCESS' ? (
                        <StatusBadge
                          status={txn.status}
                          title="Click to open Complaint & Action modal"
                          onClick={() =>
                            setManualTarget({
                              rec_id: txn.id,
                              txn_id: txn.txn_id,
                              mobile: txn.mobile,
                              operator: txn.operator,
                              amount: txn.amount,
                              status: txn.status,
                              op_txn_id: txn.op_txn_id || txn.op_ref_id || '',
                              initialAction: 'RAISE_COMPLAINT',
                            })
                          }
                        />
                      ) : (
                        <StatusBadge status={txn.status} />
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                      <span className="block max-w-[220px] truncate" title={txn.status_msg || ''}>
                        {txn.status_msg || '-'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDateTime(txn.req_time || txn.created_at)}
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDateTime(txn.res_time)}
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDateTime(txn.resend_time)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={!canResend || resendingTxn === txn.txn_id}
                        onClick={() => handleResend(txn)}
                        title={
                          canResend
                            ? 'Resend to vendor queue'
                            : 'Only PROCESSING/PENDING/ACCEPTED transactions can be resent'
                        }
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        {resendingTxn === txn.txn_id ? '...' : 'Resend'}
                      </button>
                    </td>
                  </tr>
                  );
                })}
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
          await loadQueue(true);
          onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />
      <TransactionTraceModal target={traceTarget} onClose={() => setTraceTarget(null)} />
    </div>
  );
}
