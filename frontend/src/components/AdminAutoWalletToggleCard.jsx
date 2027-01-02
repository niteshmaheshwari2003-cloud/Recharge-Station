import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { getSocket } from '../socket';
import { getApiErrorMessage } from '../utils/formatters';

export default function AdminAutoWalletToggleCard({ onBanner, compact = false }) {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadSetting = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/van-settings');
      setEnabled(Boolean(data?.auto_wallet_load_enabled));
    } catch {
      // Fallback to /admin/settings/payment if permission is scoped to settings
      try {
        const { data } = await client.get('/admin/settings/payment');
        setEnabled(Boolean(data?.auto_wallet_load_enabled));
      } catch {
        setEnabled(false);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSetting();
  }, [loadSetting]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;
    const handleSync = (payload) => {
      if (payload?.auto_wallet_load_enabled !== undefined) {
        setEnabled(Boolean(payload.auto_wallet_load_enabled));
      }
    };
    sock.on('fund-settings:updated', handleSync);
    return () => {
      sock.off('fund-settings:updated', handleSync);
    };
  }, []);

  async function handleToggle() {
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    const nextValue = !enabled;
    try {
      let resp;
      try {
        resp = await client.put('/admin/van-settings', {
          auto_wallet_load_enabled: nextValue,
        });
      } catch {
        resp = await client.put('/admin/settings/payment', {
          auto_wallet_load_enabled: nextValue,
        });
      }
      const saved = Boolean(resp.data?.auto_wallet_load_enabled);
      setEnabled(saved);
      onBanner?.({
        type: 'success',
        text:
          resp.data?.message ||
          `Instant Auto Wallet Load (IMPS / NEFT / RTGS) ${saved ? 'enabled' : 'disabled'}.`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to update Auto Wallet Load setting'),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className={`rounded-xl bg-white border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4 ${
        compact ? 'px-5 py-3.5' : 'p-6'
      }`}
    >
      <div className="space-y-1 max-w-2xl">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            Instant Auto Wallet Load (IMPS / NEFT / RTGS)
          </h3>
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
              enabled
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
          >
            {loading ? 'Loading...' : enabled ? 'ON · Live for Users' : 'OFF · Hidden from Users'}
          </span>
        </div>
        <p className="text-xs text-slate-500">
          Enable this only after linking your live virtual bank account / webhook.
        </p>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        disabled={loading || saving}
        onClick={handleToggle}
        className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors disabled:opacity-50 ${
          enabled
            ? 'bg-emerald-600 text-white hover:bg-emerald-700'
            : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
        }`}
      >
        <span
          className={`inline-block h-3 w-3 rounded-full transition-transform ${
            enabled ? 'bg-white' : 'bg-slate-500'
          }`}
        />
        <span>{saving ? 'Saving...' : enabled ? 'ON' : 'OFF'}</span>
      </button>
    </div>
  );
}
