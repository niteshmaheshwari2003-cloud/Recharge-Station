import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../socket';
import StatusBadge from './StatusBadge';
import LivePollToggle from './LivePollToggle';
import ManualActionModal from './ManualActionModal';
import TransactionTraceModal from './TransactionTraceModal';
import { useSilentTransactionPolling } from '../hooks/useSilentTransactionPolling';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const SEARCH_BY_OPTIONS = [
  { value: 'ALL', label: 'All Fields' },
  { value: 'MOBILE', label: 'Mobile / DTH Number' },
  { value: 'TXN_ID', label: 'TxnId / OurTxnId' },
  { value: 'CLIENT_TXN_ID', label: 'Client ID' },
  { value: 'VENDOR_TXN_ID', label: 'Vendor Txn ID' },
  { value: 'OP_TXN_ID', label: 'OP Txn ID' },
  { value: 'USER_REQ_ID', label: 'UserReqId' },
  { value: 'REC_ID', label: 'RecId' },
];

export default function AdminSearchTransactionSection({ onDataUpdated, onBanner }) {
  const [searchBy, setSearchBy] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [manualTarget, setManualTarget] = useState(null);
  const [traceTarget, setTraceTarget] = useState(null);

  const runSearch = useCallback(
    async (overrides = null, silent = false) => {
      if (!silent) setLoading(true);
      const effectiveBy = overrides?.searchBy ?? searchBy;
      const effectiveTerm = overrides?.searchTerm ?? searchTerm;
      const effectiveFrom = overrides?.fromDate ?? fromDate;
      const effectiveTo = overrides?.toDate ?? toDate;

      try {
        const params = { limit: 50, page: 1 };
        if (effectiveTerm.trim()) {
          params.search_by = effectiveBy;
          params.search = effectiveTerm.trim();
        }
        if (effectiveFrom) params.date_from = effectiveFrom;
        if (effectiveTo) params.date_to = effectiveTo;

        const { data } = await client.get('/admin/transactions', { params });
        setResults(data.transactions || []);
        setTotal(Number(data.total ?? (data.transactions || []).length));
      } catch (err) {
        if (!silent) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to search transactions') });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [searchBy, searchTerm, fromDate, toDate, onBanner]
  );

  useEffect(() => {
    runSearch(null, false);
  }, [runSearch]);

  const hasPendingRows = results.some(
    (t) => t.status === 'PENDING' || t.status === 'ACCEPTED'
  );
  const fetchSilent = useCallback(() => runSearch(null, true), [runSearch]);
  const {
    livePollingEnabled,
    setLivePollingEnabled,
    isActivelyPolling,
  } = useSilentTransactionPolling({
    fetchSilent,
    hasPendingRows,
    alwaysPoll: false,
    intervalMs: 10000,
  });

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleRechargeUpdated = (payload) => {
      if (!payload?.txn_id) return;
      setResults((prev) => mergeTransactionSocketUpdate(prev, payload));
    };

    sock.on('recharge:updated', handleRechargeUpdated);
    return () => {
      sock.off('recharge:updated', handleRechargeUpdated);
    };
  }, []);

  function handleClear() {
    setSearchBy('ALL');
    setSearchTerm('');
    setFromDate('');
    setToDate('');
    runSearch({ searchBy: 'ALL', searchTerm: '', fromDate: '', toDate: '' });
  }

  return (
    <div className="space-y-4">
      {/* Top Search Card */}
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Search Transaction</h2>
          <p className="text-xs text-slate-500">
            Quick lookup by Mobile / DTH Number, TxnId, OurTxnId, Vendor Txn ID, OP Txn ID,
            UserReqId, or RecId.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearch();
          }}
          className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Search By</label>
            <select
              value={searchBy}
              onChange={(e) => setSearchBy(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              {SEARCH_BY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">Search Input</label>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Enter Mobile Number or Txn ID..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              From Date (Optional)
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              To Date (Optional)
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Search
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Clear
            </button>
          </div>
        </form>
      </div>

      {/* Results Table */}
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Matching Transactions</h3>
          <div className="flex items-center gap-3">
            <LivePollToggle
              enabled={livePollingEnabled}
              activelyPolling={isActivelyPolling}
              intervalSeconds={8}
              onToggle={() => setLivePollingEnabled((prev) => !prev)}
            />
            <span className="text-xs text-slate-500">{total} match(es)</span>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Searching transactions...</div>
        ) : results.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No transactions matched your search criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-max w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">RecId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">UserId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Number</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Circle</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Amt</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">User Comm</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Vendor Comm</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Profit</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">ReqTime</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">ResTime</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">OurTxnId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Client ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Vendor Txn ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">OP Txn ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">StatusMsg</th>
                  <th className="px-3 py-3 text-center font-semibold text-slate-600">R-CNT</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">RSND-Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {results.map((txn) => (
                    <tr key={txn.txn_id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-700">
                        {txn.id ?? '-'}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                        {txn.user_name || `User #${txn.user_id}`}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                        {txn.mobile}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {txn.operator}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {txn.circle || '-'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setTraceTarget(txn)}
                          title="Click to view vendor failover trace"
                          className="inline-flex items-center gap-1.5 text-left font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                        >
                          <span>
                            {txn.vendor_name || (txn.vendor_id ? `Vendor #${txn.vendor_id}` : 'Trace')}
                          </span>
                          {Number(txn.attempts_count || 0) > 1 && (
                            <span className="rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              {txn.attempts_count} Tries
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatINR(txn.amount)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-indigo-700 whitespace-nowrap">
                        {formatINR(txn.user_comm ?? txn.retailer_comm_amount ?? 0)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                        {formatINR(txn.vendor_comm ?? txn.vendor_margin_amount ?? 0)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap ${
                          Number(txn.admin_profit ?? txn.net_profit_amount ?? 0) > 0
                            ? 'text-emerald-700'
                            : Number(txn.admin_profit ?? txn.net_profit_amount ?? 0) < 0
                            ? 'text-rose-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {formatINR(txn.admin_profit ?? txn.net_profit_amount ?? 0)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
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
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatDateTime(txn.req_time || txn.created_at)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatDateTime(txn.res_time)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {txn.our_txn_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {txn.client_txn_id || txn.user_req_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {txn.vendor_txn_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {txn.op_txn_id || txn.op_ref_id || '-'}
                      </td>
                      <td
                        className="px-3 py-2.5 font-mono text-[11px] text-slate-600"
                        title={txn.status_msg || ''}
                      >
                        <span className="block max-w-[220px] truncate">{txn.status_msg || '-'}</span>
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-700">
                        {txn.resend_count ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatDateTime(txn.resend_time)}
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
          await runSearch();
          onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />

      <TransactionTraceModal target={traceTarget} onClose={() => setTraceTarget(null)} />
    </div>
  );
}
