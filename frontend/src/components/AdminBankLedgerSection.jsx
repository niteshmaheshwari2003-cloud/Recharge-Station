import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const SOURCES = [
  { value: 'ALL', label: 'All Sources' },
  { value: 'FUND_REQUEST', label: 'Fund Requests (Approved)' },
  { value: 'VAN_CREDIT', label: 'VAN Auto-Load' },
  { value: 'VENDOR_SETTLEMENT', label: 'Vendor Settlements' },
];

export default function AdminBankLedgerSection({ onBanner }) {
  const [entries, setEntries] = useState([]);
  const [summary, setSummary] = useState({
    totalFundApproved: 0,
    totalVanCredited: 0,
    totalVendorSettlements: 0,
    entryCount: 0,
  });
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const loadLedger = useCallback(
    async (overrides = null) => {
      setLoading(true);
      const effectiveSource = overrides?.source ?? sourceFilter;
      const effectiveFrom = overrides?.from ?? fromDate;
      const effectiveTo = overrides?.to ?? toDate;
      const effectiveSearch = overrides?.search ?? search;

      try {
        const params = {};
        if (effectiveSource && effectiveSource !== 'ALL') params.source = effectiveSource;
        if (effectiveFrom) params.from = effectiveFrom;
        if (effectiveTo) params.to = effectiveTo;
        if (effectiveSearch.trim()) params.search = effectiveSearch.trim();

        const { data } = await client.get('/admin/bank-ledger', { params });
        setEntries(data.entries || []);
        setSummary(
          data.summary || {
            totalFundApproved: 0,
            totalVanCredited: 0,
            totalVendorSettlements: 0,
            entryCount: 0,
          }
        );
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load bank ledger') });
      } finally {
        setLoading(false);
      }
    },
    [sourceFilter, fromDate, toDate, search, onBanner]
  );

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  function handleExportCsv() {
    const esc = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'Timestamp (IST)',
      'Source',
      'Type / Mode',
      'Direction',
      'Party',
      'Bank / Account',
      'UTR / Ref',
      'Amount (INR)',
      'Remark',
    ];
    const lines = [headers.map(esc).join(',')];
    for (const row of entries) {
      lines.push(
        [
          formatDateTime(row.entry_time),
          row.source,
          row.txn_type,
          row.direction,
          row.party,
          row.bank_or_account,
          row.utr_ref,
          Number(row.amount || 0).toFixed(2),
          row.remark || '',
        ]
          .map(esc)
          .join(',')
      );
    }
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `bank-ledger-${fromDate || 'all'}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }

  return (
    <div className="w-full space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Approved Fund Requests</div>
          <div className="mt-1 text-2xl font-bold font-mono text-emerald-700">
            {formatINR(summary.totalFundApproved)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">VAN Auto-Load Credits</div>
          <div className="mt-1 text-2xl font-bold font-mono text-indigo-700">
            {formatINR(summary.totalVanCredited)}
          </div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Vendor Bank Settlements</div>
          <div className="mt-1 text-2xl font-bold font-mono text-amber-700">
            {formatINR(summary.totalVendorSettlements)}
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm flex flex-wrap items-end justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadLedger();
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Source</label>
            <select
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value);
                loadLedger({ source: e.target.value });
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            >
              {SOURCES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date (IST)</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Date (IST)</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Search (UTR / Party / Bank)
            </label>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="UTR, User, Vendor, Bank..."
              className="w-56 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-900"
          >
            Search
          </button>
          {(fromDate || toDate || search || sourceFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSourceFilter('ALL');
                setFromDate('');
                setToDate('');
                setSearch('');
                loadLedger({ source: 'ALL', from: '', to: '', search: '' });
              }}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Reset
            </button>
          )}
        </form>

        <button
          type="button"
          onClick={handleExportCsv}
          className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
        >
          Export CSV
        </button>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Bank Settlement &amp; Fund Ledger</h2>
            <p className="text-xs text-slate-500">
              Consolidated log of approved retailer fund loads, VAN auto-loads, and vendor bank settlements.
            </p>
          </div>
          <span className="text-xs text-slate-500">{entries.length} record(s)</span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading bank ledger...</div>
        ) : entries.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No bank settlement or fund-load records matching filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date &amp; Time (IST)</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Source</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Mode / Type</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Party</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Bank / Account</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">UTR / Ref</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Remark</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {entries.map((row) => (
                  <tr key={row.uid} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDateTime(row.entry_time)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          row.source === 'FUND_REQUEST'
                            ? 'bg-emerald-100 text-emerald-800'
                            : row.source === 'VAN_CREDIT'
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {row.source}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-700 whitespace-nowrap">
                      {row.txn_type}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                      {row.party}
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                      {row.bank_or_account}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-800 whitespace-nowrap">
                      {row.utr_ref}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-bold whitespace-nowrap ${
                        row.direction === 'INFLOW' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {row.direction === 'INFLOW' ? '+' : '-'}
                      {formatINR(row.amount)}
                    </td>
                    <td className="px-4 py-3 text-slate-600 max-w-xs truncate" title={row.remark || ''}>
                      {row.remark || '-'}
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
