import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { formatDateTime, getApiErrorMessage } from '../utils/formatters';

export default function AdminMarginsSection({ onBanner }) {
  const [margins, setMargins] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingCode, setSavingCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newPercent, setNewPercent] = useState('');
  const [adding, setAdding] = useState(false);

  const loadMargins = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/margins');
      const list = data.margins || [];
      setMargins(list);
      const nextDrafts = {};
      for (const m of list) {
        nextDrafts[m.operator_code] = String(m.commission_percent);
      }
      setDrafts(nextDrafts);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load operator margins') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadMargins();
  }, [loadMargins]);

  async function handleSave(code) {
    setSavingCode(code);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put(`/admin/margins/${code}`, {
        commission_percent: Number(drafts[code]),
      });
      setMargins((prev) => prev.map((m) => (m.operator_code === code ? data.margin : m)));
      onBanner?.({
        type: 'success',
        text: `Updated ${code} commission slab to ${data.margin.commission_percent}%.`,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, `Failed to update ${code} margin`) });
    } finally {
      setSavingCode('');
    }
  }

  async function handleAddSlab(e) {
    e.preventDefault();
    if (!newCode.trim()) return;
    setAdding(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/margins', {
        operator_code: newCode.trim().toUpperCase(),
        commission_percent: Number(newPercent || 0),
      });
      onBanner?.({
        type: 'success',
        text: `Saved ${data.margin.operator_code} user margin (${data.margin.commission_percent}%).`,
      });
      setNewCode('');
      setNewPercent('');
      await loadMargins();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to add operator slab') });
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            User Margin &amp; Package Commission Slabs
          </h2>
          <p className="text-xs text-slate-500">
            Retailers automatically earn this percentage into their wallet when a recharge succeeds.
          </p>
        </div>

        <form onSubmit={handleAddSlab} className="flex flex-wrap items-end gap-2">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Operator (e.g. DTH)
            </label>
            <input
              type="text"
              required
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="DTH / JIO"
              className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-xs uppercase focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Slab (%)</label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              required
              value={newPercent}
              onChange={(e) => setNewPercent(e.target.value)}
              placeholder="2.50"
              className="w-24 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={adding}
            className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {adding ? 'Adding...' : '+ Add / Set Slab'}
          </button>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading margins...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Commission (%)
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Last Updated</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {margins.map((m) => (
                  <tr key={m.operator_code} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold text-slate-900">{m.operator_code}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 max-w-[160px]">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={drafts[m.operator_code] ?? ''}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [m.operator_code]: e.target.value }))
                          }
                          className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                        />
                        <span className="text-xs font-semibold text-slate-500">%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(m.updated_at)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={savingCode === m.operator_code}
                        onClick={() => handleSave(m.operator_code)}
                        className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {savingCode === m.operator_code ? 'Saving...' : 'Save'}
                      </button>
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
