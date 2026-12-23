import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import StatusBadge from './StatusBadge';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const MODES = ['IMPS', 'NEFT', 'RTGS'];

export default function AdminVanLogsSection({ onWalletUpdated, onBanner }) {
  const [logs, setLogs] = useState([]);
  const [virtualAccounts, setVirtualAccounts] = useState([]);
  const [modeFilter, setModeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [simModalOpen, setSimModalOpen] = useState(false);
  const [simForm, setSimForm] = useState({
    van_number: '',
    mode: 'IMPS',
    amount: '500',
    utr: '',
    sender_name: 'Simulated Retailer Bank',
    sender_account: '998877665544',
    sender_ifsc: 'HDFC0000001',
  });
  const [simSubmitting, setSimSubmitting] = useState(false);

  const fetchLogs = useCallback(
    async (overrides = null) => {
      setLoading(true);
      const effectiveMode = overrides?.mode ?? modeFilter;
      const effectiveSearch = overrides?.search ?? search;
      try {
        const params = {};
        if (effectiveMode && effectiveMode !== 'ALL') params.mode = effectiveMode;
        if (effectiveSearch.trim()) params.search = effectiveSearch.trim();

        const { data } = await client.get('/admin/van-transactions', { params });
        setLogs(data.transactions || []);
        const vas = data.virtual_accounts || [];
        setVirtualAccounts(vas);
        setSimForm((prev) => ({
          ...prev,
          van_number: prev.van_number || vas[0]?.van_number || '',
        }));
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load VAN logs') });
      } finally {
        setLoading(false);
      }
    },
    [modeFilter, search, onBanner]
  );

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  function openSimulateModal() {
    setSimForm((prev) => ({
      ...prev,
      van_number: prev.van_number || virtualAccounts[0]?.van_number || 'RECH000001',
      utr: `SIMUTR${Date.now()}`,
    }));
    setSimModalOpen(true);
  }

  async function handleSimulateSubmit(e) {
    e.preventDefault();
    setSimSubmitting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/van/simulate-credit', {
        van_number: simForm.van_number.trim().toUpperCase(),
        mode: simForm.mode,
        amount: Number(simForm.amount),
        utr: simForm.utr.trim(),
        sender_name: simForm.sender_name.trim(),
        sender_account: simForm.sender_account.trim(),
        sender_ifsc: simForm.sender_ifsc.trim().toUpperCase(),
      });

      if (data.status === 'DUPLICATE_IGNORED') {
        onBanner?.({ type: 'error', text: data.message });
      } else {
        onBanner?.({
          type: 'success',
          text: `${data.message} (${simForm.mode} ${formatINR(simForm.amount)} | New Balance: ${formatINR(
            data.newBalance
          )})`,
        });
        setSimModalOpen(false);
        await fetchLogs();
        onWalletUpdated?.();
      }
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to simulate bank credit'),
      });
    } finally {
      setSimSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm flex flex-wrap items-end justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            fetchLogs();
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Mode</label>
            <select
              value={modeFilter}
              onChange={(e) => {
                setModeFilter(e.target.value);
                fetchLogs({ mode: e.target.value });
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">All Modes</option>
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Search (UTR / VAN / Retailer)
            </label>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="RECH000001 or UTR..."
              className="w-60 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-900"
          >
            Search
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const esc = (v) => {
                const s = v === null || v === undefined ? '' : String(v);
                return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
              };
              const headers = ['Date (IST)', 'Retailer', 'VAN Number', 'Mode', 'Amount', 'UTR', 'Sender', 'Status'];
              const lines = [headers.map(esc).join(',')];
              for (const row of logs) {
                lines.push(
                  [
                    formatDateTime(row.created_at),
                    row.user_name || `User #${row.user_id}`,
                    row.van_number,
                    row.mode,
                    Number(row.amount || 0).toFixed(2),
                    row.utr,
                    row.sender_name || '',
                    row.status,
                  ]
                    .map(esc)
                    .join(',')
                );
              }
              const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
              const url = window.URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.setAttribute('download', 'van-auto-load-logs.csv');
              document.body.appendChild(link);
              link.click();
              link.remove();
              window.URL.revokeObjectURL(url);
            }}
            className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            Export CSV
          </button>
          <button
            type="button"
            onClick={openSimulateModal}
            className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Simulate Bank Credit (Test)
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">VAN Auto-Load Logs</h2>
            <p className="text-xs text-slate-500">
              Zero-touch IMPS / NEFT / RTGS virtual account wallet credits with UTR deduplication.
            </p>
          </div>
          <span className="text-xs text-slate-500">{logs.length} record(s)</span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading auto-load logs...</div>
        ) : logs.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No VAN auto-load credits recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Retailer</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">VAN Number</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Mode</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">UTR</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Sender</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {logs.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {row.user_name || `User #${row.user_id}`}
                      </div>
                      {row.user_email && (
                        <div className="text-xs text-slate-500">{row.user_email}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-700 whitespace-nowrap">
                      {row.van_number}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                        {row.mode}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(row.amount)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">
                      {row.utr}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{row.sender_name || '-'}</div>
                      {(row.sender_account || row.sender_ifsc) && (
                        <div className="font-mono text-[11px] text-slate-500">
                          {row.sender_account || ''}
                          {row.sender_ifsc ? ` · ${row.sender_ifsc}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {simModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Simulate Bank Credit (Test)</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Simulate an incoming IMPS / NEFT / RTGS transfer to test instant wallet load.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSimModalOpen(false)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSimulateSubmit} className="mt-4 space-y-3">
              {virtualAccounts.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Quick Pick Existing Retailer VAN
                  </label>
                  <select
                    value={simForm.van_number}
                    onChange={(e) => setSimForm((f) => ({ ...f, van_number: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    {virtualAccounts.map((va) => (
                      <option key={va.van_number} value={va.van_number}>
                        {va.van_number} — {va.user_name || `User #${va.user_id}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    VAN Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={simForm.van_number}
                    onChange={(e) =>
                      setSimForm((f) => ({ ...f, van_number: e.target.value.toUpperCase() }))
                    }
                    placeholder="RECH000001"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Mode *</label>
                  <select
                    value={simForm.mode}
                    onChange={(e) => setSimForm((f) => ({ ...f, mode: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    {MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Amount (₹) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={simForm.amount}
                    onChange={(e) => setSimForm((f) => ({ ...f, amount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">UTR *</label>
                  <input
                    type="text"
                    required
                    value={simForm.utr}
                    onChange={(e) => setSimForm((f) => ({ ...f, utr: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Sender Name
                  </label>
                  <input
                    type="text"
                    value={simForm.sender_name}
                    onChange={(e) => setSimForm((f) => ({ ...f, sender_name: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Sender IFSC
                  </label>
                  <input
                    type="text"
                    value={simForm.sender_ifsc}
                    onChange={(e) =>
                      setSimForm((f) => ({ ...f, sender_ifsc: e.target.value.toUpperCase() }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSimModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={simSubmitting}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {simSubmitting ? 'Crediting...' : 'Trigger Bank Credit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
