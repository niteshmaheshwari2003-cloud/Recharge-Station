import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getApiErrorMessage } from '../../utils/formatters';

export default function AdminSettingEmailApiSection({ onBanner }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [form, setForm] = useState({
    smtp_host: '',
    smtp_port: 587,
    smtp_user: '',
    smtp_pass: '',
    smtp_from: '',
    is_active: false,
  });
  const [testForm, setTestForm] = useState({
    to_email: '',
    subject: 'Recharge Station SMTP Test',
    message: 'Hello! Your Recharge Station SMTP email delivery is working cleanly.',
  });

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data }, profileRes] = await Promise.all([
        client.get('/admin/settings/email-api'),
        client.get('/admin/settings/profile'),
      ]);
      const s = data.settings || {};
      setForm({
        smtp_host: s.smtp_host || '',
        smtp_port: Number(s.smtp_port || 587),
        smtp_user: s.smtp_user || '',
        smtp_pass: s.smtp_pass || '',
        smtp_from: s.smtp_from || '',
        is_active: Boolean(s.is_active),
      });
      setTestForm((tf) => ({
        ...tf,
        to_email: tf.to_email || profileRes.data?.profile?.email || '',
      }));
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load Email API settings') });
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
      const { data } = await client.put('/admin/settings/email-api', {
        ...form,
        smtp_port: Number(form.smtp_port) || 587,
      });
      if (data.settings) {
        setForm((f) => ({ ...f, smtp_pass: data.settings.smtp_pass || '' }));
      }
      onBanner?.({ type: 'success', text: data.message || 'SMTP settings saved.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save SMTP settings') });
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest(e) {
    e.preventDefault();
    setTesting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/settings/email-api/test', testForm);
      onBanner?.({ type: 'success', text: data.message || 'Test email executed.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to send test email') });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">SMTP / Email API Settings</h2>
            <p className="text-xs text-slate-500">
              Overrides <code className="font-mono">.env</code> SMTP when Active. Otherwise falls
              back to <code className="font-mono">.env</code> or console dev logs.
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
            {form.is_active ? 'ACTIVE' : 'INACTIVE'}
          </button>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading SMTP settings...</div>
        ) : (
          <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">SMTP_HOST</label>
              <input
                type="text"
                value={form.smtp_host}
                onChange={(e) => setForm((f) => ({ ...f, smtp_host: e.target.value }))}
                placeholder="smtp.gmail.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">SMTP_PORT</label>
              <input
                type="number"
                value={form.smtp_port}
                onChange={(e) => setForm((f) => ({ ...f, smtp_port: e.target.value }))}
                placeholder="587"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">SMTP_USER</label>
              <input
                type="text"
                value={form.smtp_user}
                onChange={(e) => setForm((f) => ({ ...f, smtp_user: e.target.value }))}
                placeholder="your@gmail.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">SMTP_PASS</label>
              <input
                type="password"
                value={form.smtp_pass}
                onChange={(e) => setForm((f) => ({ ...f, smtp_pass: e.target.value }))}
                placeholder="16-digit App Password"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 mb-1">SMTP_FROM</label>
              <input
                type="text"
                value={form.smtp_from}
                onChange={(e) => setForm((f) => ({ ...f, smtp_from: e.target.value }))}
                placeholder='"Recharge Station" <no-reply@example.com>'
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save SMTP Settings'}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Send Test Email</h3>
          <p className="text-xs text-slate-500">
            Verify live SMTP credentials or console fallback (<code className="font-mono">[EMAIL-MOCK]</code>).
          </p>
        </div>
        <form onSubmit={handleSendTest} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Recipient Email
            </label>
            <input
              type="email"
              required
              value={testForm.to_email}
              onChange={(e) => setTestForm((f) => ({ ...f, to_email: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Subject</label>
            <input
              type="text"
              required
              value={testForm.subject}
              onChange={(e) => setTestForm((f) => ({ ...f, subject: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
            {testing ? 'Sending...' : 'Send Test Email'}
          </button>
        </form>
      </div>
    </div>
  );
}
