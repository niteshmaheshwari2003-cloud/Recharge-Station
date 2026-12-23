import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const LEDGER_TYPES = [
  'ALL',
  'COMMISSION',
  'FUND_LOAD',
  'CREDIT_GIVEN',
  'RECHARGE_DEBIT',
  'RECHARGE_REFUND',
  'RE_DEBIT',
  'CREDIT',
  'DEBIT',
  'REFUND',
];

const TXN_TYPE_BADGE_STYLES = {
  COMMISSION: 'border-emerald-300 bg-emerald-100 text-emerald-800',
  FUND_LOAD: 'border-blue-300 bg-blue-100 text-blue-800',
  CREDIT_GIVEN: 'border-amber-300 bg-amber-100 text-amber-800',
  RECHARGE_DEBIT: 'border-rose-300 bg-rose-100 text-rose-800',
  RECHARGE_REFUND: 'border-teal-300 bg-teal-100 text-teal-800',
  RE_DEBIT: 'border-rose-400 bg-rose-200 text-rose-900',
};

export default function AdminUserTxnReportSection({ users = [], onBanner }) {
  const [userId, setUserId] = useState('');
  const [type, setType] = useState('ALL');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchLedger = useCallback(
    async (overrides = null) => {
      setLoading(true);
      const u = overrides?.userId ?? userId;
      const t = overrides?.type ?? type;
      const s = overrides?.search ?? search;
      const df = overrides?.dateFrom ?? dateFrom;
      const dt = overrides?.dateTo ?? dateTo;
      try {
        const params = {};
        if (u) params.user_id = u;
        if (t && t !== 'ALL') params.type = t;
        if (s.trim()) params.search = s.trim();
        if (df) params.date_from = df;
        if (dt) params.date_to = dt;

        const { data } = await client.get('/admin/wallet-ledger', { params });
        setEntries(data.entries || []);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load user wallet ledger') });
      } finally {
        setLoading(false);
      }
    },
    [userId, type, search, dateFrom, dateTo, onBanner]
  );

  useEffect(() => {
    fetchLedger();
  }, [fetchLedger]);

  function handleReset() {
    setUserId('');
    setType('ALL');
    setSearch('');
    setDateFrom('');
    setDateTo('');
    fetchLedger({ userId: '', type: 'ALL', search: '', dateFrom: '', dateTo: '' });
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          fetchLedger();
        }}
        className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Retailer</label>
          <select
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">All Users</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                #{u.id} - {u.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Entry Type</label>
          <select
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            {LEDGER_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Search (TxnId / Remark)
          </label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="TXN... or UTR..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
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
        </div>
      </form>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">User Wallet Ledger Report</h2>
          <span className="text-xs text-slate-500">{entries.length} entry(s)</span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading ledger...</div>
        ) : entries.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No ledger entries found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Type</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">TxnId</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Opening</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Closing</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Remark</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {entries.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                      {formatDateTime(e.created_at)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                      {e.user_name || `User #${e.user_id}`}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {(() => {
                        const tag = e.txn_type || e.type;
                        const cls =
                          TXN_TYPE_BADGE_STYLES[tag] ||
                          'border-slate-200 bg-slate-100 text-slate-700';
                        return (
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${cls}`}
                          >
                            {tag}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {e.txn_id || '-'}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(e.amount)}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600 whitespace-nowrap">
                      {formatINR(e.opening_balance)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-bold whitespace-nowrap ${
                        Number(e.closing_balance) < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {formatINR(e.closing_balance)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-xs">
                      {e.remark || '-'}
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
