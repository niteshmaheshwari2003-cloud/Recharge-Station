import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { getSocket } from '../socket';
import StatusBadge from './StatusBadge';
import { formatDateTime, getApiErrorMessage } from '../utils/formatters';

const ROUTING_MODES = ['AUTO_FAILOVER', 'BEST_MARGIN', 'MANUAL'];

export default function AdminSwitchesSection({
  globalRechargeEnabled,
  operatorSwitches,
  vendors,
  loadingSwitches,
  onGlobalChanged,
  onOperatorChanged,
  onBanner,
}) {
  const [savingKey, setSavingKey] = useState('');
  const [thresholdDrafts, setThresholdDrafts] = useState({});
  const [vendorMargins, setVendorMargins] = useState([]);
  const [autoSwitchHighestMargin, setAutoSwitchHighestMargin] = useState(true);
  const [marginDrafts, setMarginDrafts] = useState({});
  const [routingAlerts, setRoutingAlerts] = useState([]);
  const [loadingExtras, setLoadingExtras] = useState(true);

  const loadRoutingExtras = useCallback(async () => {
    setLoadingExtras(true);
    try {
      const [marginsRes, alertsRes] = await Promise.all([
        client.get('/admin/vendor-margins'),
        client.get('/admin/routing-alerts'),
      ]);
      const list = marginsRes.data.vendor_margins || [];
      setVendorMargins(list);
      setAutoSwitchHighestMargin(
        marginsRes.data.auto_switch_highest_margin !== undefined
          ? Boolean(marginsRes.data.auto_switch_highest_margin)
          : true
      );
      const nextDrafts = {};
      for (const row of list) {
        const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
        nextDrafts[key] = String(row.vendor_margin_percent);
      }
      setMarginDrafts(nextDrafts);
      setRoutingAlerts(alertsRes.data.alerts || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load routing data') });
    } finally {
      setLoadingExtras(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadRoutingExtras();
  }, [loadRoutingExtras]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;
    const onMargin = () => loadRoutingExtras();
    sock.on('margin:updated', onMargin);
    return () => sock.off('margin:updated', onMargin);
  }, [loadRoutingExtras]);

  useEffect(() => {
    const drafts = {};
    for (const op of operatorSwitches) {
      drafts[op.operator_code] = String(op.failover_threshold ?? 3);
    }
    setThresholdDrafts(drafts);
  }, [operatorSwitches]);

  async function handleToggleGlobal() {
    setSavingKey('global');
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/switches/global', {
        is_enabled: !globalRechargeEnabled,
      });
      onGlobalChanged?.(Boolean(data.global_recharge_enabled));
      onBanner?.({
        type: 'success',
        text: data.global_recharge_enabled
          ? 'Global recharge service resumed (LIVE).'
          : 'Global recharge service paused across the platform.',
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update global switch') });
    } finally {
      setSavingKey('');
    }
  }

  async function handleUpdateOperator(operatorCode, payload) {
    setSavingKey(`op-${operatorCode}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put(`/admin/switches/operator/${operatorCode}`, payload);
      onOperatorChanged?.(data.operator);
      onBanner?.({
        type: 'success',
        text: `Updated ${operatorCode}: ${data.operator.is_enabled ? 'ENABLED' : 'STOPPED'} (${
          data.operator.routing_mode
        }).`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, `Failed to update ${operatorCode} switch`),
      });
    } finally {
      setSavingKey('');
    }
  }

  async function handleSaveVendorMargin(row) {
    const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
    setSavingKey(`vm-${key}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/vendor-margins', {
        rule_id: row.id || undefined,
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
        vendor_margin_percent: Number(marginDrafts[key]),
      });
      setVendorMargins((prev) =>
        prev.map((item) =>
          (row.id ? item.id === row.id : item.vendor_id === row.vendor_id && item.operator_code === row.operator_code)
            ? data.vendor_margin
            : item
        )
      );
      onBanner?.({
        type: 'success',
        text: `Saved ${row.vendor_name} (${row.operator_code}) margin: ${data.vendor_margin.vendor_margin_percent}%.`,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update vendor margin') });
    } finally {
      setSavingKey('');
    }
  }

  async function handleToggleVendorMargin(row) {
    const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
    setSavingKey(`vm-${key}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/vendor-margins', {
        rule_id: row.id || undefined,
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
        is_enabled: !row.is_enabled,
      });
      setVendorMargins((prev) =>
        prev.map((item) =>
          (row.id ? item.id === row.id : item.vendor_id === row.vendor_id && item.operator_code === row.operator_code)
            ? data.vendor_margin
            : item
        )
      );
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle vendor-operator') });
    } finally {
      setSavingKey('');
    }
  }

  async function handleResetCooldown(row) {
    const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
    setSavingKey(`reset-${key}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/vendor-margins/reset-cooldown', {
        rule_id: row.id || undefined,
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
      });
      setVendorMargins((prev) =>
        prev.map((item) =>
          (row.id ? item.id === row.id : item.vendor_id === row.vendor_id && item.operator_code === row.operator_code)
            ? data.vendor_margin
            : item
        )
      );
      onBanner?.({
        type: 'success',
        text: `Cooldown cleared for ${row.vendor_name} (${row.operator_code}).`,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to reset cooldown') });
    } finally {
      setSavingKey('');
    }
  }

  async function handleToggleAutoSwitchHighest() {
    setSavingKey('auto-switch-highest');
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/routing-auto-switch', {
        auto_switch_highest_margin: !autoSwitchHighestMargin,
      });
      setAutoSwitchHighestMargin(Boolean(data.auto_switch_highest_margin));
      onBanner?.({
        type: 'success',
        text: data.auto_switch_highest_margin
          ? 'Highest-Margin Auto-Switch routing ENABLED.'
          : 'Highest-Margin Auto-Switch routing DISABLED.',
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle auto-switch') });
    } finally {
      setSavingKey('');
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-bold text-slate-900">Global Master Recharge Switch</h2>
            <StatusBadge status={globalRechargeEnabled ? 'LIVE' : 'PAUSED'} />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Instantly pause or resume all incoming recharge requests across every operator and partner.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={savingKey === 'auto-switch-highest'}
            onClick={handleToggleAutoSwitchHighest}
            className={`rounded-xl border px-4 py-2.5 text-xs font-bold shadow-sm disabled:opacity-50 ${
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
            disabled={savingKey === 'global'}
            onClick={handleToggleGlobal}
            className={`rounded-xl px-5 py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-50 ${
              globalRechargeEnabled
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {savingKey === 'global'
              ? 'Updating...'
              : globalRechargeEnabled
              ? 'Turn Global OFF (Pause All)'
              : 'Turn Global ON (Resume All)'}
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">
            Operator Switches & Smart Routing Rules
          </h2>
          <p className="text-xs text-slate-500">
            Configure MANUAL, AUTO_FAILOVER, or BEST_MARGIN routing, primary/backup vendors, and failure thresholds.
          </p>
        </div>

        {loadingSwitches ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading switches...</div>
        ) : operatorSwitches.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No operator switches found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Routing Mode</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Primary Vendor
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Backup Vendor
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Failure Threshold
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Toggle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {operatorSwitches.map((op) => {
                  const busy = savingKey === `op-${op.operator_code}`;
                  return (
                    <tr key={op.operator_code} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-900">{op.operator_code}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={op.is_enabled ? 'ENABLED' : 'STOPPED'} />
                      </td>
                      <td className="px-4 py-3">
                        <select
                          disabled={busy}
                          value={op.routing_mode || 'AUTO_FAILOVER'}
                          onChange={(e) =>
                            handleUpdateOperator(op.operator_code, {
                              routing_mode: e.target.value,
                            })
                          }
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
                        >
                          {ROUTING_MODES.map((mode) => (
                            <option key={mode} value={mode}>
                              {mode}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          disabled={busy}
                          value={op.primary_vendor_id || ''}
                          onChange={(e) =>
                            handleUpdateOperator(op.operator_code, {
                              primary_vendor_id: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="">Auto (Highest Priority)</option>
                          {vendors.map((v) => (
                            <option key={v.id} value={v.id}>
                              #{v.id} - {v.name} {!v.is_active ? '(Inactive)' : ''}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          disabled={busy}
                          value={op.backup_vendor_id || ''}
                          onChange={(e) =>
                            handleUpdateOperator(op.operator_code, {
                              backup_vendor_id: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="">None</option>
                          {vendors.map((v) => (
                            <option key={v.id} value={v.id}>
                              #{v.id} - {v.name} {!v.is_active ? '(Inactive)' : ''}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="1"
                            max="50"
                            value={thresholdDrafts[op.operator_code] ?? '3'}
                            onChange={(e) =>
                              setThresholdDrafts((prev) => ({
                                ...prev,
                                [op.operator_code]: e.target.value,
                              }))
                            }
                            className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleUpdateOperator(op.operator_code, {
                                failover_threshold: Number(thresholdDrafts[op.operator_code]),
                              })
                            }
                            className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Set
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleUpdateOperator(op.operator_code, {
                              is_enabled: !op.is_enabled,
                            })
                          }
                          className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                            op.is_enabled
                              ? 'bg-rose-600 hover:bg-rose-700'
                              : 'bg-emerald-600 hover:bg-emerald-700'
                          }`}
                        >
                          {op.is_enabled ? 'Turn OFF' : 'Turn ON'}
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

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Vendor-wise Margin & Failover Status
            </h2>
            <p className="text-xs text-slate-500">
              Set vendor commission margins per operator, monitor consecutive failures, and clear cooldowns.
            </p>
          </div>
          <button
            type="button"
            onClick={loadRoutingExtras}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Refresh Status
          </button>
        </div>

        {loadingExtras ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Loading vendor margins...
          </div>
        ) : vendorMargins.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No vendor margin records found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor Margin (%)</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User Margin (1% Spread)</th>
                  <th className="px-4 py-3 text-center font-semibold text-slate-600">
                    Consecutive Failures
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Cooldown Status
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Active</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {vendorMargins.map((row) => {
                  const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
                  return (
                    <tr key={key} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        #{row.vendor_id} {row.vendor_name}
                        {row.circle_id && (
                          <div className="text-[11px] font-normal text-slate-500">
                            {row.circle_id} · ₹{row.min_amount}–₹{row.max_amount}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-800">{row.operator_code}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            value={marginDrafts[key] ?? '0'}
                            onChange={(e) =>
                              setMarginDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            className="w-20 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                          />
                          <button
                            type="button"
                            disabled={savingKey === `vm-${key}`}
                            onClick={() => handleSaveVendorMargin(row)}
                            className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            Save
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-bold text-emerald-700">
                        {Math.max(
                          0,
                          Number((Number.parseFloat(marginDrafts[key] ?? row.vendor_margin_percent ?? 0) - 1).toFixed(4))
                        ).toFixed(2)}
                        %
                        {Number.parseFloat(marginDrafts[key] ?? row.vendor_margin_percent ?? 0) < 1 && (
                          <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                            &lt;1%
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-slate-800">
                        {row.consecutive_failures}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={row.is_cooling_down ? 'COOLING DOWN' : 'READY'} />
                          {row.is_cooling_down && (
                            <button
                              type="button"
                              disabled={savingKey === `reset-${key}`}
                              onClick={() => handleResetCooldown(row)}
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={savingKey === `vm-${key}`}
                          onClick={() => handleToggleVendorMargin(row)}
                          className={`rounded-lg px-3 py-1 text-xs font-semibold border ${
                            row.is_enabled
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {row.is_enabled ? 'Enabled' : 'Disabled'}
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

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Recent Auto-Failover Alerts</h2>
          <span className="text-xs text-slate-500">Latest {routingAlerts.length} event(s)</span>
        </div>
        {routingAlerts.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">
            No auto-failover events recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {routingAlerts.map((alert) => (
              <div
                key={alert.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-bold text-indigo-700">{alert.operator_code}</span>{' '}
                  <span className="text-slate-700">
                    shifted from{' '}
                    <span className="font-semibold">
                      {alert.from_vendor_name || `Vendor #${alert.from_vendor_id}`}
                    </span>{' '}
                    →{' '}
                    <span className="font-semibold">
                      {alert.to_vendor_name ||
                        (alert.to_vendor_id ? `Vendor #${alert.to_vendor_id}` : 'No fallback')}
                    </span>
                  </span>
                  <div className="text-slate-500 mt-0.5">{alert.reason}</div>
                </div>
                <div className="text-slate-400">{formatDateTime(alert.created_at)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
