import { useCallback, useEffect, useState } from 'react';
import client, { downloadProfitRoiCsv } from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

const PRESETS = [
  { id: 'TODAY', label: 'Today' },
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'CUSTOM', label: 'Custom Date Range' },
];

export default function AdminProfitBreakdownSection({ mode = 'vendor', onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const today = new Date().toISOString().slice(0, 10);
  const [preset, setPreset] = useState('TODAY');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  const fetchBreakdown = useCallback(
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
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load profit breakdown') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [preset, fromDate, toDate, onBanner]
  );

  useEffect(() => {
    fetchBreakdown();
  }, [fetchBreakdown]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      fetchBreakdown(null, !refreshEvent.manual);
    }
  }, [refreshEvent, fetchBreakdown]);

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
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export CSV') });
    } finally {
      setExporting(false);
    }
  }

  const operators = data?.operators || [];
  const vendors = data?.vendors || [];
  const summary = data?.summary || {};

  const heading =
    mode === 'vendor'
      ? 'Profit — Vendor Wise'
      : mode === 'operator'
      ? 'Profit — Operator Wise'
      : 'Recharge-Comm Operator Wise';

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{heading}</h2>
            <p className="text-xs text-slate-500">
              Range: {data?.fromDate || fromDate} to {data?.toDate || toDate}
            </p>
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

        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setPreset(p.id);
                if (p.id !== 'CUSTOM') fetchBreakdown({ preset: p.id });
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

        {preset === 'CUSTOM' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchBreakdown({ preset: 'CUSTOM', fromDate, toDate });
            }}
            className="flex flex-wrap items-end gap-3 pt-1"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Apply
            </button>
          </form>
        )}
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading breakdown...</div>
        ) : mode === 'vendor' ? (
          vendors.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No vendor transactions in this period.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Txn Count</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Turnover</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">
                      Vendor Margin
                    </th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">
                      Retailer Comm
                    </th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">
                      Net Profit
                    </th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">
                      Success Rate
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {vendors.map((v) => (
                    <tr key={v.vendor_name} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-900">{v.vendor_name}</td>
                      <td className="px-4 py-3 text-right text-slate-700">
                        {v.txn_count} / {v.total_count}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-800">
                        {formatINR(v.turnover)}
                      </td>
                      <td className="px-4 py-3 text-right text-indigo-700">
                        {formatINR(v.vendor_margin)}
                      </td>
                      <td className="px-4 py-3 text-right text-amber-700">
                        {formatINR(v.retailer_comm)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-bold ${
                          v.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatINR(v.net_profit)}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">{v.success_rate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : operators.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No operator transactions in this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    {mode === 'recharge-comm' ? 'Recharge Count' : 'Txn Count'}
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    {mode === 'recharge-comm' ? 'Total Recharge Amount' : 'Turnover'}
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    {mode === 'recharge-comm' ? 'Comm Received (Vendor)' : 'Vendor Margin'}
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    {mode === 'recharge-comm' ? 'Comm Paid (Retailer)' : 'Retailer Comm'}
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Net Profit</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    {mode === 'recharge-comm' ? 'Success Rate' : 'Margin %'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {operators.map((o) => (
                  <tr key={o.operator} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold text-slate-900">{o.operator}</td>
                    <td className="px-4 py-3 text-right text-slate-700">
                      {o.txn_count} / {o.total_count}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-800">{formatINR(o.turnover)}</td>
                    <td className="px-4 py-3 text-right text-indigo-700">
                      {formatINR(o.vendor_margin)}
                    </td>
                    <td className="px-4 py-3 text-right text-amber-700">
                      {formatINR(o.retailer_comm)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-bold ${
                        o.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatINR(o.net_profit)}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700">
                      {mode === 'recharge-comm' ? `${o.success_rate}%` : `${o.margin_percent}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                <tr>
                  <td className="px-4 py-3">TOTAL</td>
                  <td className="px-4 py-3 text-right">{summary.success_count ?? 0}</td>
                  <td className="px-4 py-3 text-right">{formatINR(summary.total_turnover)}</td>
                  <td className="px-4 py-3 text-right text-indigo-700">
                    {formatINR(summary.total_vendor_margin)}
                  </td>
                  <td className="px-4 py-3 text-right text-amber-700">
                    {formatINR(summary.total_retailer_commission)}
                  </td>
                  <td
                    className={`px-4 py-3 text-right ${
                      Number(summary.net_profit || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {formatINR(summary.net_profit)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {mode === 'recharge-comm'
                      ? `${summary.success_rate_percent ?? 0}%`
                      : `${summary.net_margin_percent ?? 0}%`}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
