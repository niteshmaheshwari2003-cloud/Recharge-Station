import { useCallback, useEffect, useState } from 'react';
import client, { downloadAdminReportCsv } from '../../api/client';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function AdminRetailerSalesReportSection({ onBanner }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [companyId, setCompanyId] = useState('ALL');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('highest_sales');
  const [companies, setCompanies] = useState([]);
  const [applied, setApplied] = useState({
    date_from: '',
    date_to: '',
    company_id: 'ALL',
    search: '',
    sort_by: 'highest_sales',
  });
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({
    total_retailers: 0,
    total_wallet_balance: 0,
    total_wallet_loaded: 0,
    total_success_volume: 0,
    total_pending_volume: 0,
    total_failed_volume: 0,
    total_commission_earned: 0,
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
    const params = { page: p, limit: l, sort_by: f.sort_by || 'highest_sales' };
    if (f.date_from) params.date_from = f.date_from;
    if (f.date_to) params.date_to = f.date_to;
    if (f.company_id && f.company_id !== 'ALL') params.company_id = f.company_id;
    if (f.search.trim()) params.search = f.search.trim();
    return params;
  }, []);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/reports/retailer-sales', {
        params: buildParams(applied, page, limit),
      });
      setRows(data.rows || []);
      setTotal(Number(data.total || 0));
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load Retailer Sales') });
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
    setApplied({
      date_from: dateFrom,
      date_to: dateTo,
      company_id: companyId,
      search,
      sort_by: sortBy,
    });
  }

  function handleReset() {
    setDateFrom('');
    setDateTo('');
    setCompanyId('ALL');
    setSearch('');
    setSortBy('highest_sales');
    setPage(1);
    setApplied({
      date_from: '',
      date_to: '',
      company_id: 'ALL',
      search: '',
      sort_by: 'highest_sales',
    });
  }

  async function handleExport() {
    setExporting(true);
    try {
      const params = buildParams(applied, 1, limit);
      delete params.page;
      delete params.limit;
      await downloadAdminReportCsv('retailer-sales', params, 'retailer-sales-report.csv');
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
          <div className="text-[11px] font-bold uppercase text-slate-500">Total Retailers</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{summary.total_retailers}</div>
          <div className="text-xs text-slate-500">
            Float: {formatINR(summary.total_wallet_balance)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-sky-700">Total Wallet Loaded</div>
          <div className="mt-1 text-xl font-bold text-sky-700">
            {formatINR(summary.total_wallet_loaded)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Success Recharge Volume
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatINR(summary.total_success_volume)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">Commission Paid</div>
          <div className="mt-1 text-xl font-bold text-indigo-700">
            {formatINR(summary.total_commission_earned)}
          </div>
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
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Search Retailer
          </label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, shop, email, mobile"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Sort By</label>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="highest_sales">Highest Sales</option>
            <option value="lowest_balance">Lowest Wallet Balance</option>
            <option value="highest_commission">Highest Commission</option>
            <option value="lowest_success_rate">Lowest Success Rate</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Search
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
          <h2 className="text-sm font-bold text-slate-900">
            Retailer-wise Sales & Performance Report
          </h2>
          <span className="text-xs text-slate-500">{total} retailer(s)</span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading retailer sales...</div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No retailers found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">
                    Retailer Name / Shop
                  </th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">
                    Email / Mobile
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Wallet Bal (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Wallet Loaded (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Success Vol (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Pending Vol (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Failed Vol (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Commission (₹)
                  </th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">
                    Success Rate (%)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((r) => (
                  <tr key={r.user_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{r.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {r.company_name || `Company #${r.company_id}`}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="text-slate-700">{r.email || '-'}</div>
                      <div className="text-[11px] text-slate-500">{r.phone || '-'}</div>
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${
                        r.wallet_balance < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {formatINR(r.wallet_balance)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-sky-700 whitespace-nowrap">
                      {formatINR(r.total_wallet_loaded)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-emerald-700 whitespace-nowrap">
                      {formatINR(r.success_volume)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-amber-700 whitespace-nowrap">
                      {formatINR(r.pending_volume)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-rose-700 whitespace-nowrap">
                      {formatINR(r.failed_volume)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-indigo-700 whitespace-nowrap">
                      {formatINR(r.commission_earned)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {Number(r.success_rate_percent).toFixed(2)}%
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
