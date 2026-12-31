import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getSocket } from '../../socket';
import { formatDateTime, getApiErrorMessage } from '../../utils/formatters';

export default function AdminMarginVendorSection({ onBanner }) {
  const [rows, setRows] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');

  const loadVendorMargins = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/vendor-margins');
      const list = data.vendor_margins || [];
      setRows(list);
      const nextDrafts = {};
      for (const item of list) {
        nextDrafts[`${item.vendor_id}-${item.operator_code}`] = String(item.vendor_margin_percent);
      }
      setDrafts(nextDrafts);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load vendor margins') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadVendorMargins();
  }, [loadVendorMargins]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleMarginOrStock = () => {
      loadVendorMargins();
    };

    sock.on('margin:updated', handleMarginOrStock);
    sock.on('stock:updated', handleMarginOrStock);
    return () => {
      sock.off('margin:updated', handleMarginOrStock);
      sock.off('stock:updated', handleMarginOrStock);
    };
  }, [loadVendorMargins]);

  async function handleSaveMargin(row) {
    const key = `${row.vendor_id}-${row.operator_code}`;
    setBusyKey(`save-${key}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/vendor-margins', {
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
        vendor_margin_percent: Number(drafts[key]),
      });
      setRows((prev) =>
        prev.map((r) =>
          r.vendor_id === row.vendor_id && r.operator_code === row.operator_code
            ? data.vendor_margin
            : r
        )
      );
      onBanner?.({
        type: 'success',
        text: `Updated ${row.vendor_name} (${row.operator_code}) margin to ${data.vendor_margin.vendor_margin_percent}%.`,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save vendor margin') });
    } finally {
      setBusyKey('');
    }
  }

  async function handleToggle(row) {
    const key = `${row.vendor_id}-${row.operator_code}`;
    setBusyKey(`toggle-${key}`);
    try {
      const { data } = await client.put('/admin/vendor-margins', {
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
        is_enabled: !row.is_enabled,
      });
      setRows((prev) =>
        prev.map((r) =>
          r.vendor_id === row.vendor_id && r.operator_code === row.operator_code
            ? data.vendor_margin
            : r
        )
      );
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle margin rule') });
    } finally {
      setBusyKey('');
    }
  }

  async function handleResetCooldown(row) {
    const key = `${row.vendor_id}-${row.operator_code}`;
    setBusyKey(`reset-${key}`);
    try {
      const { data } = await client.post('/admin/vendor-margins/reset-cooldown', {
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
      });
      setRows((prev) =>
        prev.map((r) =>
          r.vendor_id === row.vendor_id && r.operator_code === row.operator_code
            ? data.vendor_margin
            : r
        )
      );
      onBanner?.({
        type: 'success',
        text: `Cleared cooldown for ${row.vendor_name} (${row.operator_code}).`,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to reset cooldown') });
    } finally {
      setBusyKey('');
    }
  }

  return (
    <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200">
        <h2 className="text-sm font-bold text-slate-900">Vendor Margin Slabs</h2>
        <p className="text-xs text-slate-500">
          Set the commission percentage earned from each upstream vendor per operator. Used to
          compute Net Profit and Margin Diff alerts.
        </p>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">Loading vendor margins...</div>
      ) : rows.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-500">No vendor margins found.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">
                  Vendor Margin (%)
                </th>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">
                  Failures / Cooldown
                </th>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">Enabled</th>
                <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((r) => {
                const key = `${r.vendor_id}-${r.operator_code}`;
                return (
                  <tr key={key} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold text-slate-900">{r.operator_code}</td>
                    <td className="px-4 py-3 text-slate-700">
                      #{r.vendor_id} {r.vendor_name}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={drafts[key] ?? ''}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                        />
                        <span className="text-xs text-slate-500">%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-slate-600">Fail: {r.consecutive_failures}</span>
                        {r.is_cooling_down && (
                          <button
                            type="button"
                            disabled={busyKey === `reset-${key}`}
                            onClick={() => handleResetCooldown(r)}
                            title={`Cooling until ${formatDateTime(r.cooldown_until)}`}
                            className="rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-bold text-amber-800 hover:bg-amber-200"
                          >
                            Reset Cooldown
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={busyKey === `toggle-${key}`}
                        onClick={() => handleToggle(r)}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                          r.is_enabled
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                            : 'border-rose-300 bg-rose-100 text-rose-800'
                        }`}
                      >
                        {r.is_enabled ? 'ON' : 'OFF'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={busyKey === `save-${key}`}
                        onClick={() => handleSaveMargin(r)}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {busyKey === `save-${key}` ? 'Saving...' : 'Save'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
