import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminReDebitLogsSection({ onBanner }) {
  const [logs, setLogs] = useState([]);
  const [negativeCount, setNegativeCount] = useState(0);
  const [negativeUsers, setNegativeUsers] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/redebit-logs');
      setLogs(data.logs || []);
      setNegativeCount(Number(data.negative_balance_users_count || 0));
      setNegativeUsers(data.negative_users || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load re-debit logs') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  return (
    <div className="space-y-4">
      {negativeCount > 0 && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <div className="font-bold">
            NEGATIVE BALANCE ALERT: {negativeCount} retailer(s) currently have negative wallet dues
            following late-success re-debit(s).
          </div>
          <div className="mt-1 text-xs text-rose-800 flex flex-wrap gap-3">
            {negativeUsers.map((u) => (
              <span key={u.id} className="font-semibold">
                {u.name} ({u.email || `#${u.id}`}): {formatINR(u.wallet_balance)}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Late Success Re-Debit Logs (Failed-to-Success Protection)
            </h2>
            <p className="text-xs text-slate-500">
              Audit trail of previously refunded FAILED transactions re-debited upon late SUCCESS.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">{logs.length} record(s)</span>
            <button
              type="button"
              onClick={fetchLogs}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading re-debit logs...</div>
        ) : logs.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No late-success re-debits recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">TxnId</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">OP Txn ID</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Wallet Before
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Wallet After
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {logs.map((row) => {
                  const isNeg = row.is_negative_balance || Number(row.wallet_after) < 0;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {formatDateTime(row.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">
                          {row.user_name || `User #${row.user_id}`}
                        </div>
                        {row.user_email && (
                          <div className="text-xs text-slate-500">{row.user_email}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">
                        {row.txn_id}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatINR(row.amount)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {row.op_txn_id || '-'}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 whitespace-nowrap">
                        {formatINR(row.wallet_before)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-bold ${
                            isNeg
                              ? 'bg-rose-100 text-rose-800 border border-rose-300'
                              : 'text-slate-900'
                          }`}
                        >
                          {formatINR(row.wallet_after)}
                          {isNeg && <span className="text-[10px] uppercase">NEG</span>}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-xs">
                        {row.note || '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
