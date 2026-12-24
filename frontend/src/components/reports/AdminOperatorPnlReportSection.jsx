import { useCallback, useEffect, useState } from 'react';
import client, { downloadAdminReportCsv } from '../../api/client';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function AdminOperatorPnlReportSection({ onBanner }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [companyId, setCompanyId] = useState('ALL');
  const [companies, setCompanies] = useState([]);
  const [applied, setApplied] = useState({ date_from: '', date_to: '', company_id: 'ALL' });
  const [page, setPage] = useState(1);
  const [limit] = useState(50);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({
    total_txns: 0,
    success_count: 0,
    total_volume: 0,
    total_vendor_commission: 0,
    total_retailer_commission: 0,
    net_profit: 0,
    avg_margin_percent: 0,
  });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    client
      .get('/admin/reports/meta')
      .then(({ data }) => setCompanies(data.companies || []))
      .catch(() => {});
  }, []);

  const buildParams = useCallback((f, p, l) => {
    const params = { page: p, limit: l };
    if (f.date_from) params.date_from = f.date_from;
    if (f.date_to) params.date_to = f.date_to;
    if (f.company_id && f.company_id !== 'ALL') params.company_id = f.company_id;
    return params;
  }, []);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/reports/operator-pnl', {
        params: buildParams(applied, page, limit),
      });
      setRows(data.rows || []);
      setTotal(Number(data.total || 0));
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load Operator P&L') });
    } finally {
      setLoading(false);
    }
  }, [applied, page, limit, buildParams, onBanner]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  function handleSearch(e) {
    e.preventDefault();
    setPage(1);
    setApplied({ date_from: dateFrom, date_to: dateTo, company_id: companyId });
  }

  function handleReset() {
    setDateFrom('');
    setDateTo('');
    setCompanyId('ALL');
    setPage(1);
    setApplied({ date_from: '', date_to: '', company_id: 'ALL' });
  }

  async function handleExport() {
    setExporting(true);
    try {
      const params = buildParams(applied, 1, limit);
      delete params.page;
      delete params.limit;
      await downloadAdminReportCsv('operator-pnl', params, 'operator-pnl-report.csv');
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
          <div className="text-[11px] font-bold uppercase text-slate-500">Total Success Volume</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_volume)}
          </div>
          <div className="text-xs text-slate-500">
            {summary.success_count} / {summary.total_txns} txns
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">
            Total Vendor Commission
          </div>
          <div className="mt-1 text-xl font-bold text-indigo-700">
            {formatINR(summary.total_vendor_commission)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-700">
            Total Retailer Commission
          </div>
          <div className="mt-1 text-xl font-bold text-amber-700">
            {formatINR(summary.total_retailer_commission)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Net Profit</div>
          <div
            className={`mt-1 text-xl font-bold ${
              Number(summary.net_profit) >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatINR(summary.net_profit)}
          </div>
          <div className="text-xs text-slate-500">
            Avg Margin: {Number(summary.avg_margin_percent || 0).toFixed(2)}%
          </div>
        </div>
      </div>

      <form
        onSubmit={handleSearch}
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
            Apply Filter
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
          <h2 className="text-sm font-bold text-slate-900">Operator-wise Profit & Loss Report</h2>
          <span className="text-xs text-slate-500">{total} operator(s)</span>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading Operator P&L...</div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No operator data found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Total Txns</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Success Count</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Success Volume (₹)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Vendor Margin Earned (₹)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Retailer Comm Paid (₹)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Net Profit (₹)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Avg Margin (%)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((r) => (
                  <tr key={r.operator} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-bold text-slate-900">{r.operator}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{r.total_txns}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">
                      {r.success_count}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                      {formatINR(r.success_volume)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-indigo-700">
                      {formatINR(r.vendor_margin_earned)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-amber-700">
                      {formatINR(r.retailer_comm_paid)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        Number(r.net_profit) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatINR(r.net_profit)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                      {Number(r.avg_margin_percent).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-100 font-bold text-slate-900">
                <tr>
                  <td className="px-4 py-3">TOTAL</td>
                  <td className="px-4 py-3 text-right">{summary.total_txns}</td>
                  <td className="px-4 py-3 text-right">{summary.success_count}</td>
                  <td className="px-4 py-3 text-right">{formatINR(summary.total_volume)}</td>
                  <td className="px-4 py-3 text-right text-indigo-800">
                    {formatINR(summary.total_vendor_commission)}
                  </td>
                  <td className="px-4 py-3 text-right text-amber-800">
                    {formatINR(summary.total_retailer_commission)}
                  </td>
                  <td className="px-4 py-3 text-right text-emerald-800">
                    {formatINR(summary.net_profit)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {Number(summary.avg_margin_percent || 0).toFixed(2)}%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {totalPages > 1 && (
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
        )}
      </div>
    </div>
  );
}
