import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../../socket';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import StatusBadge from '../StatusBadge';
import AutoRefreshControl from '../AutoRefreshControl';
import { OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

const ALL_OPERATOR_OPTIONS = Array.from(
  new Set([
    ...OPERATORS,
    'BSNL_TT',
    'BSNL_STV',
    'TATASKY',
    'AIRTEL_DTH',
    'DISHTV',
    'D2H',
    'SUN_DIRECT',
  ])
);

const INITIAL_FILTERS = {
  number: '',
  txn_id: '',
  date_from: '',
  date_to: '',
  status: 'ALL',
  operator: 'ALL',
};

export default function PartnerSearchTransactionSection({
  onRaiseComplaint,
  onBanner,
  complaints = [],
}) {
  const { refreshEvent } = useAutoRefresh();
  const [draftFilters, setDraftFilters] = useState(INITIAL_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({
    total_count: 0,
    success_count: 0,
    pending_count: 0,
    failed_count: 0,
    total_success_amount: 0,
    total_commission_earned: 0,
  });
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [receiptTxn, setReceiptTxn] = useState(null);

  const buildParams = useCallback((filters, targetPage, targetLimit) => {
    const params = { page: targetPage, limit: targetLimit };
    if (filters.number.trim()) params.number = filters.number.trim();
    if (filters.txn_id.trim()) params.txn_id = filters.txn_id.trim();
    if (filters.date_from) params.date_from = filters.date_from;
    if (filters.date_to) params.date_to = filters.date_to;
    if (filters.status && filters.status !== 'ALL') params.status = filters.status;
    if (filters.operator && filters.operator !== 'ALL') params.operator = filters.operator;
    return params;
  }, []);

  const fetchResults = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = buildParams(appliedFilters, page, limit);
        const { data } = await client.get('/partner/transactions/search', { params });
        setTransactions(data.transactions || []);
        setTotal(Number(data.total || 0));
        if (data.summary) setSummary(data.summary);
      } catch (err) {
        if (!silent) {
          onBanner?.({
            type: 'error',
            text: getApiErrorMessage(err, 'Failed to search your transactions'),
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [appliedFilters, page, limit, buildParams, onBanner]
  );

  useEffect(() => {
    fetchResults(false);
  }, [fetchResults]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (
        !refreshEvent.manual &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      fetchResults(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchResults]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleRechargeUpdated = (payload) => {
      if (!payload?.txn_id) return;
      setTransactions((prev) => mergeTransactionSocketUpdate(prev, payload));
    };

    sock.on('recharge:updated', handleRechargeUpdated);
    return () => {
      sock.off('recharge:updated', handleRechargeUpdated);
    };
  }, []);

  function handleSearchSubmit(e) {
    e.preventDefault();
    setPage(1);
    setAppliedFilters({ ...draftFilters });
  }

  function handleReset() {
    setDraftFilters(INITIAL_FILTERS);
    setAppliedFilters(INITIAL_FILTERS);
    setPage(1);
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Search Transaction</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Search your own recharges by mobile/DTH number, transaction ID, order ID, operator ref
              number (UTR), date range, status, or operator.
            </p>
          </div>
          <AutoRefreshControl variant="light" compact showManualButton />
        </div>

        <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Mobile / DTH / Consumer No
            </label>
            <input
              type="text"
              value={draftFilters.number}
              onChange={(e) => setDraftFilters((f) => ({ ...f, number: e.target.value }))}
              placeholder="e.g., 9876543210"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Txn ID / Order ID / Op Ref (UTR)
            </label>
            <input
              type="text"
              value={draftFilters.txn_id}
              onChange={(e) => setDraftFilters((f) => ({ ...f, txn_id: e.target.value }))}
              placeholder="TXN / Order / Client ID / UTR..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={draftFilters.date_from}
              onChange={(e) => setDraftFilters((f) => ({ ...f, date_from: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={draftFilters.date_to}
              onChange={(e) => setDraftFilters((f) => ({ ...f, date_to: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
            <select
              value={draftFilters.status}
              onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
            >
              <option value="ALL">All Statuses</option>
              <option value="SUCCESS">Success</option>
              <option value="PENDING">Pending</option>
              <option value="FAILED">Failed</option>
              <option value="REFUNDED">Refunded</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Operator</label>
            <select
              value={draftFilters.operator}
              onChange={(e) => setDraftFilters((f) => ({ ...f, operator: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
            >
              <option value="ALL">All Operators</option>
              {ALL_OPERATOR_OPTIONS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-6 flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span>
                Matches: <strong className="text-slate-900">{summary.total_count}</strong>
              </span>
              <span className="text-emerald-700">
                Success: <strong>{summary.success_count}</strong> (
                {formatINR(summary.total_success_amount)})
              </span>
              <span className="text-amber-700">
                Pending: <strong>{summary.pending_count}</strong>
              </span>
              <span className="text-rose-700">
                Failed: <strong>{summary.failed_count}</strong>
              </span>
              <span className="text-indigo-700">
                Commission Earned: <strong>{formatINR(summary.total_commission_earned)}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Reset
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-700 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-800 shadow-sm"
              >
                Search Transactions
              </button>
            </div>
          </div>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Date/Time</th>
                <th className="px-4 py-3 text-left font-semibold">Txn ID</th>
                <th className="px-4 py-3 text-left font-semibold">Client ID</th>
                <th className="px-4 py-3 text-left font-semibold">Number</th>
                <th className="px-4 py-3 text-left font-semibold">Operator</th>
                <th className="px-4 py-3 text-right font-semibold">Amount</th>
                <th className="px-4 py-3 text-right font-semibold">Commission/Margin</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-left font-semibold">Operator Ref ID</th>
                <th className="px-4 py-3 text-right font-semibold">Quick Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    Searching transactions...
                  </td>
                </tr>
              ) : transactions.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No matching transactions found for your account.
                  </td>
                </tr>
              ) : (
                transactions.map((row) => {
                  const hasActiveComplaint =
                    Boolean(row.active_complaint_id) ||
                    complaints.some(
                      (c) =>
                        c.txn_id === row.txn_id &&
                        ['PENDING', 'OPEN', 'IN_PROGRESS'].includes(c.status)
                    );
                  const canDispute = row.status === 'SUCCESS' && !hasActiveComplaint;

                  return (
                    <tr key={row.txn_id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                        {formatDateTime(row.req_time || row.created_at)}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-900">
                        <div className="font-semibold">{row.txn_id}</div>
                        {row.our_txn_id && row.our_txn_id !== row.txn_id && (
                          <div className="text-[10px] text-slate-500">Order: {row.our_txn_id}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                        {row.client_txn_id || row.user_req_id || '-'}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.mobile}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-800">{row.operator}</div>
                        {row.circle && row.circle !== '-' && (
                          <div className="text-[10px] text-slate-500">{row.circle}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(row.amount)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 whitespace-nowrap">
                        {formatINR(row.commission)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <StatusBadge
                            status={
                              String(row.status || '').toUpperCase() === 'ACCEPTED'
                                ? 'PENDING'
                                : row.status
                            }
                          />
                          {row.is_refunded && (
                            <span className="inline-flex rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                              Refunded
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {row.op_ref_id || '-'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setReceiptTxn(row)}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            View Receipt
                          </button>
                          {row.status === 'SUCCESS' && (
                            <button
                              type="button"
                              disabled={!canDispute}
                              onClick={() => onRaiseComplaint?.(row)}
                              title={
                                hasActiveComplaint
                                  ? 'Dispute already active for this transaction'
                                  : 'Raise dispute for this transaction'
                              }
                              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                                canDispute
                                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              }`}
                            >
                              {hasActiveComplaint ? 'Dispute Active' : 'Raise Dispute'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50 text-xs">
          <div className="text-slate-600">
            Showing page <strong>{page}</strong> of <strong>{totalPages}</strong> ({total} total)
          </div>
          <div className="flex items-center gap-2">
            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
            </select>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-md border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 disabled:opacity-50"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-md border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {receiptTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                  Recharge Station
                </p>
                <h3 className="text-lg font-bold text-slate-900">Transaction Receipt</h3>
              </div>
              <StatusBadge
                status={
                  String(receiptTxn.status || '').toUpperCase() === 'ACCEPTED'
                    ? 'PENDING'
                    : receiptTxn.status
                }
              />
            </div>

            <dl className="mt-4 divide-y divide-slate-100 text-xs">
              {[
                ['Transaction ID', receiptTxn.txn_id],
                ['Client ID', receiptTxn.client_txn_id || receiptTxn.user_req_id || '-'],
                ['Order / Req ID', receiptTxn.our_txn_id || receiptTxn.user_req_id || '-'],
                ['Date & Time', formatDateTime(receiptTxn.req_time || receiptTxn.created_at)],
                ['Mobile / DTH Number', receiptTxn.mobile],
                ['Operator', `${receiptTxn.operator}${receiptTxn.circle && receiptTxn.circle !== '-' ? ` (${receiptTxn.circle})` : ''}`],
                ['Recharge Amount', formatINR(receiptTxn.amount)],
                ['Commission / Margin', formatINR(receiptTxn.commission)],
                ['Net Debit', formatINR(receiptTxn.net_debit)],
                [
                  'Opening / Closing Bal',
                  receiptTxn.opening_bal !== null && receiptTxn.closing_bal !== null
                    ? `${formatINR(receiptTxn.opening_bal)} → ${formatINR(receiptTxn.closing_bal)}`
                    : '-',
                ],
                ['Operator Ref ID (UTR)', receiptTxn.op_ref_id || '-'],
                ['Status Message', receiptTxn.status_msg || '-'],
              ].map(([label, val]) => (
                <div key={label} className="py-2 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 font-medium">{label}</dt>
                  <dd className="text-slate-900 font-semibold font-mono text-right break-all">
                    {val}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Print Receipt
              </button>
              <button
                type="button"
                onClick={() => setReceiptTxn(null)}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
