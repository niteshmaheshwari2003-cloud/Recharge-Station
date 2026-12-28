import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { CIRCLES, OPERATORS } from '../../utils/constants';
import { formatDateTime } from '../../utils/formatDateTime';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

const ALL_OPERATORS = Array.from(
  new Set([
    ...OPERATORS,
    'BSNL_TT',
    'BSNL_STV',
    'TATASKY',
    'AIRTEL_DTH',
    'DISHTV',
    'D2H',
    'SUN_DIRECT',
  ])
);

const ALL_CIRCLES = ['All', ...CIRCLES];

export default function AdminCommonRouteSettingSection({ vendors = [], onDataUpdated, onBanner }) {
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterOperator, setFilterOperator] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('all');

  // Inline Edit state
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState({
    status: 'active',
    operator_id: 'JIO',
    circle: 'All',
    vendor_id: '',
    min_amount: '10',
    max_amount: '5000',
    priority: '0',
  });
  const [savingId, setSavingId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);

  // Inline Bottom "Add New Route" row state
  const [newRule, setNewRule] = useState({
    status: 'active',
    operator_id: 'JIO',
    circle: 'All',
    vendor_id: '',
    min_amount: '10',
    max_amount: '5000',
    priority: '0',
  });
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!newRule.vendor_id && vendors.length > 0) {
      setNewRule((prev) => ({ ...prev, vendor_id: String(vendors[0].id) }));
    }
  }, [vendors, newRule.vendor_id]);

  const loadRules = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = {};
        if (filterOperator !== 'ALL') params.operator_id = filterOperator;
        if (filterStatus !== 'all') params.status = filterStatus;
        const { data } = await client.get('/admin/routing-rules', { params });
        setRules(data.rules || []);
      } catch (err) {
        if (!silent) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load routing rules') });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [filterOperator, filterStatus, onBanner]
  );

  useEffect(() => {
    loadRules(false);
  }, [loadRules]);

  async function handleToggle(rule) {
    setTogglingId(rule.id);
    try {
      const nextStatus = rule.status === 'active' ? 'inactive' : 'active';
      const { data } = await client.patch(`/admin/routing-rules/${rule.id}/toggle`, {
        status: nextStatus,
      });
      if (data.rule) {
        setRules((prev) => prev.map((r) => (r.id === rule.id ? data.rule : r)));
      }
      onBanner?.({
        type: 'success',
        text: `Route #${rule.id} (${rule.operator_id} · ${rule.circle}) turned ${
          nextStatus === 'active' ? 'ON' : 'OFF'
        }.`,
      });
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle route') });
    } finally {
      setTogglingId(null);
    }
  }

  function startEdit(rule) {
    setEditingId(rule.id);
    setEditDraft({
      status: rule.status,
      operator_id: rule.operator_id,
      circle: rule.circle || 'All',
      vendor_id: String(rule.vendor_id),
      min_amount: String(rule.min_amount),
      max_amount: String(rule.max_amount),
      priority: String(rule.priority),
    });
  }

  async function handleSaveEdit(ruleId) {
    setSavingId(ruleId);
    try {
      const { data } = await client.put(`/admin/routing-rules/${ruleId}`, {
        status: editDraft.status,
        operator_id: editDraft.operator_id,
        circle: editDraft.circle || 'All',
        vendor_id: Number(editDraft.vendor_id),
        min_amount: Number(editDraft.min_amount),
        max_amount: Number(editDraft.max_amount),
        priority: parseInt(editDraft.priority, 10),
      });
      if (data.rule) {
        setRules((prev) => prev.map((r) => (r.id === ruleId ? data.rule : r)));
      }
      setEditingId(null);
      onBanner?.({ type: 'success', text: `Routing rule #${ruleId} updated.` });
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update routing rule') });
    } finally {
      setSavingId(null);
    }
  }

  async function handleDelete(rule) {
    if (!window.confirm(`Delete routing rule #${rule.id} (${rule.operator_id} -> ${rule.vendor_name || rule.vendor_id})?`)) {
      return;
    }
    try {
      await client.delete(`/admin/routing-rules/${rule.id}`);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      onBanner?.({ type: 'success', text: `Deleted routing rule #${rule.id}.` });
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete routing rule') });
    }
  }

  async function handleAddRule(e) {
    e.preventDefault();
    if (!newRule.vendor_id) {
      onBanner?.({ type: 'error', text: 'Please select a Vendor / API before adding a rule.' });
      return;
    }
    setAdding(true);
    try {
      await client.post('/admin/routing-rules', {
        status: newRule.status,
        operator_id: newRule.operator_id,
        circle: newRule.circle || 'All',
        vendor_id: Number(newRule.vendor_id),
        min_amount: Number(newRule.min_amount),
        max_amount: Number(newRule.max_amount),
        priority: parseInt(newRule.priority, 10),
      });
      onBanner?.({ type: 'success', text: 'New routing rule added cleanly.' });
      await loadRules(true);
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to add routing rule') });
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white border border-slate-200 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Common Route Setting (API Routing & Switching)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure operator, circle, amount-range, and priority rules. Lower priority numbers run
              first (negative values like <code>-2</code>, <code>-1</code> take highest priority)
              with automatic fallback on immediate failure.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterOperator}
              onChange={(e) => setFilterOperator(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">All Operators</option>
              {ALL_OPERATORS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="all">All Status</option>
              <option value="active">Active (ON)</option>
              <option value="inactive">Inactive (OFF)</option>
            </select>

            <button
              type="button"
              onClick={() => loadRules(false)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <form onSubmit={handleAddRule}>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">Status (ON/OFF)</th>
                  <th className="px-4 py-3 text-left font-semibold">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold">Circle</th>
                  <th className="px-4 py-3 text-left font-semibold">Vendor / API Name</th>
                  <th className="px-4 py-3 text-left font-semibold">Amount Range (Min - Max)</th>
                  <th className="px-4 py-3 text-center font-semibold">
                    Priority
                    <div className="text-[9px] font-normal normal-case text-slate-400">
                      Lower = First
                    </div>
                  </th>
                  <th className="px-4 py-3 text-left font-semibold">Created</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      Loading routing rules...
                    </td>
                  </tr>
                ) : rules.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No routing rules configured yet. Use the inline <strong>Add New Route</strong>{' '}
                      row below to add your first rule.
                    </td>
                  </tr>
                ) : (
                  rules.map((rule) => {
                    const isEditing = editingId === rule.id;
                    const isActive = rule.status === 'active';

                    if (isEditing) {
                      return (
                        <tr key={rule.id} className="bg-blue-50/40">
                          <td className="px-4 py-2.5">
                            <select
                              value={editDraft.status}
                              onChange={(e) =>
                                setEditDraft((d) => ({ ...d, status: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                            >
                              <option value="active">ON (Active)</option>
                              <option value="inactive">OFF (Inactive)</option>
                            </select>
                          </td>
                          <td className="px-4 py-2.5">
                            <select
                              value={editDraft.operator_id}
                              onChange={(e) =>
                                setEditDraft((d) => ({ ...d, operator_id: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                            >
                              {ALL_OPERATORS.map((op) => (
                                <option key={op} value={op}>
                                  {op}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-2.5">
                            <select
                              value={editDraft.circle}
                              onChange={(e) =>
                                setEditDraft((d) => ({ ...d, circle: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              {ALL_CIRCLES.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-2.5">
                            <select
                              value={editDraft.vendor_id}
                              onChange={(e) =>
                                setEditDraft((d) => ({ ...d, vendor_id: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              {vendors.map((v) => (
                                <option key={v.id} value={v.id}>
                                  #{v.id} - {v.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min="0"
                                step="1"
                                value={editDraft.min_amount}
                                onChange={(e) =>
                                  setEditDraft((d) => ({ ...d, min_amount: e.target.value }))
                                }
                                className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                              />
                              <span className="text-slate-400">-</span>
                              <input
                                type="number"
                                min="1"
                                step="1"
                                value={editDraft.max_amount}
                                onChange={(e) =>
                                  setEditDraft((d) => ({ ...d, max_amount: e.target.value }))
                                }
                                className="w-24 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                              />
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-center">
                            <input
                              type="number"
                              step="1"
                              value={editDraft.priority}
                              onChange={(e) =>
                                setEditDraft((d) => ({ ...d, priority: e.target.value }))
                              }
                              className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-center"
                            />
                          </td>
                          <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                            {formatDateTime(rule.created_at)}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              disabled={savingId === rule.id}
                              onClick={() => handleSaveEdit(rule.id)}
                              className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {savingId === rule.id ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr key={rule.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={togglingId === rule.id}
                            onClick={() => handleToggle(rule)}
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold transition-colors ${
                              isActive
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-200'
                                : 'bg-slate-200 text-slate-600 border border-slate-300 hover:bg-slate-300'
                            }`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                isActive ? 'bg-emerald-600' : 'bg-slate-500'
                              }`}
                            />
                            {isActive ? 'ON' : 'OFF'}
                          </button>
                        </td>
                        <td className="px-4 py-3 font-bold text-slate-900 whitespace-nowrap">
                          {rule.operator_id}
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                            {rule.circle || 'All'}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-800 whitespace-nowrap">
                          {rule.vendor_name ? (
                            <>
                              #{rule.vendor_id} · {rule.vendor_name}
                              {!rule.vendor_is_active && (
                                <span className="ml-1.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                                  Vendor Inactive
                                </span>
                              )}
                            </>
                          ) : (
                            `Vendor #${rule.vendor_id}`
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {formatINR(rule.min_amount)} – {formatINR(rule.max_amount)}
                        </td>
                        <td className="px-4 py-3 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex min-w-[34px] justify-center rounded-md px-2 py-0.5 font-mono font-bold ${
                              Number(rule.priority) < 0
                                ? 'bg-indigo-100 text-indigo-800'
                                : Number(rule.priority) === 0
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {rule.priority}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                          {formatDateTime(rule.created_at)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => startEdit(rule)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(rule)}
                            className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>

              {/* Inline Add New Route Row */}
              <tfoot className="bg-slate-50 border-t-2 border-slate-200">
                <tr>
                  <td className="px-4 py-3">
                    <select
                      value={newRule.status}
                      onChange={(e) => setNewRule((r) => ({ ...r, status: e.target.value }))}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    >
                      <option value="active">ON (Active)</option>
                      <option value="inactive">OFF (Inactive)</option>
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={newRule.operator_id}
                      onChange={(e) => setNewRule((r) => ({ ...r, operator_id: e.target.value }))}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    >
                      {ALL_OPERATORS.map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={newRule.circle}
                      onChange={(e) => setNewRule((r) => ({ ...r, circle: e.target.value }))}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {ALL_CIRCLES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      required
                      value={newRule.vendor_id}
                      onChange={(e) => setNewRule((r) => ({ ...r, vendor_id: e.target.value }))}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select Vendor / API</option>
                      {vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          #{v.id} - {v.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        required
                        placeholder="Min"
                        value={newRule.min_amount}
                        onChange={(e) => setNewRule((r) => ({ ...r, min_amount: e.target.value }))}
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                      />
                      <span className="text-slate-400 font-bold">-</span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        required
                        placeholder="Max"
                        value={newRule.max_amount}
                        onChange={(e) => setNewRule((r) => ({ ...r, max_amount: e.target.value }))}
                        className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <input
                      type="number"
                      step="1"
                      required
                      placeholder="-2, -1, 0, 10"
                      value={newRule.priority}
                      onChange={(e) => setNewRule((r) => ({ ...r, priority: e.target.value }))}
                      className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-center"
                    />
                  </td>
                  <td className="px-4 py-3 text-[11px] text-slate-400 italic whitespace-nowrap">
                    New Rule
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      type="submit"
                      disabled={adding || !newRule.vendor_id}
                      className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 shadow-sm disabled:opacity-50"
                    >
                      {adding ? 'Adding...' : '+ Add New Route'}
                    </button>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </form>
      </div>
    </div>
  );
}
