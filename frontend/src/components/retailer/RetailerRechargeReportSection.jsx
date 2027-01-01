import { useCallback, useEffect, useState } from 'react';
import client, { downloadRetailerRechargesCsv } from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import StatusBadge from '../StatusBadge';
import { OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

const INITIAL_FILTERS = {
  date_from: '',
  date_to: '',
  operator: 'ALL',
  status: 'ALL',
  mobile: '',
  txn_id: '',
};

export default function RetailerRechargeReportSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [draftFilters, setDraftFilters] = useState(INITIAL_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [total, setTotal] = useState(0);
  const [transactions, setTransactions] = useState([]);
  const [summary, setSummary] = useState({
    total_count: 0,
    success_count: 0,
    pending_count: 0,
    failed_count: 0,
    total_success_amount: 0,
    total_pending_amount: 0,
    total_failed_amount: 0,
    total_commission_earned: 0,
  });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const buildParams = useCallback((filters, p, l) => {
    const params = { page: p, limit: l };
    if (filters.date_from) params.date_from = filters.date_from;
    if (filters.date_to) params.date_to = filters.date_to;
    if (filters.operator && filters.operator !== 'ALL') params.operator = filters.operator;
    if (filters.status && filters.status !== 'ALL') params.status = filters.status;
    if (filters.mobile.trim()) params.mobile = filters.mobile.trim();
    if (filters.txn_id.trim()) params.txn_id = filters.txn_id.trim();
    return params;
  }, []);

  const fetchReport = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = buildParams(appliedFilters, page, limit);
        const { data } = await client.get('/retailer/reports/recharges', { params });
        setTransactions(data.transactions || []);
        setTotal(Number(data.total || 0));
        if (data.summary) setSummary(data.summary);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load recharge report') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [appliedFilters, page, limit, buildParams, onBanner]
  );

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (!refreshEvent.manual && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      fetchReport(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchReport]);

  function handleSearch(e) {
    e.preventDefault();
    setPage(1);
    setAppliedFilters({ ...draftFilters });
  }

  function handleReset() {
    setDraftFilters(INITIAL_FILTERS);
    setAppliedFilters(INITIAL_FILTERS);
    setPage(1);
  }

  async function handleExport() {
    setExporting(true);
    try {
      const params = buildParams(appliedFilters, 1, limit);
      delete params.page;
      delete params.limit;
      await downloadRetailerRechargesCsv(params);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export CSV') });
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Total Success Amount
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_success_amount)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">{summary.success_count} txn(s)</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-700">Total Pending</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_pending_amount)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">{summary.pending_count} txn(s)</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-rose-700">Total Failed</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_failed_amount)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">{summary.failed_count} txn(s)</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">
            Total Commission Earned
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatINR(summary.total_commission_earned)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Across {summary.total_count} filtered</div>
        </div>
      </div>

      <form
        onSubmit={handleSearch}
        className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            value={draftFilters.date_from}
            onChange={(e) => setDraftFilters((f) => ({ ...f, date_from: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            value={draftFilters.date_to}
            onChange={(e) => setDraftFilters((f) => ({ ...f, date_to: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
          <select
            value={draftFilters.operator}
            onChange={(e) => setDraftFilters((f) => ({ ...f, operator: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="ALL">All Operators</option>
            {OPERATORS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
          <select
            value={draftFilters.status}
            onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="ALL">All Statuses</option>
            <option value="SUCCESS">SUCCESS</option>
            <option value="PENDING">PENDING</option>
            <option value="FAILED">FAILED</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Mobile Number</label>
          <input
            type="text"
            value={draftFilters.mobile}
            onChange={(e) => setDraftFilters((f) => ({ ...f, mobile: e.target.value }))}
            placeholder="9876543210"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Txn ID / Client ID</label>
          <input
            type="text"
            value={draftFilters.txn_id}
            onChange={(e) => setDraftFilters((f) => ({ ...f, txn_id: e.target.value }))}
            placeholder="TXN / Client ID / OpRef"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
          />
        </div>
        <div className="sm:col-span-6 flex flex-wrap items-center justify-end gap-2">
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Search
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Reset
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExport}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {exporting ? 'Exporting...' : 'Export to CSV'}
          </button>
        </div>
      </form>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-bold text-slate-900">Recharge Report</h2>
            <span className="text-xs text-slate-500">{total} total record(s)</span>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            >
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n} / page
                </option>
              ))}
            </select>
            <AutoRefreshControl refreshing={loading} />
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading recharge report...</div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No transactions matching your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Txn ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Client ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Date/Time</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Mobile</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Circle</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Amount (₹)</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Commission (₹)</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Net Debit (₹)</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Opening Bal</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Closing Bal</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Op Ref ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {transactions.map((txn) => (
                  <tr key={txn.txn_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {txn.our_txn_id || txn.txn_id}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {txn.client_txn_id || txn.user_req_id || '-'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {formatDateTime(txn.req_time || txn.created_at)}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      {txn.mobile}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                      {txn.operator}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {txn.circle || '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                      {formatINR(txn.amount)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-emerald-700 whitespace-nowrap">
                      {formatINR(txn.commission)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-800 whitespace-nowrap">
                      {formatINR(txn.net_debit)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-600 whitespace-nowrap">
                      {txn.opening_bal !== null ? formatINR(txn.opening_bal) : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-600 whitespace-nowrap">
                      {txn.closing_bal !== null ? formatINR(txn.closing_bal) : '-'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {txn.op_ref_id || '-'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <StatusBadge
                        status={
                          String(txn.status || '').toUpperCase() === 'ACCEPTED'
                            ? 'PENDING'
                            : txn.status
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
