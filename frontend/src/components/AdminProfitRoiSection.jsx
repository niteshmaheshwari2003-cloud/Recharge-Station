import { useCallback, useEffect, useState } from 'react';
import client, { downloadProfitRoiCsv } from '../api/client';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import AutoRefreshControl from './AutoRefreshControl';
import { formatINR, getApiErrorMessage } from '../utils/formatters';

const PRESETS = [
  { id: 'TODAY', label: 'Today' },
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'CUSTOM', label: 'Custom Date Range' },
];

export default function AdminProfitRoiSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const today = new Date().toISOString().slice(0, 10);
  const [preset, setPreset] = useState('TODAY');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  const fetchAnalytics = useCallback(
    async (overrides = null, silent = false) => {
      if (!silent) setLoading(true);
      const effectivePreset = overrides?.preset ?? preset;
      const effectiveFrom = overrides?.fromDate ?? fromDate;
      const effectiveTo = overrides?.toDate ?? toDate;
      try {
        const params = { preset: effectivePreset };
        if (effectivePreset === 'CUSTOM') {
          params.fromDate = effectiveFrom;
          params.toDate = effectiveTo;
        }
        const res = await client.get('/admin/analytics/profit-roi', { params });
        setData(res.data);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load Profit & ROI analytics') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [preset, fromDate, toDate, onBanner]
  );

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      fetchAnalytics(null, !refreshEvent.manual);
    }
  }, [refreshEvent, fetchAnalytics]);

  async function handleExport() {
    setExporting(true);
    try {
      const params = { preset };
      if (preset === 'CUSTOM') {
        params.fromDate = fromDate;
        params.toDate = toDate;
      }
      await downloadProfitRoiCsv(params);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export Profit & ROI CSV') });
    } finally {
      setExporting(false);
    }
  }

  const summary = data?.summary || {};
  const operators = data?.operators || [];
  const vendors = data?.vendors || [];
  const topRetailers = data?.top_retailers || [];
  const trend = data?.daily_trend || [];

  const maxTurnover = Math.max(
    1,
    ...trend.map((d) => Math.max(Number(d.turnover || 0), Math.abs(Number(d.net_profit || 0))))
  );
  const netProfitPositive = Number(summary.net_profit || 0) >= 0;

  return (
    <div className="space-y-6">
      {/* Date Filter Bar */}
      <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPreset(p.id);
                  if (p.id !== 'CUSTOM') {
                    fetchAnalytics({ preset: p.id });
                  }
                }}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                  preset === p.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AutoRefreshControl refreshing={loading} />
            <button
              type="button"
              disabled={exporting}
              onClick={handleExport}
              className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {exporting ? 'Exporting...' : 'Export CSV'}
            </button>
          </div>
        </div>

        {preset === 'CUSTOM' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchAnalytics({ preset: 'CUSTOM', fromDate, toDate });
            }}
            className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
              <input
                type="date"
                required
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
              <input
                type="date"
                required
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Apply Range
            </button>
          </form>
        )}

        {data && (
          <div className="text-xs text-slate-500">
            Showing metrics for{' '}
            <span className="font-semibold text-slate-700">
              {data.fromDate} to {data.toDate}
            </span>{' '}
            ({summary.success_count || 0} SUCCESS, {summary.failed_count || 0} FAILED,{' '}
            {summary.pending_count || 0} PENDING/PROCESSING).
          </div>
        )}
      </div>

      {loading && !data ? (
        <div className="rounded-xl bg-white p-10 border border-slate-200 text-center text-sm text-slate-500">
          Loading Profit & ROI analytics...
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
            <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
              <div className="text-[11px] font-semibold uppercase text-slate-500">
                Total Turnover
              </div>
              <div className="mt-1.5 text-xl font-bold text-slate-900">
                {formatINR(summary.total_turnover || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {summary.success_count || 0} successful txn(s)
              </div>
            </div>

            <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
              <div className="text-[11px] font-semibold uppercase text-slate-500">
                Vendor Margin Earned
              </div>
              <div className="mt-1.5 text-xl font-bold text-indigo-700">
                {formatINR(summary.total_vendor_margin || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Gross upstream margin</div>
            </div>

            <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
              <div className="text-[11px] font-semibold uppercase text-slate-500">
                Retailer Comm Paid
              </div>
              <div className="mt-1.5 text-xl font-bold text-amber-700">
                {formatINR(summary.total_retailer_commission || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Downstream payout</div>
            </div>

            <div
              className={`rounded-xl p-4 border shadow-sm ${
                netProfitPositive
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-rose-50 border-rose-200'
              }`}
            >
              <div
                className={`text-[11px] font-semibold uppercase ${
                  netProfitPositive ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                Net Profit
              </div>
              <div
                className={`mt-1.5 text-xl font-bold ${
                  netProfitPositive ? 'text-emerald-800' : 'text-rose-800'
                }`}
              >
                {formatINR(summary.net_profit || 0)}
              </div>
              <div
                className={`mt-1 text-[11px] font-semibold ${
                  netProfitPositive ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                Vendor Margin − Comm
              </div>
            </div>

            <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
              <div className="text-[11px] font-semibold uppercase text-slate-500">
                Net Margin & Success Rate
              </div>
              <div className="mt-1.5 text-xl font-bold text-slate-900">
                {Number(summary.net_margin_percent || 0).toFixed(2)}%
              </div>
              <div className="mt-1 text-[11px] text-emerald-700 font-semibold">
                Success Rate: {Number(summary.success_rate_percent || 0).toFixed(1)}%
              </div>
            </div>

            <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
              <div className="text-[11px] font-semibold uppercase text-slate-500">
                Pending Volume
              </div>
              <div className="mt-1.5 text-xl font-bold text-amber-600">
                {formatINR(summary.pending_volume || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {summary.pending_count || 0} stuck / in-flight
              </div>
            </div>
          </div>

          {/* Turnover vs Net Profit Trend Chart */}
          <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Turnover vs Net Profit Trend
                </h2>
                <p className="text-xs text-slate-500">
                  Daily successful recharge turnover and net profit ({trend.length} day window)
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500 inline-block" />
                  Turnover
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500 inline-block" />
                  Net Profit (+)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-500 inline-block" />
                  Net Loss (−)
                </span>
              </div>
            </div>

            {trend.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">No trend data available.</div>
            ) : (
              <div className="overflow-x-auto pt-2">
                <div className="min-w-[540px] flex items-end justify-between gap-2 h-52 border-b border-slate-200 pb-2 px-1">
                  {trend.map((pt) => {
                    const turnoverH = Math.max(
                      pt.turnover > 0 ? 6 : 2,
                      Math.round((Number(pt.turnover || 0) / maxTurnover) * 160)
                    );
                    const profitVal = Number(pt.net_profit || 0);
                    const profitH = Math.max(
                      profitVal !== 0 ? 6 : 2,
                      Math.round((Math.abs(profitVal) / maxTurnover) * 160)
                    );
                    return (
                      <div
                        key={pt.date}
                        className="flex-1 flex flex-col items-center justify-end gap-1 group"
                        title={`${pt.date} | Turnover: ${formatINR(pt.turnover)} | Net Profit: ${formatINR(
                          profitVal
                        )}`}
                      >
                        <div className="text-[10px] font-semibold text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                          {formatINR(pt.turnover)} / {formatINR(profitVal)}
                        </div>
                        <div className="flex items-end gap-1 h-40">
                          <div
                            style={{ height: `${turnoverH}px` }}
                            className="w-4 rounded-t bg-indigo-500 transition-all"
                          />
                          <div
                            style={{ height: `${profitH}px` }}
                            className={`w-4 rounded-t transition-all ${
                              profitVal >= 0 ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                        </div>
                        <div className="text-[10px] font-mono text-slate-600">{pt.date.slice(5)}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Operator-wise & Vendor-wise Tables */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">Operator-wise Profit</h2>
              </div>
              {operators.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">No transactions found.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2.5 text-left font-semibold text-slate-600">
                          Operator
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Txns
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Turnover
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Vendor Margin
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Ret. Comm
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Net Profit
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Margin %
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {operators.map((o) => (
                        <tr key={o.operator} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5 font-bold text-slate-900">{o.operator}</td>
                          <td className="px-3 py-2.5 text-right text-slate-600">
                            {o.txn_count}/{o.total_count}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                            {formatINR(o.turnover)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-indigo-700">
                            {formatINR(o.vendor_margin)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-amber-700">
                            {formatINR(o.retailer_comm)}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-bold ${
                              o.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {formatINR(o.net_profit)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                            {Number(o.margin_percent).toFixed(2)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">Vendor-wise Profit</h2>
              </div>
              {vendors.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">No transactions found.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2.5 text-left font-semibold text-slate-600">
                          Vendor
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Txns
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Turnover
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Vendor Margin
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Net Profit
                        </th>
                        <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                          Success %
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {vendors.map((v) => (
                        <tr key={`${v.vendor_id ?? 'none'}-${v.vendor_name}`} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5 font-bold text-slate-900">{v.vendor_name}</td>
                          <td className="px-3 py-2.5 text-right text-slate-600">
                            {v.txn_count}/{v.total_count}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                            {formatINR(v.turnover)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-indigo-700">
                            {formatINR(v.vendor_margin)}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-bold ${
                              v.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {formatINR(v.net_profit)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-700">
                            {Number(v.success_rate).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Top 10 Retailers Table */}
          <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">
                Top 10 Retailers by Turnover & Net Profit
              </h2>
            </div>
            {topRetailers.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">No retailer activity yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">#</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">Retailer</th>
                      <th className="px-4 py-3 text-right font-semibold text-slate-600">
                        Success Txns
                      </th>
                      <th className="px-4 py-3 text-right font-semibold text-slate-600">
                        Turnover
                      </th>
                      <th className="px-4 py-3 text-right font-semibold text-slate-600">
                        Commission Paid
                      </th>
                      <th className="px-4 py-3 text-right font-semibold text-slate-600">
                        Net Profit Generated
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {topRetailers.map((u, idx) => (
                      <tr key={u.user_id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-bold text-slate-500">#{idx + 1}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">
                            {u.user_name || `User #${u.user_id}`}
                          </div>
                          {u.user_email && (
                            <div className="text-xs text-slate-500">{u.user_email}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">
                          {u.txn_count} / {u.total_count}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-slate-900">
                          {formatINR(u.turnover)}
                        </td>
                        <td className="px-4 py-3 text-right text-amber-700 font-semibold">
                          {formatINR(u.retailer_comm)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-bold ${
                            u.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatINR(u.net_profit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
