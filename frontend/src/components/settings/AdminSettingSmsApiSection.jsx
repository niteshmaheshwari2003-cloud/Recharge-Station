import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getApiErrorMessage } from '../../utils/formatters';

export default function AdminSettingSmsApiSection({ onBanner }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [form, setForm] = useState({
    provider_name: 'MSG91 / Local Mock',
    api_url: '',
    sender_id: 'RECHEX',
    api_key: '',
    template_id: '',
    is_active: false,
  });
  const [testForm, setTestForm] = useState({
    mobile: '9876543210',
    template_id: '',
    message: 'Your Recharge Station OTP is 123456. Valid for 5 minutes.',
  });
  const [lastTestLog, setLastTestLog] = useState(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/settings/sms-api');
      const s = data.settings || {};
      setForm({
        provider_name: s.provider_name || 'MSG91 / Local Mock',
        api_url: s.api_url || '',
        sender_id: s.sender_id || 'RECHEX',
        api_key: s.api_key || '',
        template_id: s.template_id || '',
        is_active: Boolean(s.is_active),
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load SMS API settings') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/settings/sms-api', form);
      onBanner?.({ type: 'success', text: data.message || 'SMS API settings saved.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save SMS API settings') });
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest(e) {
    e.preventDefault();
    setTesting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/settings/sms-api/test', testForm);
      setLastTestLog(data.log || null);
      onBanner?.({ type: 'success', text: data.message || 'Test SMS sent.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to send test SMS') });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">SMS Gateway API Configuration</h2>
            <p className="text-xs text-slate-500">
              Supports placeholder URLs (<code className="font-mono">{'{mobile}'}</code>,{' '}
              <code className="font-mono">{'{message}'}</code>) or JSON POST endpoints. Inactive
              mode logs <code className="font-mono">[SMS-MOCK]</code> cleanly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, is_active: !f.is_active }))}
            className={`rounded-full px-3 py-1 text-xs font-bold border ${
              form.is_active
                ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                : 'border-slate-300 bg-slate-100 text-slate-700'
            }`}
          >
            {form.is_active ? 'ACTIVE' : 'INACTIVE (MOCK)'}
          </button>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading SMS settings...</div>
        ) : (
          <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Provider Name
              </label>
              <input
                type="text"
                required
                value={form.provider_name}
                onChange={(e) => setForm((f) => ({ ...f, provider_name: e.target.value }))}
                placeholder="MSG91 / TextLocal / Fast2SMS"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Sender ID</label>
              <input
                type="text"
                value={form.sender_id}
                onChange={(e) => setForm((f) => ({ ...f, sender_id: e.target.value }))}
                placeholder="RECHEX"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 mb-1">API URL</label>
              <input
                type="text"
                value={form.api_url}
                onChange={(e) => setForm((f) => ({ ...f, api_url: e.target.value }))}
                placeholder="https://api.msg91.com/api/sendhttp.php?mobiles={mobile}&message={message}&sender={sender_id}&authkey={api_key}"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">API Key</label>
              <input
                type="text"
                value={form.api_key}
                onChange={(e) => setForm((f) => ({ ...f, api_key: e.target.value }))}
                placeholder="Enter SMS gateway API key"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Default Template ID (DLT)
              </label>
              <input
                type="text"
                value={form.template_id}
                onChange={(e) => setForm((f) => ({ ...f, template_id: e.target.value }))}
                placeholder="110716..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save SMS API Settings'}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Send Test SMS</h3>
          <p className="text-xs text-slate-500">
            Tests live gateway or logs <code className="font-mono">[SMS-MOCK]</code> and stores in
            Sms List.
          </p>
        </div>
        <form onSubmit={handleSendTest} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Mobile Number
            </label>
            <input
              type="text"
              required
              value={testForm.mobile}
              onChange={(e) => setTestForm((f) => ({ ...f, mobile: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Template ID (Optional)
            </label>
            <input
              type="text"
              value={testForm.template_id}
              onChange={(e) => setTestForm((f) => ({ ...f, template_id: e.target.value }))}
              placeholder={form.template_id || 'DLT Template ID'}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Message</label>
            <textarea
              rows={3}
              required
              value={testForm.message}
              onChange={(e) => setTestForm((f) => ({ ...f, message: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={testing}
            className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {testing ? 'Sending...' : 'Send Test SMS'}
          </button>
        </form>

        {lastTestLog && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800">
              Last Log #{lastTestLog.id} · {lastTestLog.status}
            </div>
            <div className="text-slate-600">{lastTestLog.response_text}</div>
          </div>
        )}
      </div>
    </div>
  );
}
