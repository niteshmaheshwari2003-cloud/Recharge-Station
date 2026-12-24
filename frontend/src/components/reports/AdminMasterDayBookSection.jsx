import { useCallback, useEffect, useState } from 'react';
import client, { downloadAdminReportCsv } from '../../api/client';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

function getTodayStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export default function AdminMasterDayBookSection({ onBanner }) {
  const today = getTodayStr();
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [companyId, setCompanyId] = useState('ALL');
  const [companies, setCompanies] = useState([]);
  const [applied, setApplied] = useState({ date_from: today, date_to: today, company_id: 'ALL' });
  const [summary, setSummary] = useState({
    opening_total_retailer_float: 0,
    total_wallet_loads_approved: 0,
    total_recharge_sales: 0,
    total_refunds: 0,
    total_retailer_commission_paid: 0,
    total_vendor_commission_earned: 0,
    net_platform_profit: 0,
    closing_total_retailer_float: 0,
    success_count: 0,
    pending_count: 0,
    failed_count: 0,
  });
  const [dailyRows, setDailyRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    client
      .get('/admin/reports/meta')
      .then(({ data }) => setCompanies(data.companies || []))
      .catch(() => {});
  }, []);

  const buildParams = useCallback((f) => {
    const params = { date_from: f.date_from, date_to: f.date_to };
    if (f.company_id && f.company_id !== 'ALL') params.company_id = f.company_id;
    return params;
  }, []);

  const fetchDayBook = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/reports/daybook', {
        params: buildParams(applied),
      });
      if (data.summary) setSummary(data.summary);
      setDailyRows(data.daily_rows || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load Master DayBook') });
    } finally {
      setLoading(false);
    }
  }, [applied, buildParams, onBanner]);

  useEffect(() => {
    fetchDayBook();
  }, [fetchDayBook]);

  function handleApply(e) {
    e.preventDefault();
    setApplied({ date_from: dateFrom, date_to: dateTo, company_id: companyId });
  }

  async function handleExport() {
    setExporting(true);
    try {
      await downloadAdminReportCsv('daybook', buildParams(applied), 'admin-master-daybook.csv');
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export CSV') });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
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
          <label className="block text-xs font-semibold text-slate-600 mb-1">Company ID</label>
          <select
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="ALL">All Companies</option>
            {companies.map((c) => (
              <option key={c.company_id} value={String(c.company_id)}>
                #{c.company_id} · {c.company_name}
              </option>
            ))}
          </select>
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
            disabled={exporting}
            onClick={handleExport}
            className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {exporting ? '...' : 'Export CSV'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-slate-500">
            Opening Total Retailer Float
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.opening_total_retailer_float)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-sky-700">
            Total Wallet Loads Approved
          </div>
          <div className="mt-1 text-xl font-bold text-sky-700">
            {formatINR(summary.total_wallet_loads_approved)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">
            Total Recharge Sales (Success)
          </div>
          <div className="mt-1 text-xl font-bold text-indigo-700">
            {formatINR(summary.total_recharge_sales)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-700">Total Refunds</div>
          <div className="mt-1 text-xl font-bold text-amber-700">
            {formatINR(summary.total_refunds)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-800">
            Retailer Comm Paid
          </div>
          <div className="mt-1 text-xl font-bold text-amber-800">
            {formatINR(summary.total_retailer_commission_paid)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-800">
            Vendor Comm Earned
          </div>
          <div className="mt-1 text-xl font-bold text-indigo-800">
            {formatINR(summary.total_vendor_commission_earned)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Net Platform Profit
          </div>
          <div
            className={`mt-1 text-xl font-bold ${
              Number(summary.net_platform_profit) >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatINR(summary.net_platform_profit)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-slate-700">
            Closing Total Retailer Float
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.closing_total_retailer_float)}
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Admin Master DayBook & Ledger</h2>
          <span className="text-xs text-slate-500">{dailyRows.length} day(s)</span>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading Master DayBook...</div>
        ) : dailyRows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No transactions or wallet loads recorded in this date range.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Wallet Loads</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Recharge Sales
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Refunds</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Retailer Comm
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Vendor Comm</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Net Profit</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">S / P / F</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {dailyRows.map((d) => (
                  <tr key={d.date} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{d.date}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-sky-700">
                      {formatINR(d.wallet_loads_approved)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-indigo-700">
                      {formatINR(d.recharge_sales)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-amber-700">
                      {formatINR(d.refunds)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-amber-800">
                      {formatINR(d.retailer_comm_paid)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-indigo-800">
                      {formatINR(d.vendor_comm_earned)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-bold ${
                        Number(d.net_platform_profit) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatINR(d.net_platform_profit)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">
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
