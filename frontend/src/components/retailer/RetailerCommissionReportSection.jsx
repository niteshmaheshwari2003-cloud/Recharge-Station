import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function RetailerCommissionReportSection({ onBanner }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [operator, setOperator] = useState('ALL');
  const [applied, setApplied] = useState({ date_from: '', date_to: '', operator: 'ALL' });
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [total, setTotal] = useState(0);
  const [slabs, setSlabs] = useState([]);
  const [history, setHistory] = useState([]);
  const [summary, setSummary] = useState({
    total_txns: 0,
    total_success_amount: 0,
    total_commission_earned: 0,
    avg_margin_percent: 0,
  });
  const [loading, setLoading] = useState(true);

  const fetchCommission = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, limit };
      if (applied.date_from) params.date_from = applied.date_from;
      if (applied.date_to) params.date_to = applied.date_to;
      if (applied.operator && applied.operator !== 'ALL') params.operator = applied.operator;
      const { data } = await client.get('/retailer/reports/commission', { params });
      setSlabs(data.slabs || []);
      setHistory(data.history || []);
      setTotal(Number(data.total || 0));
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load commission report') });
    } finally {
      setLoading(false);
    }
  }, [applied, page, limit, onBanner]);

  useEffect(() => {
    fetchCommission();
  }, [fetchCommission]);

  function handleFilter(e) {
    e.preventDefault();
    setPage(1);
    setApplied({ date_from: dateFrom, date_to: dateTo, operator });
  }

  function handleReset() {
    setDateFrom('');
    setDateTo('');
    setOperator('ALL');
    setPage(1);
    setApplied({ date_from: '', date_to: '', operator: 'ALL' });
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">My Commission Slab / Operator Rates</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Active commission margin percentage earned on each successful recharge.
            </p>
          </div>
          <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full px-3 py-1">
            {slabs.length} Operator Slab(s)
          </span>
        </div>

        {slabs.length === 0 ? (
          <div className="text-xs text-slate-500 py-4">No operator margin slabs configured.</div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
            {slabs.map((slab) => (
              <div
                key={slab.operator_code}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col justify-between"
              >
                <div className="text-xs font-bold text-slate-700">{slab.operator_code}</div>
                <div className="mt-1.5 text-2xl font-bold text-emerald-700">
                  {Number(slab.commission_percent).toFixed(2)}%
                </div>
                <div className="mt-1 text-[11px] text-slate-500">Margin on Success</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-slate-500">Success Volume</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_success_amount)}
          </div>
          <div className="text-xs text-slate-500">{summary.total_txns} txn(s)</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Total Commission Earned
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatINR(summary.total_commission_earned)}
          </div>
          <div className="text-xs text-slate-500">Credited to wallet</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">Average Margin %</div>
          <div className="mt-1 text-xl font-bold text-indigo-700">
            {Number(summary.avg_margin_percent || 0).toFixed(2)}%
          </div>
          <div className="text-xs text-slate-500">Effective rate</div>
        </div>
      </div>

      <form
        onSubmit={handleFilter}
        className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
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
          <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
          <select
            value={operator}
            onChange={(e) => setOperator(e.target.value)}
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
        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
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
        </div>
      </form>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Commission Earned History</h3>
          <span className="text-xs text-slate-500">{total} record(s)</span>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Loading commission history...
          </div>
        ) : history.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No commission history found for selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Txn ID</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Margin %</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Commission Earned (₹)
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {history.map((row) => (
                  <tr key={row.txn_id + row.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                      {row.txn_id}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-700">{row.operator}</td>
                    <td className="px-4 py-2.5 text-right text-slate-800">
                      {formatINR(row.amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-indigo-700 font-semibold">
                      {Number(row.margin_percent).toFixed(2)}%
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-emerald-700">
                      +{formatINR(row.commission_earned)}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                      {formatDateTime(row.date)}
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
