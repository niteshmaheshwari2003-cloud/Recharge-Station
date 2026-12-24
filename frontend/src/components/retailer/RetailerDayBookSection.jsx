import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

function getTodayStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export default function RetailerDayBookSection({ onBanner }) {
  const today = getTodayStr();
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState({
    opening_balance: 0,
    total_wallet_loaded: 0,
    total_recharge_sales: 0,
    total_refunds: 0,
    total_commission_earned: 0,
    closing_balance: 0,
    success_count: 0,
    pending_count: 0,
    failed_count: 0,
  });
  const [dailyRows, setDailyRows] = useState([]);

  const fetchDayBook = useCallback(
    async (fromVal, toVal) => {
      setLoading(true);
      try {
        const { data } = await client.get('/retailer/reports/daybook', {
          params: { date_from: fromVal, date_to: toVal },
        });
        if (data.summary) setSummary(data.summary);
        setDailyRows(data.daily_rows || []);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load daybook') });
      } finally {
        setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    fetchDayBook(dateFrom, dateTo);
  }, [fetchDayBook, dateFrom, dateTo]);

  function applyPreset(daysBack) {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - daysBack);
    const fmt = (d) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d);
    setDateFrom(fmt(start));
    setDateTo(fmt(end));
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => applyPreset(0)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => applyPreset(6)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Last 7 Days
          </button>
          <button
            type="button"
            onClick={() => applyPreset(29)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Last 30 Days
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-slate-500">Opening Balance</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {formatINR(summary.opening_balance)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-sky-700">Total Wallet Loaded</div>
          <div className="mt-1 text-lg font-bold text-sky-700">
            {formatINR(summary.total_wallet_loaded)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">
            Recharge Sales (Success)
          </div>
          <div className="mt-1 text-lg font-bold text-indigo-700">
            {formatINR(summary.total_recharge_sales)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-700">Total Refunds</div>
          <div className="mt-1 text-lg font-bold text-amber-700">
            {formatINR(summary.total_refunds)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Commission Earned
          </div>
          <div className="mt-1 text-lg font-bold text-emerald-700">
            {formatINR(summary.total_commission_earned)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-slate-700">Closing Balance</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {formatINR(summary.closing_balance)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-center justify-between">
          <span className="text-xs font-bold text-emerald-800 uppercase">Success Count</span>
          <span className="text-lg font-bold text-emerald-900">{summary.success_count}</span>
        </div>
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-center justify-between">
          <span className="text-xs font-bold text-amber-800 uppercase">Pending Count</span>
          <span className="text-lg font-bold text-amber-900">{summary.pending_count}</span>
        </div>
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 flex items-center justify-between">
          <span className="text-xs font-bold text-rose-800 uppercase">Failed Count</span>
          <span className="text-lg font-bold text-rose-900">{summary.failed_count}</span>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Daily Breakdown</h3>
          <span className="text-xs text-slate-500">{dailyRows.length} day(s)</span>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading daybook...</div>
        ) : dailyRows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No transactions or wallet activity recorded in this date range.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Opening Bal</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Wallet Load</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Recharge Sales
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Refunds</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Commission</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Closing Bal</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">S / P / F</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {dailyRows.map((d) => (
                  <tr key={d.date} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">
                      {d.date}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-600">
                      {formatINR(d.opening_balance)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-sky-700">
                      {formatINR(d.wallet_loaded)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-indigo-700">
                      {formatINR(d.recharge_sales)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-amber-700">
                      {formatINR(d.refunds)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-emerald-700">
                      {formatINR(d.commission_earned)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-slate-900">
                      {formatINR(d.closing_balance)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                      <span className="text-emerald-700 font-bold">{d.success_count}</span> /{' '}
                      <span className="text-amber-700 font-bold">{d.pending_count}</span> /{' '}
                      <span className="text-rose-700 font-bold">{d.failed_count}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
