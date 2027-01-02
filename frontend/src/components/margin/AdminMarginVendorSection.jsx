import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../../api/client';
import { getSocket } from '../../socket';
import { CIRCLES, OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

const ALL_OPERATOR_CHOICES = Array.from(
  new Set([
    ...OPERATORS,
    'TATASKY',
    'DISHTV',
    'D2H',
    'AIRTEL_DTH',
    'SUN_DIRECT',
  ])
);

const ALL_CIRCLE_CHOICES = Array.from(
  new Set([
    ...CIRCLES,
    'MADHYA PRADESH',
    'RAJASTHAN',
    'MAHARASHTRA',
    'DELHI',
    'GUJARAT',
    'PUNJAB',
    'BIHAR',
    'UP(WEST)',
    'UP(EAST)',
    'KARNATAKA',
    'TAMIL NADU',
    'WEST BENGAL',
    'KERALA',
    'HARYANA',
    'ASSAM',
    'ODISHA',
  ])
);

function calcUserMarginPreview(vm) {
  const parsed = Number.parseFloat(vm);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.max(0, Number((parsed - 1).toFixed(4)));
}

const EMPTY_FORM = {
  id: null,
  vendor_id: '',
  operator_id: 'JIO',
  circle_id: '',
  min_amount: '1',
  max_amount: '100000',
  vendor_margin: '2.50',
  stock_limit: '',
  is_active: true,
};

export default function AdminMarginVendorSection({ onBanner }) {
  const [rows, setRows] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [logs, setLogs] = useState([]);
  const [autoSwitchHighestMargin, setAutoSwitchHighestMargin] = useState(true);
  const [unackDropCount, setUnackDropCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');

  // Filters
  const [filterOperator, setFilterOperator] = useState('');
  const [filterVendorId, setFilterVendorId] = useState('');
  const [filterCircle, setFilterCircle] = useState('');

  // Add/Edit Modal & Delete Confirmation
  const [modalOpen, setModalOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState(EMPTY_FORM);
  const [savingModal, setSavingModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const loadVendorMargins = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const [marginsRes, logsRes, vendorsRes] = await Promise.all([
          client.get('/admin/vendor-margins'),
          client.get('/admin/vendor-margin-logs', { params: { limit: 40 } }),
          client.get('/admin/vendors').catch(() => ({ data: {} })),
        ]);
        const list = marginsRes.data.vendor_margins || [];
        setRows(list);
        if (Array.isArray(vendorsRes.data?.vendors)) {
          setVendors(vendorsRes.data.vendors);
        }
        setAutoSwitchHighestMargin(
          marginsRes.data.auto_switch_highest_margin !== undefined
            ? Boolean(marginsRes.data.auto_switch_highest_margin)
            : true
        );
        setUnackDropCount(
          Number(
            logsRes.data.unacknowledged_drop_count ??
              marginsRes.data.unacknowledged_drop_count ??
              0
          )
        );
        setLogs(logsRes.data.logs || []);
        const nextDrafts = {};
        for (const item of list) {
          nextDrafts[String(item.id)] = String(
            item.vendor_margin ?? item.vendor_margin_percent ?? 0
          );
        }
        setDrafts(nextDrafts);
      } catch (err) {
        if (!silent) {
          onBanner?.({
            type: 'error',
            text: getApiErrorMessage(err, 'Failed to load vendor margins'),
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadVendorMargins();
  }, [loadVendorMargins]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleMarginOrStock = () => {
      loadVendorMargins({ silent: true });
    };

    sock.on('margin:updated', handleMarginOrStock);
    sock.on('stock:updated', handleMarginOrStock);
    return () => {
      sock.off('margin:updated', handleMarginOrStock);
      sock.off('stock:updated', handleMarginOrStock);
    };
  }, [loadVendorMargins]);

  const operatorFilterOptions = useMemo(() => {
    return Array.from(
      new Set([
        ...ALL_OPERATOR_CHOICES,
        ...rows.map((r) => String(r.operator_id || r.operator_code || '').toUpperCase()),
      ])
    ).filter(Boolean);
  }, [rows]);

  const vendorChoices = useMemo(() => {
    const map = new Map();
    for (const v of vendors) {
      map.set(Number(v.id), {
        id: Number(v.id),
        name: v.name,
        balance: Math.max(Number(v.v_bal_inr || 0), Number(v.balance_inr || 0)),
        is_active: Boolean(v.is_active),
      });
    }
    for (const r of rows) {
      const vid = Number(r.vendor_id);
      if (!map.has(vid)) {
        map.set(vid, {
          id: vid,
          name: r.vendor_name,
          balance: Math.max(Number(r.v_bal_inr || 0), Number(r.balance_inr || 0)),
          is_active: Boolean(r.vendor_is_active),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.id - b.id);
  }, [vendors, rows]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (filterOperator && String(r.operator_id || r.operator_code) !== filterOperator) {
        return false;
      }
      if (filterVendorId && String(r.vendor_id) !== String(filterVendorId)) {
        return false;
      }
      if (filterCircle) {
        const q = filterCircle.trim().toLowerCase();
        const rowCircle = (r.circle_id || 'ALL CIRCLES').toLowerCase();
        if (!rowCircle.includes(q)) return false;
      }
      return true;
    });
  }, [rows, filterOperator, filterVendorId, filterCircle]);

  function openAddModal() {
    setRuleForm({
      ...EMPTY_FORM,
      vendor_id: vendorChoices[0]?.id ? String(vendorChoices[0].id) : '',
      operator_id: filterOperator || 'JIO',
      circle_id: '',
    });
    setModalOpen(true);
  }

  function openEditModal(row) {
    setRuleForm({
      id: row.id,
      vendor_id: String(row.vendor_id),
      operator_id: String(row.operator_id || row.operator_code || 'JIO'),
      circle_id: row.circle_id ? String(row.circle_id) : '',
      min_amount: String(row.min_amount ?? 1),
      max_amount: String(row.max_amount ?? 100000),
      vendor_margin: String(row.vendor_margin ?? row.vendor_margin_percent ?? 0),
      stock_limit:
        row.stock_limit !== null && row.stock_limit !== undefined ? String(row.stock_limit) : '',
      is_active: Boolean(row.is_active ?? row.is_enabled),
    });
    setModalOpen(true);
  }

  async function handleSaveModalRule(e) {
    e.preventDefault();
    if (!ruleForm.vendor_id || !ruleForm.operator_id) {
      onBanner?.({ type: 'error', text: 'Please select a vendor and operator.' });
      return;
    }

    setSavingModal(true);
    onBanner?.({ type: '', text: '' });
    try {
      const payload = {
        vendor_id: Number(ruleForm.vendor_id),
        operator_id: String(ruleForm.operator_id).trim().toUpperCase(),
        circle_id: ruleForm.circle_id.trim() !== '' ? ruleForm.circle_id.trim() : null,
        min_amount: Number.parseFloat(ruleForm.min_amount || '1'),
        max_amount: Number.parseFloat(ruleForm.max_amount || '100000'),
        vendor_margin: Number.parseFloat(ruleForm.vendor_margin || '0'),
        stock_limit:
          ruleForm.stock_limit.trim() !== '' ? Number.parseFloat(ruleForm.stock_limit) : null,
        is_active: Boolean(ruleForm.is_active),
      };

      if (ruleForm.id) {
        const { data } = await client.put(`/admin/vendor-margins/${ruleForm.id}`, payload);
        onBanner?.({
          type: data.is_drop ? 'error' : 'success',
          text: `Updated slab #${ruleForm.id} for ${payload.operator_id} (${
            payload.circle_id || 'All Circles'
          }, ₹${payload.min_amount}–₹${payload.max_amount}) → ${
            data.vendor_margin?.vendor_margin ?? payload.vendor_margin
          }%.`,
        });
      } else {
        await client.post('/admin/vendor-margins', payload);
        onBanner?.({
          type: 'success',
          text: `Added margin slab for ${payload.operator_id} (${
            payload.circle_id || 'All Circles'
          }, ₹${payload.min_amount}–₹${payload.max_amount}).`,
        });
      }

      setModalOpen(false);
      await loadVendorMargins({ silent: true });
      window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save margin rule') });
    } finally {
      setSavingModal(false);
    }
  }

  async function handleSaveInlineMargin(row) {
    const key = String(row.id);
    setBusyKey(`save-${key}`);
    onBanner?.({ type: '', text: '' });
    try {
      const nextVal = Number.parseFloat(drafts[key]);
      const { data } = await client.put(`/admin/vendor-margins/${row.id}`, {
        vendor_margin: nextVal,
      });
      await loadVendorMargins({ silent: true });
      window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
      onBanner?.({
        type: data.is_drop ? 'error' : 'success',
        text: data.is_drop
          ? `Margin DROP logged for ${row.vendor_name} (${row.operator_id}${
              row.circle_id ? ` · ${row.circle_id}` : ''
            }): ${data.log?.old_margin}% → ${data.vendor_margin.vendor_margin}% (User margin: ${
              data.vendor_margin.user_margin
            }%).`
          : `Updated ${row.vendor_name} (${row.operator_id}${
              row.circle_id ? ` · ${row.circle_id}` : ''
            }) to ${data.vendor_margin.vendor_margin}% (User margin: ${
              data.vendor_margin.user_margin
            }%).`,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save vendor margin') });
    } finally {
      setBusyKey('');
    }
  }

  async function handleToggle(row) {
    const key = String(row.id);
    const currentActive = Boolean(row.is_active ?? row.is_enabled);
    setBusyKey(`toggle-${key}`);
    try {
      const { data } = await client.put(`/admin/vendor-margins/${row.id}`, {
        is_active: !currentActive,
      });
      setRows((prev) => prev.map((r) => (r.id === row.id ? data.vendor_margin : r)));
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle margin rule') });
    } finally {
      setBusyKey('');
    }
  }

  async function handleDeleteRule() {
    if (!deleteTarget) return;
    setBusyKey(`delete-${deleteTarget.id}`);
    onBanner?.({ type: '', text: '' });
    try {
      await client.delete(`/admin/vendor-margins/${deleteTarget.id}`);
      onBanner?.({
        type: 'success',
        text: `Deleted margin rule #${deleteTarget.id} (${deleteTarget.vendor_name} · ${deleteTarget.operator_id}).`,
      });
      setDeleteTarget(null);
      await loadVendorMargins({ silent: true });
      window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete margin rule') });
    } finally {
      setBusyKey('');
    }
  }

  async function handleResetCooldown(row) {
    const key = String(row.id);
    setBusyKey(`reset-${key}`);
    try {
      const { data } = await client.post('/admin/vendor-margins/reset-cooldown', {
        rule_id: row.id,
        vendor_id: row.vendor_id,
        operator_code: row.operator_id || row.operator_code,
      });
      setRows((prev) => prev.map((r) => (r.id === row.id ? data.vendor_margin : r)));
      onBanner?.({
        type: 'success',
        text: `Cleared cooldown for ${row.vendor_name} (${row.operator_id}).`,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to reset cooldown') });
    } finally {
      setBusyKey('');
    }
  }

  async function handleToggleAutoSwitchHighest() {
    setBusyKey('auto-switch-toggle');
    try {
      const { data } = await client.put('/admin/routing-auto-switch', {
        auto_switch_highest_margin: !autoSwitchHighestMargin,
      });
      setAutoSwitchHighestMargin(Boolean(data.auto_switch_highest_margin));
      onBanner?.({
        type: 'success',
        text: data.auto_switch_highest_margin
          ? 'Highest-Margin Auto-Switch ENABLED: recharges route to the active healthy vendor with highest matching vendor_margin.'
          : 'Highest-Margin Auto-Switch DISABLED: recharges follow operator priority order.',
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to update auto-switch highest margin setting'),
      });
    } finally {
      setBusyKey('');
    }
  }

  async function handleAcknowledgeDrops() {
    setBusyKey('ack-drops');
    try {
      await client.post('/admin/vendor-margin-logs/acknowledge', {});
      await loadVendorMargins({ silent: true });
      window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
      onBanner?.({
        type: 'success',
        text: 'All margin drop warnings acknowledged.',
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to acknowledge alerts') });
    } finally {
      setBusyKey('');
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Vendor Margin Rules (Operator + Circle + Amount Range + Stock)
              </h2>
              <span className="rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                Flat Platform Spread: 1.00%
              </span>
              {unackDropCount > 0 && (
                <span className="rounded-full bg-rose-100 border border-rose-300 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                  {unackDropCount} Margin Drop Alert{unackDropCount > 1 ? 's' : ''}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Flat 1.0% spread (`user_margin = MAX(0, vendor_margin - 1.0)`). Configure multiple slabs per Operator, Circle (or All Circles fallback), Min–Max Amount, and optional Stock Limit.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openAddModal}
              className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-blue-800 shadow-sm"
            >
              + Add Margin Rule
            </button>
            <button
              type="button"
              disabled={busyKey === 'auto-switch-toggle'}
              onClick={handleToggleAutoSwitchHighest}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                autoSwitchHighestMargin
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {autoSwitchHighestMargin
                ? 'Auto-Switch Highest Margin: ON'
                : 'Auto-Switch Highest Margin: OFF'}
            </button>
            <button
              type="button"
              onClick={() => loadVendorMargins()}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-3">
          <select
            value={filterOperator}
            onChange={(e) => setFilterOperator(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All Operators</option>
            {operatorFilterOptions.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>

          <select
            value={filterVendorId}
            onChange={(e) => setFilterVendorId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All Vendors</option>
            {vendorChoices.map((v) => (
              <option key={v.id} value={v.id}>
                #{v.id} {v.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={filterCircle}
            onChange={(e) => setFilterCircle(e.target.value)}
            placeholder="Filter circle (e.g. MP, Delhi)..."
            className="w-52 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
          />

          {(filterOperator || filterVendorId || filterCircle) && (
            <button
              type="button"
              onClick={() => {
                setFilterOperator('');
                setFilterVendorId('');
                setFilterCircle('');
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
            >
              Clear Filters
            </button>
          )}

          <span className="ml-auto text-xs font-medium text-slate-500">
            Showing {filteredRows.length} of {rows.length} rule(s)
          </span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading vendor margins...</div>
        ) : filteredRows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No vendor margin rules match your filters. Click <strong>+ Add Margin Rule</strong> to create one.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Circle</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Amount Range</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Stock Limit</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Vendor Margin (%)</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">User Margin (%)</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Fail / Cooldown</th>
                  <th className="px-3.5 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3.5 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredRows.map((r) => {
                  const key = String(r.id);
                  const draftVal = drafts[key] ?? r.vendor_margin ?? r.vendor_margin_percent;
                  const previewUserMargin = calcUserMarginPreview(draftVal);
                  const parsedDraft = Number.parseFloat(draftVal);
                  const belowSpread = Number.isFinite(parsedDraft) && parsedDraft < 1;
                  const displayBal = Math.max(
                    Number(r.v_bal_inr || 0),
                    Number(r.balance_inr || 0)
                  );
                  const activeFlag = Boolean(r.is_active ?? r.is_enabled);
                  return (
                    <tr key={key} className="hover:bg-slate-50">
                      <td className="px-3.5 py-3 font-bold text-slate-900">
                        {r.operator_id || r.operator_code}
                      </td>
                      <td className="px-3.5 py-3 text-slate-700">
                        <div className="font-semibold text-slate-900">
                          #{r.vendor_id} {r.vendor_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Bal: {formatINR(displayBal)} {!r.vendor_is_active ? '· INACTIVE' : ''}
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        {r.circle_id ? (
                          <span className="inline-flex rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800">
                            {r.circle_id}
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                            All Circles
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {formatINR(r.min_amount ?? 1)} – {formatINR(r.max_amount ?? 100000)}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        {r.stock_limit !== null && r.stock_limit !== undefined ? (
                          <span className="inline-flex rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-mono font-semibold text-emerald-800">
                            {formatINR(r.stock_limit)}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500">Vendor Balance</span>
                        )}
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            value={drafts[key] ?? ''}
                            onChange={(e) =>
                              setDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                          />
                          <span className="text-slate-500">%</span>
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-emerald-700">
                            {previewUserMargin.toFixed(2)}%
                          </span>
                          {belowSpread && (
                            <span className="rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              &lt; 1%
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-600">Fail: {r.consecutive_failures}</span>
                          {r.is_cooling_down && (
                            <button
                              type="button"
                              disabled={busyKey === `reset-${key}`}
                              onClick={() => handleResetCooldown(r)}
                              title={`Cooling until ${formatDateTime(r.cooldown_until)}`}
                              className="rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-200"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <button
                          type="button"
                          disabled={busyKey === `toggle-${key}`}
                          onClick={() => handleToggle(r)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                            activeFlag
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                              : 'border-rose-300 bg-rose-100 text-rose-800'
                          }`}
                        >
                          {activeFlag ? 'ON' : 'OFF'}
                        </button>
                      </td>
                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `save-${key}`}
                            onClick={() => handleSaveInlineMargin(r)}
                            className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {busyKey === `save-${key}` ? '...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(r)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Margin Change Log */}
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Vendor Margin Change Log &amp; Drop Alerts</h3>
            <p className="text-xs text-slate-500">
              Audit trail of live vendor commission updates. Any margin drop triggers an Admin alert badge until acknowledged.
            </p>
          </div>
          {unackDropCount > 0 && (
            <button
              type="button"
              disabled={busyKey === 'ack-drops'}
              onClick={handleAcknowledgeDrops}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              {busyKey === 'ack-drops' ? 'Clearing...' : `Acknowledge ${unackDropCount} Drop Alert(s)`}
            </button>
          )}
        </div>

        {logs.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">
            No margin change logs recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Timestamp</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Operator / Circle</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">Old %</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">New %</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">Change</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">User %</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Source</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {logs.map((log) => (
                  <tr
                    key={log.id}
                    className={
                      log.is_drop && !log.is_acknowledged
                        ? 'bg-rose-50/60 hover:bg-rose-50'
                        : 'hover:bg-slate-50'
                    }
                  >
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      #{log.vendor_id} {log.vendor_name || ''}
                    </td>
                    <td className="px-4 py-2.5 font-bold text-slate-800">
                      {log.operator_code}
                      {log.circle && log.circle !== 'ALL' ? ` (${log.circle})` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                      {Number(log.old_margin).toFixed(2)}%
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-900">
                      {Number(log.new_margin).toFixed(2)}%
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">
                      <span
                        className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-bold ${
                          log.is_drop
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {log.is_drop ? '▼ ' : '▲ +'}
                        {Number(log.margin_diff).toFixed(2)}%
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-emerald-700 font-semibold">
                      {Number(log.user_margin).toFixed(2)}%
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">{log.source}</td>
                    <td className="px-4 py-2.5">
                      {log.is_drop ? (
                        log.is_acknowledged ? (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            Drop Acknowledged
                          </span>
                        ) : (
                          <span className="rounded bg-rose-100 border border-rose-300 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                            Margin Drop Alert
                          </span>
                        )
                      ) : (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          Increased
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Margin Slab Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {ruleForm.id ? `Edit Vendor Margin Rule #${ruleForm.id}` : 'Add Vendor Margin Rule'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure Operator, Circle (or All Circles), Amount Range, Margin (%) &amp; Stock Cap.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold leading-none"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSaveModalRule} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Vendor</label>
                  <select
                    required
                    value={ruleForm.vendor_id}
                    onChange={(e) => setRuleForm((f) => ({ ...f, vendor_id: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">-- Select Vendor --</option>
                    {vendorChoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        #{v.id} {v.name} ({formatINR(v.balance)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Operator</label>
                  <select
                    required
                    value={ruleForm.operator_id}
                    onChange={(e) => setRuleForm((f) => ({ ...f, operator_id: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
                  >
                    {ALL_OPERATOR_CHOICES.map((op) => (
                      <option key={op} value={op}>
                        {op}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Circle (All Circles = fallback)
                  </label>
                  <select
                    value={ruleForm.circle_id}
                    onChange={(e) => setRuleForm((f) => ({ ...f, circle_id: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">All Circles (Fallback)</option>
                    {ALL_CIRCLE_CHOICES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Stock Limit (₹, Optional)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={ruleForm.stock_limit}
                    onChange={(e) => setRuleForm((f) => ({ ...f, stock_limit: e.target.value }))}
                    placeholder="Empty = Vendor Wallet Balance"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Min Amount (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="1"
                    value={ruleForm.min_amount}
                    onChange={(e) => setRuleForm((f) => ({ ...f, min_amount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Max Amount (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="1"
                    value={ruleForm.max_amount}
                    onChange={(e) => setRuleForm((f) => ({ ...f, max_amount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Vendor Margin (%)
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    max="100"
                    step="0.01"
                    value={ruleForm.vendor_margin}
                    onChange={(e) => setRuleForm((f) => ({ ...f, vendor_margin: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-col justify-end">
                  <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-emerald-800">
                      User Margin (1% Spread):
                    </span>
                    <span className="text-xs font-mono font-bold text-emerald-700">
                      {calcUserMarginPreview(ruleForm.vendor_margin).toFixed(2)}%
                    </span>
                  </div>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ruleForm.is_active}
                  onChange={(e) => setRuleForm((f) => ({ ...f, is_active: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Rule Active (participates in Highest-Margin Auto-Switch &amp; Live Stock)
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModal}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {savingModal ? 'Saving...' : ruleForm.id ? 'Update Rule' : 'Create Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Rule Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl border border-slate-200 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Delete Vendor Margin Rule?</h3>
            <p className="text-xs text-slate-600">
              Are you sure you want to delete slab <strong>#{deleteTarget.id}</strong> (
              <strong>{deleteTarget.vendor_name}</strong> ·{' '}
              <strong>{deleteTarget.operator_id}</strong> ·{' '}
              {deleteTarget.circle_id || 'All Circles'}, ₹{deleteTarget.min_amount}–₹
              {deleteTarget.max_amount})?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey === `delete-${deleteTarget.id}`}
                onClick={handleDeleteRule}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyKey === `delete-${deleteTarget.id}` ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
