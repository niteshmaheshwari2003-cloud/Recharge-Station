import { useCallback, useEffect, useState } from 'react';
import client, { downloadAdminReportCsv } from '../../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../../socket';
import StatusBadge from '../StatusBadge';
import LivePollToggle from '../LivePollToggle';
import { useSilentTransactionPolling } from '../../hooks/useSilentTransactionPolling';
import { OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

const INITIAL_FILTERS = {
  date_from: '',
  date_to: '',
  company_id: 'ALL',
  user_id: 'ALL',
  vendor_id: 'ALL',
  operator: 'ALL',
  status: 'ALL',
  mobile: '',
  txn_id: '',
  pending_over_5m: false,
};

export default function AdminMasterTransactionsReportSection({
  users = [],
  vendors = [],
  initialTxnId = '',
  onBanner,
}) {
  const resolvedInit = { ...INITIAL_FILTERS, txn_id: initialTxnId || '' };
  const [draft, setDraft] = useState(resolvedInit);
  const [applied, setApplied] = useState(resolvedInit);
  const [companies, setCompanies] = useState([]);
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({
    total_count: 0,
    success_volume: 0,
    pending_volume: 0,
    stuck_pending_5m_count: 0,
  });
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const nextInit = { ...INITIAL_FILTERS, txn_id: initialTxnId || '' };
    setDraft(nextInit);
    setApplied(nextInit);
    setPage(1);
  }, [initialTxnId]);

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
    if (f.user_id && f.user_id !== 'ALL') params.user_id = f.user_id;
    if (f.vendor_id && f.vendor_id !== 'ALL') params.vendor_id = f.vendor_id;
    if (f.operator && f.operator !== 'ALL') params.operator = f.operator;
    if (f.status && f.status !== 'ALL') params.status = f.status;
    if (f.mobile.trim()) params.mobile = f.mobile.trim();
    if (f.txn_id.trim()) params.txn_id = f.txn_id.trim();
    if (f.pending_over_5m) params.pending_over_5m = '1';
    return params;
  }, []);

  const fetchReport = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/reports/transactions', {
          params: buildParams(applied, page, limit),
        });
        setTransactions(data.transactions || []);
        setTotal(Number(data.total || 0));
        if (data.summary) setSummary(data.summary);
      } catch (err) {
        if (!silent) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load transactions') });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [applied, page, limit, buildParams, onBanner]
  );

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  const hasPendingRows = transactions.some(
    (t) => t.status === 'PENDING' || t.status === 'ACCEPTED'
  );
  const fetchSilent = useCallback(() => fetchReport(true), [fetchReport]);
  const {
    livePollingEnabled,
    setLivePollingEnabled,
    isActivelyPolling,
  } = useSilentTransactionPolling({
    fetchSilent,
    hasPendingRows,
    alwaysPoll: false,
    intervalMs: 10000,
  });

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleRechargeUpdated = (payload) => {
      if (!payload?.txn_id) return;
      setTransactions((prev) => mergeTransactionSocketUpdate(prev, payload));
    };

    sock.on('recharge:updated', handleRechargeUpdated);
    return () => {
      sock.off('recharge:updated', handleRechargeUpdated);
    };
  }, []);

  function handleSearch(e) {
    e.preventDefault();
    setPage(1);
    setApplied({ ...draft });
  }

  function handleReset() {
    setDraft(INITIAL_FILTERS);
    setApplied(INITIAL_FILTERS);
    setPage(1);
  }

  function handleToggleStuck() {
    const nextVal = !draft.pending_over_5m;
    const updated = { ...draft, pending_over_5m: nextVal };
    setDraft(updated);
    setApplied(updated);
    setPage(1);
  }

  async function handleExport() {
    setExporting(true);
    try {
      const params = buildParams(applied, 1, limit);
      delete params.page;
      delete params.limit;
      await downloadAdminReportCsv('transactions', params, 'admin-all-transactions.csv');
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
          <div className="text-[11px] font-bold uppercase text-slate-500">Matched Txns</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{summary.total_count}</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Success Volume</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatINR(summary.success_volume)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-700">Pending Volume</div>
          <div className="mt-1 text-xl font-bold text-amber-700">
            {formatINR(summary.pending_volume)}
          </div>
        </div>
        <div className="rounded-xl bg-rose-50 p-4 border border-rose-200 shadow-sm flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase text-rose-700">
              Stuck Pending &gt; 5 mins
            </div>
            <div className="mt-1 text-xl font-bold text-rose-900">
              {summary.stuck_pending_5m_count}
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleStuck}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              draft.pending_over_5m
                ? 'bg-rose-700 text-white'
                : 'bg-white border border-rose-300 text-rose-800 hover:bg-rose-100'
            }`}
          >
            {draft.pending_over_5m ? 'Showing >5m' : 'Filter >5m'}
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSearch}
        className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm space-y-3"
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={draft.date_from}
              onChange={(e) => setDraft((d) => ({ ...d, date_from: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={draft.date_to}
              onChange={(e) => setDraft((d) => ({ ...d, date_to: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Company ID</label>
            <select
              value={draft.company_id}
              onChange={(e) => setDraft((d) => ({ ...d, company_id: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            >
              <option value="ALL">All</option>
              {companies.map((c) => (
                <option key={c.company_id} value={String(c.company_id)}>
                  #{c.company_id}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Retailer</label>
            <select
              value={draft.user_id}
              onChange={(e) => setDraft((d) => ({ ...d, user_id: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            >
              <option value="ALL">All Retailers</option>
              {users.map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor</label>
            <select
              value={draft.vendor_id}
              onChange={(e) => setDraft((d) => ({ ...d, vendor_id: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            >
              <option value="ALL">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={String(v.id)}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
            <select
              value={draft.operator}
              onChange={(e) => setDraft((d) => ({ ...d, operator: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            >
              <option value="ALL">All</option>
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
              value={draft.status}
              onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            >
              <option value="ALL">All</option>
              <option value="SUCCESS">SUCCESS</option>
              <option value="PENDING">PENDING</option>
              <option value="FAILED">FAILED</option>
              <option value="ACCEPTED">ACCEPTED</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Mobile / Txn ID
            </label>
            <div className="flex gap-1">
              <input
                type="text"
                value={draft.mobile}
                onChange={(e) => setDraft((d) => ({ ...d, mobile: e.target.value }))}
                placeholder="Mobile"
                className="w-1/2 rounded-lg border border-slate-300 px-2 py-2 text-xs"
              />
              <input
                type="text"
                value={draft.txn_id}
                onChange={(e) => setDraft((d) => ({ ...d, txn_id: e.target.value }))}
                placeholder="TxnId"
                className="w-1/2 rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-rose-800 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.pending_over_5m}
              onChange={handleToggleStuck}
              className="h-4 w-4 rounded border-rose-300 text-rose-600"
            />
            <span>Show only Pending &gt; 5 mins</span>
          </label>
          <div className="flex flex-wrap gap-2">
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
              {exporting ? '...' : 'Export CSV'}
            </button>
          </div>
        </div>
      </form>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            All Transactions & Stuck Pending Report
          </h2>
          <div className="flex items-center gap-3">
            <LivePollToggle
              enabled={livePollingEnabled}
              activelyPolling={isActivelyPolling}
              intervalSeconds={8}
              onToggle={() => setLivePollingEnabled((prev) => !prev)}
            />
            <span className="text-xs text-slate-500">{total} transaction(s)</span>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading transactions...</div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No transactions matching filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Txn ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Retailer</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Mobile</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Amount (₹)</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Op Ref ID</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Profit (₹)</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Req Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {transactions.map((t) => (
                  <tr
                    key={t.txn_id}
                    className={
                      (t.status === 'PENDING' || t.status === 'ACCEPTED') && t.age_minutes >= 5
                        ? 'bg-amber-50/70 hover:bg-amber-50'
                        : 'hover:bg-slate-50'
                    }
                  >
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {t.our_txn_id || t.txn_id}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-semibold text-slate-800">{t.user_name}</div>
                      <div className="text-[10px] text-slate-500">Co #{t.company_id}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      {t.vendor_name || '-'}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      {t.mobile}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                      {t.operator}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(t.amount)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={t.status} />
                        {(t.status === 'PENDING' || t.status === 'ACCEPTED') && t.age_minutes >= 5 && (
                          <span className="rounded bg-amber-200 px-1.5 py-0.2 text-[10px] font-bold text-amber-900">
                            {t.age_minutes}m
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {t.op_txn_id || t.op_ref_id || '-'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-emerald-700 whitespace-nowrap">
                      {formatINR(t.profit)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                      {formatDateTime(t.req_time || t.created_at)}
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
