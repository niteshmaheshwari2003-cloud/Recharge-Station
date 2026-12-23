import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getApiErrorMessage } from '../../utils/formatters';

const STOP_ACTIONS = ['AUTO_FAILOVER', 'STOP_ROUTE', 'DISABLE_VENDOR'];

export default function AdminSwitchStopMessagesSection({ vendors = [], onBanner }) {
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    vendor_id: '',
    match_keyword: '',
    action: 'AUTO_FAILOVER',
  });

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/switches/stop-messages');
      setRules(data.stop_messages || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load stop messages') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      await client.post('/admin/switches/stop-messages', {
        vendor_id: form.vendor_id ? Number(form.vendor_id) : null,
        match_keyword: form.match_keyword.trim(),
        action: form.action,
        is_active: true,
      });
      onBanner?.({ type: 'success', text: `Added stop keyword "${form.match_keyword.trim()}".` });
      setForm((f) => ({ ...f, match_keyword: '' }));
      await loadRules();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to add stop message') });
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(rule) {
    try {
      await client.put(`/admin/switches/stop-messages/${rule.id}`, {
        is_active: !rule.is_active,
      });
      await loadRules();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update rule') });
    }
  }

  async function handleDelete(rule) {
    if (!window.confirm(`Delete keyword rule "${rule.match_keyword}"?`)) return;
    try {
      await client.delete(`/admin/switches/stop-messages/${rule.id}`);
      await loadRules();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete rule') });
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Stop Route Message Keywords</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          When a vendor returns a failure message containing a matching keyword in{' '}
          <strong>AUTO</strong> mode, automatically fail over to backup, stop the route, or
          disable the vendor.
        </p>

        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor Scope</label>
            <select
              value={form.vendor_id}
              onChange={(e) => setForm((f) => ({ ...f, vendor_id: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Match Keyword
            </label>
            <input
              type="text"
              required
              value={form.match_keyword}
              onChange={(e) => setForm((f) => ({ ...f, match_keyword: e.target.value }))}
              placeholder="Low Balance / Service Down"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Action</label>
            <select
              value={form.action}
              onChange={(e) => setForm((f) => ({ ...f, action: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {STOP_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          <div>
            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Adding...' : '+ Add Keyword'}
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading stop rules...</div>
        ) : rules.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No stop message rules.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Match Keyword
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Action</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Active</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rules.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {r.vendor_id ? `#${r.vendor_id} ${r.vendor_name || ''}` : 'All Vendors'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-slate-900">
                      {r.match_keyword}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          r.action === 'AUTO_FAILOVER'
                            ? 'bg-emerald-100 text-emerald-800'
                            : r.action === 'STOP_ROUTE'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {r.action}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleActive(r)}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                          r.is_active
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                            : 'border-slate-300 bg-slate-100 text-slate-600'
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
