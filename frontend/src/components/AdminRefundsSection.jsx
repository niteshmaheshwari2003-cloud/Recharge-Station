import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import StatusBadge from './StatusBadge';
import ManualActionModal from './ManualActionModal';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminRefundsSection({ onDataUpdated, onBanner }) {
  const [filterPill, setFilterPill] = useState('REFUNDED'); // 'REFUNDED' | 'REDEBITED'
  const [searchTerm, setSearchTerm] = useState('');
  const [refundRows, setRefundRows] = useState([]);
  const [redebitLogs, setRedebitLogs] = useState([]);
  const [negativeCount, setNegativeCount] = useState(0);
  const [negativeUsers, setNegativeUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [manualTarget, setManualTarget] = useState(null);

  const loadData = useCallback(
    async (overrides = null) => {
      setLoading(true);
      const effectivePill = overrides?.filterPill ?? filterPill;
      const effectiveSearch = overrides?.searchTerm ?? searchTerm;
      try {
        if (effectivePill === 'REDEBITED') {
          const { data } = await client.get('/admin/redebit-logs');
          const rawLogs = data.logs || [];
          const q = effectiveSearch.trim().toLowerCase();
          const filtered = q
            ? rawLogs.filter(
                (r) =>
                  String(r.txn_id || '').toLowerCase().includes(q) ||
                  String(r.op_txn_id || '').toLowerCase().includes(q) ||
                  String(r.user_name || '').toLowerCase().includes(q)
              )
            : rawLogs;
          setRedebitLogs(filtered);
          setNegativeCount(Number(data.negative_balance_users_count || 0));
          setNegativeUsers(data.negative_users || []);
        } else {
          const params = { refund_filter: 'REFUNDED', limit: 100, page: 1 };
          if (effectiveSearch.trim()) {
            params.search_by = 'ALL';
            params.search = effectiveSearch.trim();
          }
          const { data } = await client.get('/admin/transactions', { params });
          setRefundRows(data.transactions || []);
        }
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load refunds data') });
      } finally {
        setLoading(false);
      }
    },
    [filterPill, searchTerm, onBanner]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setFilterPill('REFUNDED');
              loadData({ filterPill: 'REFUNDED' });
            }}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              filterPill === 'REFUNDED'
                ? 'bg-rose-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Failed / Refunded
          </button>
          <button
            type="button"
            onClick={() => {
              setFilterPill('REDEBITED');
              loadData({ filterPill: 'REDEBITED' });
            }}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              filterPill === 'REDEBITED'
                ? 'bg-amber-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Late Success Re-Debited
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadData();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search Mobile, TxnId, User..."
            className="w-56 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
          >
            Filter
          </button>
        </form>
      </div>

      {filterPill === 'REDEBITED' && negativeCount > 0 && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <div className="font-bold">
            NEGATIVE BALANCE ALERT: {negativeCount} retailer(s) currently have negative dues from
            late-success re-debits.
          </div>
          <div className="mt-1 text-xs text-rose-800 flex flex-wrap gap-3">
            {negativeUsers.map((u) => (
              <span key={u.id} className="font-semibold">
                {u.name}: {formatINR(u.wallet_balance)}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            {filterPill === 'REDEBITED'
              ? 'Late Success Re-Debited Transactions'
              : 'Refunded (FAILED) Transactions'}
          </h2>
          <span className="text-xs text-slate-500">
            {filterPill === 'REDEBITED' ? redebitLogs.length : refundRows.length} record(s)
          </span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading records...</div>
        ) : filterPill === 'REDEBITED' ? (
          redebitLogs.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No late-success re-debit records found.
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
                  {redebitLogs.map((row) => {
                    const isNeg = row.is_negative_balance || Number(row.wallet_after) < 0;
                    return (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {formatDateTime(row.created_at)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {row.user_name || `User #${row.user_id}`}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">
                          {row.txn_id}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-slate-900">
                          {formatINR(row.amount)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">
                          {row.op_txn_id || '-'}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">
                          {formatINR(row.wallet_before)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-bold ${
                              isNeg
                                ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                : 'text-slate-900'
                            }`}
                          >
                            {formatINR(row.wallet_after)}
                            {isNeg && <span className="text-[10px]">NEG</span>}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">{row.note || '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : refundRows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No failed / refunded transactions found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">RecId</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Number</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">TxnId / Trace</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">ReqTime</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {refundRows.map((txn) => (
                  <tr key={txn.txn_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-bold text-slate-700">{txn.id}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {txn.user_name || `User #${txn.user_id}`}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">{txn.mobile}</td>
                    <td className="px-4 py-3 text-slate-700">{txn.operator}</td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900">
                      {formatINR(txn.amount)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={txn.status} />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-mono text-slate-800">{txn.txn_id}</div>
                      {txn.status_msg && (
                        <div className="text-[11px] text-slate-500 truncate max-w-xs">
                          {txn.status_msg}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(txn.req_time || txn.created_at)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setManualTarget({
                            rec_id: txn.id,
                            txn_id: txn.txn_id,
                            mobile: txn.mobile,
                            operator: txn.operator,
                            amount: txn.amount,
                            status: txn.status,
                          })
                        }
                        className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                      >
                        Late Success Re-Debit
                      </button>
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
          await loadData();
          onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />
    </div>
  );
}
