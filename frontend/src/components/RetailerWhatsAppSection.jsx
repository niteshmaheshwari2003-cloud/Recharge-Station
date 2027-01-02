import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { useAuth } from '../context/AuthContext';
import StatusBadge from './StatusBadge';
import { formatDateTime, getApiErrorMessage } from '../utils/formatters';

export default function RetailerWhatsAppSection({ onBanner }) {
  const { user } = useAuth();
  const userGstMode = String(user?.gst_mode || 'P2P').toUpperCase();
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [threshold, setThreshold] = useState('2000');
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [lastAlertAt, setLastAlertAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchPrefs = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/retailer/whatsapp/preferences');
      const prefs = data.preferences || {};
      setWhatsappNumber(prefs.whatsapp_number || '');
      setThreshold(String(prefs.low_balance_threshold ?? 2000));
      setAlertsEnabled(Boolean(prefs.whatsapp_alerts_enabled));
      setLastAlertAt(prefs.last_low_balance_alert_at || null);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load alert preferences') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    fetchPrefs();
  }, [fetchPrefs]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/retailer/whatsapp/preferences', {
        whatsapp_number: whatsappNumber.trim(),
        low_balance_threshold: Number(threshold),
        whatsapp_alerts_enabled: alertsEnabled,
      });
      const prefs = data.preferences || {};
      setWhatsappNumber(prefs.whatsapp_number || '');
      setThreshold(String(prefs.low_balance_threshold ?? 2000));
      setAlertsEnabled(Boolean(prefs.whatsapp_alerts_enabled));
      onBanner?.({ type: 'success', text: 'WhatsApp alert preferences saved.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save alert preferences') });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl bg-white p-8 border border-slate-200 text-center text-sm text-slate-500">
        Loading alert preferences...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              WhatsApp Profile & Low-Balance Alerts
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Link your WhatsApp number for automatic low-balance alerts and instant bot queries.
            </p>
            <div className="mt-2.5 inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800">
              <span>GST Mode: {userGstMode}</span>
              <span className="text-indigo-500 font-normal">— Managed by Admin</span>
            </div>
          </div>
          <StatusBadge status={alertsEnabled ? 'ENABLED' : 'DISABLED'} />
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              WhatsApp Number (with country code, e.g. 919876543210)
            </label>
            <input
              type="text"
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder="919876543210"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Low-Balance Alert Threshold (₹)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div>
              <div className="text-xs font-bold text-slate-800">
                Enable Low-Balance WhatsApp Alerts
              </div>
              {lastAlertAt && (
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Last alert sent: {formatDateTime(lastAlertAt)}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setAlertsEnabled((v) => !v)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
                alertsEnabled ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-600 hover:bg-slate-700'
              }`}
            >
              {alertsEnabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </form>
      </div>

      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-3">
        <h3 className="text-sm font-bold text-slate-900">WhatsApp Bot Commands</h3>
        <p className="text-xs text-slate-500">
          Once your WhatsApp number is saved, send any of these keywords to the business number:
        </p>
        <div className="space-y-2 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="font-mono font-bold text-indigo-700">BAL</span> — Check your live wallet
            balance
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="font-mono font-bold text-indigo-700">STATUS &lt;TxnId&gt;</span> — Get
            recharge status, operator, amount, and OP Txn ID
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="font-mono font-bold text-indigo-700">LAST</span> — View your last 3
            transactions
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="font-mono font-bold text-indigo-700">HELP</span> — List available bot
            commands
          </div>
        </div>
      </div>
    </div>
  );
}
