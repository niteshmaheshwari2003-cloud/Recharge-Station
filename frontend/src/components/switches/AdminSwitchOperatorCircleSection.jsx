import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { CIRCLES, OPERATORS } from '../../utils/constants';
import { formatDateTime, getApiErrorMessage } from '../../utils/formatters';

const ALL_CIRCLES = ['ALL', ...CIRCLES];

const EMPTY_FORM = {
  id: null,
  operator: 'JIO',
  circle: 'ALL',
  primary_vendor_id: '',
  backup_vendor_id: '',
  routing_mode: 'AUTO',
  is_active: true,
};

export default function AdminSwitchOperatorCircleSection({ vendors = [], onDataUpdated, onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const loadSwitches = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/switches/operator-circle');
        setRows(data.switches || []);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load switches') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadSwitches(false);
  }, [loadSwitches]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      loadSwitches(!refreshEvent.manual);
    }
  }, [refreshEvent, loadSwitches]);

  async function toggleMode(row) {
    const nextMode = row.routing_mode === 'MANUAL' ? 'AUTO' : 'MANUAL';
    setSavingId(`mode-${row.id}`);
    try {
      await client.put(`/admin/switches/operator-circle/${row.id}`, {
        routing_mode: nextMode,
      });
      onBanner?.({
        type: 'success',
        text: `${row.operator} (${row.circle}) switched to ${nextMode} mode.`,
      });
      await loadSwitches(true);
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle mode') });
    } finally {
      setSavingId(null);
    }
  }

  async function toggleActive(row) {
    setSavingId(`active-${row.id}`);
    try {
      await client.put(`/admin/switches/operator-circle/${row.id}`, {
        is_active: !row.is_active,
      });
      await loadSwitches(true);
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle active state') });
    } finally {
      setSavingId(null);
    }
  }

  async function handleSaveModal(e) {
    e.preventDefault();
    setSubmitting(true);
    onBanner?.({ type: '', text: '' });
    const payload = {
      operator: form.operator,
      circle: form.circle,
      primary_vendor_id: form.primary_vendor_id ? Number(form.primary_vendor_id) : null,
      backup_vendor_id: form.backup_vendor_id ? Number(form.backup_vendor_id) : null,
      routing_mode: form.routing_mode,
      is_active: form.is_active,
    };
    try {
      if (form.id) {
        await client.put(`/admin/switches/operator-circle/${form.id}`, payload);
        onBanner?.({ type: 'success', text: 'Updated operator/circle switch.' });
      } else {
        await client.post('/admin/switches/operator-circle', payload);
        onBanner?.({ type: 'success', text: 'Saved operator/circle switch.' });
      }
      setModalOpen(false);
      await loadSwitches(true);
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save switch') });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(row) {
    if (!window.confirm(`Delete switch for ${row.operator} (${row.circle})?`)) return;
    try {
      await client.delete(`/admin/switches/operator-circle/${row.id}`);
      onBanner?.({ type: 'success', text: `Deleted ${row.operator} (${row.circle}) switch.` });
      await loadSwitches(true);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete switch') });
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Operator / Circle Switch</h2>
          <p className="text-xs text-slate-500">
            Configure Primary & Backup vendors per Operator and Circle.{' '}
            <strong>AUTO</strong> follows failover priority & stop keywords;{' '}
            <strong>MANUAL</strong> hits only the Primary vendor.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AutoRefreshControl refreshing={loading} />
          <button
            type="button"
            onClick={() => {
              setForm({
                ...EMPTY_FORM,
                primary_vendor_id: vendors[0]?.id ? String(vendors[0].id) : '',
              });
              setModalOpen(true);
            }}
            className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            + Add Circle Switch
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading switches...</div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No operator/circle switch rules configured yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Circle</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Primary Vendor
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Backup Vendor
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Routing Mode
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Active</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Updated</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((row) => {
                  const isAuto = row.routing_mode !== 'MANUAL';
                  return (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-900">{row.operator}</td>
                      <td className="px-4 py-3">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                          {row.circle}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {row.primary_vendor_name
                          ? `#${row.primary_vendor_id} ${row.primary_vendor_name}`
                          : '-'}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {row.backup_vendor_name
                          ? `#${row.backup_vendor_id} ${row.backup_vendor_name}`
                          : '-'}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          disabled={savingId === `mode-${row.id}`}
                          onClick={() => toggleMode(row)}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border transition-colors ${
                            isAuto
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              isAuto ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                          />
                          {row.routing_mode}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          disabled={savingId === `active-${row.id}`}
                          onClick={() => toggleActive(row)}
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                            row.is_active
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                              : 'border-rose-300 bg-rose-100 text-rose-800'
                          }`}
                        >
                          {row.is_active ? 'ON' : 'OFF'}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {formatDateTime(row.updated_at)}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setForm({
                              id: row.id,
                              operator: row.operator,
                              circle: row.circle,
                              primary_vendor_id: row.primary_vendor_id
                                ? String(row.primary_vendor_id)
                                : '',
                              backup_vendor_id: row.backup_vendor_id
                                ? String(row.backup_vendor_id)
                                : '',
                              routing_mode: row.routing_mode || 'AUTO',
                              is_active: Boolean(row.is_active),
                            });
                            setModalOpen(true);
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(row)}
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

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-900">
              {form.id ? 'Edit Operator/Circle Switch' : 'Add Operator/Circle Switch'}
            </h3>
            <form onSubmit={handleSaveModal} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Operator
                  </label>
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
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Primary Vendor
                </label>
                <select
                  required
                  value={form.primary_vendor_id}
                  onChange={(e) => setForm((f) => ({ ...f, primary_vendor_id: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Select Primary Vendor</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      #{v.id} - {v.name} {!v.is_active ? '(Inactive)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Backup Vendor (Optional)
                </label>
                <select
                  value={form.backup_vendor_id}
                  onChange={(e) => setForm((f) => ({ ...f, backup_vendor_id: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">None / Use BackUp Route Priority</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      #{v.id} - {v.name} {!v.is_active ? '(Inactive)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Routing Mode
                  </label>
                  <select
                    value={form.routing_mode}
                    onChange={(e) => setForm((f) => ({ ...f, routing_mode: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="AUTO">AUTO (Failover)</option>
                    <option value="MANUAL">MANUAL (Strict Primary)</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_active}
                      onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
                      className="rounded border-slate-300"
                    />
                    Active Rule
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Switch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
