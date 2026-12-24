import { useCallback, useEffect, useState } from 'react';
import client, { downloadAdminReportCsv } from '../../api/client';
import StatusBadge from '../StatusBadge';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function AdminVendorSummaryReportSection({ onBanner }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [lowThreshold, setLowThreshold] = useState('');
  const [applied, setApplied] = useState({ date_from: '', date_to: '', low_threshold: '' });
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({
    total_vendors: 0,
    active_vendors: 0,
    low_balance_vendors: 0,
    total_api_balance: 0,
    today_txns: 0,
    total_volume_routed: 0,
    total_vendor_commission: 0,
  });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const buildParams = useCallback((f) => {
    const params = {};
    if (f.date_from) params.date_from = f.date_from;
    if (f.date_to) params.date_to = f.date_to;
    if (f.low_threshold !== '') params.low_threshold = f.low_threshold;
    return params;
  }, []);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/reports/vendor-summary', {
        params: buildParams(applied),
      });
      setRows(data.rows || []);
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load Vendor Summary') });
    } finally {
      setLoading(false);
    }
  }, [applied, buildParams, onBanner]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  function handleApply(e) {
    e.preventDefault();
    setApplied({ date_from: dateFrom, date_to: dateTo, low_threshold: lowThreshold });
  }

  function handleReset() {
    setDateFrom('');
    setDateTo('');
    setLowThreshold('');
    setApplied({ date_from: '', date_to: '', low_threshold: '' });
  }

  async function handleExport() {
    setExporting(true);
    try {
      await downloadAdminReportCsv(
        'vendor-summary',
        buildParams(applied),
        'vendor-usage-summary.csv'
      );
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export CSV') });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-slate-500">
            Active / Total Vendors
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {summary.active_vendors} / {summary.total_vendors}
          </div>
          <div className="text-xs text-rose-600 font-semibold">
            {summary.low_balance_vendors} low-balance alert(s)
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-sky-700">Total API Balance</div>
          <div className="mt-1 text-xl font-bold text-sky-700">
            {formatINR(summary.total_api_balance)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">
            Total Volume Routed
          </div>
          <div className="mt-1 text-xl font-bold text-indigo-700">
            {formatINR(summary.total_volume_routed)}
          </div>
          <div className="text-xs text-slate-500">Today&apos;s Txns: {summary.today_txns}</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Total Vendor Commission
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatINR(summary.total_vendor_commission)}
          </div>
        </div>
      </div>

      <form
        onSubmit={handleApply}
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
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Low Balance Threshold Override (₹)
          </label>
          <input
            type="number"
            min="0"
            step="1"
            value={lowThreshold}
            onChange={(e) => setLowThreshold(e.target.value)}
            placeholder="Uses vendor low_bal_alert if empty"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Apply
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
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Vendor Balance & Usage Summary</h2>
          <span className="text-xs text-slate-500">{rows.length} vendor(s)</span>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading vendor summary...</div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No vendors configured.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Vendor Name</th>
                  <th className="px-3 py-3 text-center font-semibold text-slate-600">Priority</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Current API Bal (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Today&apos;s Txns
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Success</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Pending</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Failed</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Success Rate (%)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Volume Routed (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Vendor Comm (₹)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((v) => (
                  <tr
                    key={v.id}
                    className={
                      v.is_low_balance ? 'bg-rose-50/70 hover:bg-rose-50' : 'hover:bg-slate-50'
                    }
                  >
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{v.name}</div>
                      {v.is_low_balance && (
                        <span className="inline-flex mt-0.5 rounded bg-rose-600 px-1.5 py-0.2 text-[10px] font-bold uppercase text-white">
                          LOW BAL (&lt; {formatINR(v.low_bal_threshold)})
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-700">
                      P{v.priority}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={v.is_active ? 'ACTIVE' : 'PAUSED'} />
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${
                        v.is_low_balance ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {formatINR(v.current_api_balance)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-800">
                      {v.today_txns}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-emerald-700">
                      {v.success_count}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-amber-700">
                      {v.pending_count}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-rose-700">
                      {v.failed_count}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-800">
                      {Number(v.success_rate_percent).toFixed(2)}%
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-indigo-700 whitespace-nowrap">
                      {formatINR(v.total_volume_routed)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-emerald-700 whitespace-nowrap">
                      {formatINR(v.total_vendor_commission)}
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
