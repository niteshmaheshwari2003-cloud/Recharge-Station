import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { formatDateTime, getApiErrorMessage } from '../../utils/formatters';

export default function AdminSettingSmsLogsSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [filters, setFilters] = useState({
    search: '',
    status: 'ALL',
    date_from: '',
    date_to: '',
  });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const limit = 25;

  const fetchLogs = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = { page, limit };
        if (applied.search.trim()) params.search = applied.search.trim();
        if (applied.status && applied.status !== 'ALL') params.status = applied.status;
        if (applied.date_from) params.date_from = applied.date_from;
        if (applied.date_to) params.date_to = applied.date_to;
        const { data } = await client.get('/admin/settings/sms-logs', { params });
        setLogs(data.logs || []);
        setTotal(Number(data.total || 0));
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load SMS logs') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [applied, page, onBanner]
  );

  useEffect(() => {
    fetchLogs(false);
  }, [fetchLogs]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      fetchLogs(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchLogs]);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Sent SMS Logs (Sms List)</h2>
            <p className="text-xs text-slate-500">
              Audit trail of all dispatched OTP, alert, and test SMS messages.
            </p>
          </div>
          <AutoRefreshControl refreshing={loading} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setApplied({ ...filters });
          }}
          className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Search (Mobile / Message / Template / Provider)
            </label>
            <input
              type="text"
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              placeholder="9876543210 or OTP..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
            <select
              value={filters.status}
              onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">ALL</option>
              <option value="SENT">SENT</option>
              <option value="MOCK_SENT">MOCK_SENT</option>
              <option value="FAILED">FAILED</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={filters.date_from}
              onChange={(e) => setFilters((f) => ({ ...f, date_from: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex gap-2">
            <div className="flex-1">
              <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
              <input
                type="date"
                value={filters.date_to}
                onChange={(e) => setFilters((f) => ({ ...f, date_to: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="flex items-end gap-1">
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => {
                  const empty = { search: '', status: 'ALL', date_from: '', date_to: '' };
                  setFilters(empty);
                  setApplied(empty);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Reset
              </button>
            </div>
          </div>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading SMS logs...</div>
        ) : logs.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No SMS logs found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Mobile Number
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Message / Template
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Provider</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Response</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {logs.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                      {row.mobile}
                    </td>
                    <td className="px-4 py-3 text-slate-700 max-w-sm">
                      <div>{row.message}</div>
                      {row.template_id && (
                        <div className="text-[11px] font-mono text-slate-400">
                          Tpl: {row.template_id}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{row.provider}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          row.status === 'SENT'
                            ? 'bg-emerald-100 text-emerald-800'
                            : row.status === 'MOCK_SENT'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 max-w-xs truncate" title={row.response_text || ''}>
                      {row.response_text || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Total: <strong>{total}</strong> log(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <span>
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
