import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { CIRCLES, OPERATORS } from '../../utils/constants';
import { getApiErrorMessage } from '../../utils/formatters';

const ALL_CIRCLES = ['ALL', ...CIRCLES];

export default function AdminSwitchBackupRoutesSection({ vendors = [], onBanner }) {
  const [routes, setRoutes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    operator: 'JIO',
    circle: 'ALL',
    vendor_id: '',
    priority: 1,
    routing_mode: 'AUTO',
  });

  const loadRoutes = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/switches/backup-routes');
      setRoutes(data.backup_routes || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load backup routes') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadRoutes();
  }, [loadRoutes]);

  useEffect(() => {
    if (!form.vendor_id && vendors.length > 0) {
      setForm((f) => ({ ...f, vendor_id: String(vendors[0].id) }));
    }
  }, [vendors, form.vendor_id]);

  async function handleAdd(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      await client.post('/admin/switches/backup-routes', {
        operator: form.operator,
        circle: form.circle,
        vendor_id: Number(form.vendor_id),
        priority: Number(form.priority),
        routing_mode: form.routing_mode,
        is_active: true,
      });
      onBanner?.({
        type: 'success',
        text: `Saved P${form.priority} route for ${form.operator} (${form.circle}).`,
      });
      await loadRoutes();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save backup route') });
    } finally {
      setSaving(false);
    }
  }

  async function toggleMode(r) {
    const nextMode = r.routing_mode === 'MANUAL' ? 'AUTO' : 'MANUAL';
    try {
      await client.put(`/admin/switches/backup-routes/${r.id}`, { routing_mode: nextMode });
      await loadRoutes();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle mode') });
    }
  }

  async function toggleActive(r) {
    try {
      await client.put(`/admin/switches/backup-routes/${r.id}`, { is_active: !r.is_active });
      await loadRoutes();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle active') });
    }
  }

  async function handleDelete(r) {
    if (!window.confirm(`Delete P${r.priority} route for ${r.operator} (${r.circle})?`)) return;
    try {
      await client.delete(`/admin/switches/backup-routes/${r.id}`);
      await loadRoutes();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete route') });
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">BackUp Route Priority Chain</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Define ordered vendor fallback priority (P1 → P2 → P3) per Operator and Circle. Used
          automatically when Routing Mode is <strong>AUTO</strong>.
        </p>

        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
            <select
              value={form.operator}
              onChange={(e) => setForm((f) => ({ ...f, operator: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {OPERATORS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Circle</label>
            <select
              value={form.circle}
              onChange={(e) => setForm((f) => ({ ...f, circle: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {ALL_CIRCLES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor</label>
            <select
              required
              value={form.vendor_id}
              onChange={(e) => setForm((f) => ({ ...f, vendor_id: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select Vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Priority</label>
            <input
              type="number"
              min="1"
              max="20"
              required
              value={form.priority}
              onChange={(e) => setForm((f) => ({ ...f, priority: Number(e.target.value) }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Mode</label>
            <select
              value={form.routing_mode}
              onChange={(e) => setForm((f) => ({ ...f, routing_mode: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="AUTO">AUTO</option>
              <option value="MANUAL">MANUAL</option>
            </select>
          </div>

          <div>
            <button
              type="submit"
              disabled={saving || !form.vendor_id}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Route'}
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading backup routes...</div>
        ) : routes.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No backup routes found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Priority</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Circle</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Mode</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Active</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {routes.map((r) => {
                  const isAuto = r.routing_mode !== 'MANUAL';
                  return (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <span className="rounded bg-indigo-100 px-2 py-0.5 font-mono text-xs font-bold text-indigo-800">
                          P{r.priority}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-900">{r.operator}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{r.circle}</td>
                      <td className="px-4 py-3 text-slate-700">
                        #{r.vendor_id} {r.vendor_name}{' '}
                        {!r.vendor_is_active && (
                          <span className="text-[11px] text-rose-600">(Vendor Inactive)</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleMode(r)}
                          className={`rounded-full px-3 py-0.5 text-xs font-bold border ${
                            isAuto
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-amber-300 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {r.routing_mode}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleActive(r)}
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                            r.is_active
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                              : 'border-rose-300 bg-rose-100 text-rose-800'
                          }`}
                        >
                          {r.is_active ? 'ON' : 'OFF'}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDelete(r)}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          Delete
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
    </div>
  );
}
