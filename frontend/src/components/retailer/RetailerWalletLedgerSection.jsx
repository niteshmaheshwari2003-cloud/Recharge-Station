import { useCallback, useEffect, useState } from 'react';
import client, { downloadRetailerLedgerCsv } from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

const TYPE_STYLES = {
  RECHARGE: 'bg-indigo-100 text-indigo-800',
  REFUND: 'bg-amber-100 text-amber-800',
  WALLET_LOAD: 'bg-sky-100 text-sky-800',
  COMMISSION: 'bg-emerald-100 text-emerald-800',
  ADJUSTMENT: 'bg-slate-200 text-slate-800',
};

export default function RetailerWalletLedgerSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState({ date_from: '', date_to: '', type: 'ALL', search: '' });
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [total, setTotal] = useState(0);
  const [entries, setEntries] = useState([]);
  const [summary, setSummary] = useState({ total_credit: 0, total_debit: 0 });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const buildParams = useCallback((f, p, l) => {
    const params = { page: p, limit: l };
    if (f.date_from) params.date_from = f.date_from;
    if (f.date_to) params.date_to = f.date_to;
    if (f.type && f.type !== 'ALL') params.type = f.type;
    if (f.search.trim()) params.search = f.search.trim();
    return params;
  }, []);

  const fetchLedger = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = buildParams(applied, page, limit);
        const { data } = await client.get('/retailer/reports/ledger', { params });
        setEntries(data.entries || []);
        setTotal(Number(data.total || 0));
        if (data.summary) setSummary(data.summary);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load wallet ledger') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [applied, page, limit, buildParams, onBanner]
  );

  useEffect(() => {
    fetchLedger(false);
  }, [fetchLedger]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (!refreshEvent.manual && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      fetchLedger(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchLedger]);

  function handleSearch(e) {
    e.preventDefault();
    setPage(1);
    setApplied({ date_from: dateFrom, date_to: dateTo, type: typeFilter, search });
  }

  function handleReset() {
    setDateFrom('');
    setDateTo('');
    setTypeFilter('ALL');
    setSearch('');
    setPage(1);
    setApplied({ date_from: '', date_to: '', type: 'ALL', search: '' });
  }

  async function handleExport() {
    setExporting(true);
    try {
      const params = buildParams(applied, 1, limit);
      delete params.page;
      delete params.limit;
      await downloadRetailerLedgerCsv(params);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export CSV') });
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Total Credits (+)</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatINR(summary.total_credit)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-rose-700">Total Debits (-)</div>
          <div className="mt-1 text-xl font-bold text-rose-700">
            {formatINR(summary.total_debit)}
          </div>
        </div>
      </div>

      <form
        onSubmit={handleSearch}
        className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Type</label>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="ALL">All Entries</option>
            <option value="RECHARGE">RECHARGE</option>
            <option value="REFUND">REFUND</option>
            <option value="WALLET_LOAD">WALLET_LOAD</option>
            <option value="COMMISSION">COMMISSION</option>
            <option value="ADJUSTMENT">ADJUSTMENT</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Reference / Remark
          </label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="TXN... or note"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Reset
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExport}
            className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {exporting ? '...' : 'Export CSV'}
          </button>
        </div>
      </form>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-bold text-slate-900">Wallet Ledger / Passbook</h2>
            <span className="text-xs text-slate-500">{total} entry(ies)</span>
          </div>
          <AutoRefreshControl refreshing={loading} />
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading wallet ledger...</div>
        ) : entries.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No ledger entries found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Type</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Reference ID</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Opening Balance
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Credit (+)</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Debit (-)</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Closing Balance
                  </th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {formatDateTime(entry.created_at)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          TYPE_STYLES[entry.category] || 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {entry.category}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                      {entry.reference_id}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-600 whitespace-nowrap">
                      {formatINR(entry.opening_balance)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">
                      {entry.credit > 0 ? `+${formatINR(entry.credit)}` : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-rose-700 whitespace-nowrap">
                      {entry.debit > 0 ? `-${formatINR(entry.debit)}` : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                      {formatINR(entry.closing_balance)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 max-w-xs truncate" title={entry.remark}>
                      {entry.remark}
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
          <div className="flex gap-2">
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
