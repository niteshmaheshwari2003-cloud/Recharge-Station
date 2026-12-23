import { useEffect, useState } from 'react';
import client from '../api/client';
import StatusBadge from './StatusBadge';
import { formatDateTime, formatDuration } from '../utils/formatDateTime';
import { formatINR, getApiErrorMessage } from '../utils/formatters';

function formatAttemptDuration(attempt) {
  if (attempt.req_time && attempt.res_time) {
    return formatDuration(attempt.req_time, attempt.res_time);
  }
  if (attempt.duration_ms !== null && attempt.duration_ms !== undefined) {
    return `${attempt.duration_ms} ms`;
  }
  return '-';
}

export default function TransactionTraceModal({ target, onClose }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [txnInfo, setTxnInfo] = useState(null);
  const [attempts, setAttempts] = useState([]);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    async function loadAttempts() {
      setLoading(true);
      setError('');
      try {
        const identifier = target.id || target.txn_id;
        const { data } = await client.get(`/admin/transactions/${identifier}/attempts`);
        if (!cancelled) {
          setTxnInfo(data.transaction || target);
          setAttempts(data.attempts || []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getApiErrorMessage(err, 'Failed to load vendor attempt trace'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadAttempts();
    return () => {
      cancelled = true;
    };
  }, [target]);

  if (!target) return null;

  const displayTxn = txnInfo || target;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4 py-6 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
              Multi-Vendor Failover Trace
            </div>
            <h3 className="text-base font-bold text-slate-900 mt-0.5">
              RecId #{displayTxn.id || '-'} · {displayTxn.operator} {displayTxn.mobile} (
              {formatINR(displayTxn.amount)})
            </h3>
            <div className="mt-1 font-mono text-xs text-slate-500">
              OurTxnId: {displayTxn.our_txn_id || displayTxn.txn_id}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge status={displayTxn.status} />
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        </div>

        {displayTxn.status_msg && (
          <div className="rounded-xl bg-slate-900 px-4 py-3 text-xs font-mono text-emerald-300 break-all">
            {displayTxn.status_msg}
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading vendor attempts...</div>
        ) : attempts.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">
            No per-vendor attempt rows recorded for this transaction.
          </div>
        ) : (
          <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
            {attempts.map((a, idx) => {
              const isSuccess = a.status === 'SUCCESS';
              const isFailed = a.status === 'FAILED';
              return (
                <div
                  key={a.id || idx}
                  className={`rounded-xl border p-4 space-y-2 ${
                    isSuccess
                      ? 'border-emerald-200 bg-emerald-50/40'
                      : isFailed
                      ? 'border-rose-200 bg-rose-50/40'
                      : 'border-amber-200 bg-amber-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                        P{a.priority_order}
                      </span>
                      <span className="text-sm font-bold text-slate-900">
                        {a.vendor_name || `Vendor #${a.vendor_id}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-white border border-slate-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                        Time: {formatAttemptDuration(a)}
                      </span>
                      <StatusBadge status={a.status} />
                    </div>
                  </div>

                  <div className="text-xs text-slate-700 bg-white/80 rounded-lg border border-slate-200/80 px-3 py-2 font-mono break-all">
                    {a.response_msg || '-'}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      Req: {formatDateTime(a.req_time)} → Res: {formatDateTime(a.res_time)}
                    </span>
                    <span className="font-mono">
                      VendorTxn: {a.vendor_txn_id || '-'} · OpTxn: {a.op_txn_id || '-'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
