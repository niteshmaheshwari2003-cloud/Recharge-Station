import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import StatusBadge from './StatusBadge';
import { getApiErrorMessage } from '../utils/formatters';

export default function AdminWhatsAppSettingsSection({ onBanner }) {
  const [settings, setSettings] = useState({
    bot_enabled: false,
    low_balance_alerts_enabled: false,
    alert_cooldown_hours: 6,
  });
  const [verifyToken, setVerifyToken] = useState('my_recharge_verify_token');
  const [cloudConfigured, setCloudConfigured] = useState(false);
  const [cooldownInput, setCooldownInput] = useState('6');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.protocol}//${window.location.hostname}:5000/api/v1/whatsapp/webhook`
      : 'http://127.0.0.1:5000/api/v1/whatsapp/webhook';

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/whatsapp/settings');
      const s = data.settings || {};
      setSettings({
        bot_enabled: Boolean(s.bot_enabled),
        low_balance_alerts_enabled: Boolean(s.low_balance_alerts_enabled),
        alert_cooldown_hours: Number(s.alert_cooldown_hours || 6),
      });
      setCooldownInput(String(s.alert_cooldown_hours || 6));
      setVerifyToken(data.verify_token || 'my_recharge_verify_token');
      setCloudConfigured(Boolean(data.cloud_api_configured));
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load WhatsApp settings') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  async function savePatch(patch, successMsg) {
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/whatsapp/settings', patch);
      const s = data.settings || {};
      setSettings({
        bot_enabled: Boolean(s.bot_enabled),
        low_balance_alerts_enabled: Boolean(s.low_balance_alerts_enabled),
        alert_cooldown_hours: Number(s.alert_cooldown_hours || 6),
      });
      setCooldownInput(String(s.alert_cooldown_hours || 6));
      onBanner?.({ type: 'success', text: successMsg });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update WhatsApp settings') });
    } finally {
      setSaving(false);
    }
  }

  async function copyText(key, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl bg-white p-8 border border-slate-200 text-center text-sm text-slate-500">
        Loading WhatsApp Bot settings...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              WhatsApp Bot & Low-Balance Alerts
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Configure Meta WhatsApp Business Cloud API auto-replies and proactive retailer
              low-balance notifications.
            </p>
          </div>
          <StatusBadge status={cloudConfigured ? 'LIVE' : 'DISABLED'} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-3 bg-slate-50/50">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-900">Global WhatsApp Bot</span>
                <StatusBadge status={settings.bot_enabled ? 'ENABLED' : 'DISABLED'} />
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Auto-reply to BAL, STATUS, LAST, and HELP commands via webhook.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                savePatch(
                  { bot_enabled: !settings.bot_enabled },
                  `Global WhatsApp Bot turned ${!settings.bot_enabled ? 'ON' : 'OFF'}.`
                )
              }
              className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                settings.bot_enabled
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {settings.bot_enabled ? 'Turn OFF' : 'Turn ON'}
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-3 bg-slate-50/50">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-900">Low-Balance Alerts</span>
                <StatusBadge
                  status={settings.low_balance_alerts_enabled ? 'ENABLED' : 'DISABLED'}
                />
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Alert retailers on WhatsApp when wallet drops below their threshold.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                savePatch(
                  { low_balance_alerts_enabled: !settings.low_balance_alerts_enabled },
                  `Low-Balance Alerts turned ${
                    !settings.low_balance_alerts_enabled ? 'ON' : 'OFF'
                  }.`
                )
              }
              className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                settings.low_balance_alerts_enabled
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {settings.low_balance_alerts_enabled ? 'Turn OFF' : 'Turn ON'}
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            savePatch(
              { alert_cooldown_hours: Number(cooldownInput) },
              `Alert cooldown updated to ${cooldownInput} hour(s).`
            );
          }}
          className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4"
        >
          <div className="w-56">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Alert Cooldown (Hours)
            </label>
            <input
              type="number"
              min="1"
              max="168"
              required
              value={cooldownInput}
              onChange={(e) => setCooldownInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Cooldown'}
          </button>
        </form>
      </div>

      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
        <h3 className="text-sm font-bold text-slate-900">
          Meta Developer Portal Webhook Configuration
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Callback URL
            </label>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => copyText('url', webhookUrl)}
                className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                {copiedKey === 'url' ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Verify Token
            </label>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800">
                {verifyToken}
              </code>
              <button
                type="button"
                onClick={() => copyText('token', verifyToken)}
                className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                {copiedKey === 'token' ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>
        </div>
        <p className="text-xs text-slate-500">
          {cloudConfigured
            ? 'Meta Cloud API credentials detected. Messages are sent live via graph.facebook.com.'
            : 'Meta Cloud API credentials are not set in backend .env yet — outgoing WhatsApp messages log cleanly with [WA-MOCK] in the backend console.'}
        </p>
      </div>
    </div>
  );
}
