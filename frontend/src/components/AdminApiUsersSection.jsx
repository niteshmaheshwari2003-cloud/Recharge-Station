import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import AutoRefreshControl from './AutoRefreshControl';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

import AdminUserEditModal from './AdminUserEditModal';

export default function AdminApiUsersSection({ vendors = [], onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [apiUsers, setApiUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [editUserId, setEditUserId] = useState(null);

  const loadApiUsers = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/api-users');
        setApiUsers(data.api_users || []);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load API users') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadApiUsers(false);
  }, [loadApiUsers]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      loadApiUsers(!refreshEvent.manual);
    }
  }, [refreshEvent, loadApiUsers]);

  async function handleToggle(u) {
    setBusyId(`toggle-${u.user_id}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put(`/admin/api-users/${u.user_id}/toggle`, {
        is_api_enabled: !u.is_api_enabled,
      });
      onBanner?.({ type: 'success', text: data.message });
      await loadApiUsers(true);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle API access') });
    } finally {
      setBusyId('');
    }
  }

  async function handleResetKey(u) {
    if (
      !window.confirm(
        `Reset / revoke Developer API key for ${u.name} (#${u.user_id})? Their existing API key will stop working immediately.`
      )
    ) {
      return;
    }
    setBusyId(`reset-${u.user_id}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post(`/admin/api-users/${u.user_id}/reset-key`);
      onBanner?.({ type: 'success', text: data.message });
      await loadApiUsers(true);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to reset API key') });
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">B2B API Users &amp; Credentials</h2>
          <p className="text-xs text-slate-500">
            Enable or disable external Developer API access per partner, inspect whitelisted IPs,
            or reset compromised API keys.
          </p>
        </div>
        <AutoRefreshControl refreshing={loading} />
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading API users...</div>
        ) : apiUsers.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No partners found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Wallet</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Key Prefix</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Whitelisted IPs
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Callback URL</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Last Used</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">API Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {apiUsers.map((u) => (
                  <tr key={u.user_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        #{u.user_id} {u.name}
                      </div>
                      <div className="text-xs text-slate-500">{u.email || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {formatINR(u.wallet_balance)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {u.api_key_prefix}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 max-w-[180px] truncate">
                      {u.whitelisted_ips || <span className="text-slate-400">Any IP</span>}
                    </td>
                    <td
                      className="px-4 py-3 font-mono text-xs text-slate-600 max-w-[180px] truncate"
                      title={u.callback_url || ''}
                    >
                      {u.callback_url || <span className="text-slate-400">-</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                      {u.last_used_at ? formatDateTime(u.last_used_at) : 'Never'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                          u.is_api_enabled
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                            : 'border-slate-300 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {u.is_api_enabled ? 'ENABLED' : 'DISABLED'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setEditUserId(u.user_id)}
                        className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                      >
                        Edit User
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `toggle-${u.user_id}`}
                        onClick={() => handleToggle(u)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold border disabled:opacity-50 ${
                          u.is_api_enabled
                            ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        {u.is_api_enabled ? 'Disable API' : 'Enable API'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `reset-${u.user_id}`}
                        onClick={() => handleResetKey(u)}
                        className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                      >
                        Reset Key
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AdminUserEditModal
        userId={editUserId}
        vendors={vendors}
        onClose={() => setEditUserId(null)}
        onSaved={() => loadApiUsers(true)}
        onBanner={onBanner}
      />
    </div>
  );
}
