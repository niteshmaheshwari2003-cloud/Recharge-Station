import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getSocket } from '../../socket';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

function calcUserMarginPreview(vm) {
  const parsed = Number.parseFloat(vm);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.max(0, Number((parsed - 1).toFixed(4)));
}

export default function AdminMarginVendorSection({ onBanner }) {
  const [rows, setRows] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [logs, setLogs] = useState([]);
  const [autoSwitchHighestMargin, setAutoSwitchHighestMargin] = useState(true);
  const [unackDropCount, setUnackDropCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');

  const loadVendorMargins = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const [marginsRes, logsRes] = await Promise.all([
          client.get('/admin/vendor-margins'),
          client.get('/admin/vendor-margin-logs', { params: { limit: 40 } }),
        ]);
        const list = marginsRes.data.vendor_margins || [];
        setRows(list);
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
          nextDrafts[`${item.vendor_id}-${item.operator_code}`] = String(
            item.vendor_margin_percent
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

  async function handleSaveMargin(row) {
    const key = `${row.vendor_id}-${row.operator_code}`;
    setBusyKey(`save-${key}`);
    onBanner?.({ type: '', text: '' });
    try {
      const nextVal = Number.parseFloat(drafts[key]);
      const { data } = await client.put('/admin/vendor-margins', {
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
        vendor_margin_percent: nextVal,
      });
      await loadVendorMargins({ silent: true });
      window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
      onBanner?.({
        type: data.is_drop ? 'error' : 'success',
        text: data.is_drop
          ? `Margin DROP logged for ${row.vendor_name} (${row.operator_code}): ${data.log?.old_margin}% → ${data.vendor_margin.vendor_margin_percent}% (User margin: ${data.vendor_margin.user_margin}%).`
          : `Updated ${row.vendor_name} (${row.operator_code}) to ${data.vendor_margin.vendor_margin_percent}% (User margin: ${data.vendor_margin.user_margin}%).`,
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
          ? 'Highest-Margin Auto-Switch ENABLED: recharges route to the active healthy vendor with highest vendor_margin.'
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
                Vendor Live Margins &amp; 1.0% Spread Protection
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
              Flat 1.0% spread (`user_margin = MAX(0, vendor_margin - 1.0)`). Low-margin operators
              (e.g. 0.50% → 0% user margin) stay active unless rejected by a user&apos;s Required Margin.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor Margin (%)</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User Margin (%)</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Failures / Cooldown</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Enabled</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((r) => {
                  const key = `${r.vendor_id}-${r.operator_code}`;
                  const draftVal = drafts[key] ?? r.vendor_margin_percent;
                  const previewUserMargin = calcUserMarginPreview(draftVal);
                  const parsedDraft = Number.parseFloat(draftVal);
                  const belowSpread = Number.isFinite(parsedDraft) && parsedDraft < 1;
                  const displayBal = Math.max(
                    Number(r.v_bal_inr || 0),
                    Number(r.balance_inr || 0)
                  );
                  return (
                    <tr key={key} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-900">{r.operator_code}</td>
                      <td className="px-4 py-3 text-slate-700">
                        <div className="font-medium text-slate-900">
                          #{r.vendor_id} {r.vendor_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Bal: {formatINR(displayBal)} {!r.vendor_is_active ? '· INACTIVE' : ''}
                        </div>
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
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-emerald-700">
                            {previewUserMargin.toFixed(2)}%
                          </span>
                          {belowSpread && (
                            <span className="rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              &lt; 1% SPREAD
                            </span>
                          )}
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
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Operator</th>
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
    </div>
  );
}
