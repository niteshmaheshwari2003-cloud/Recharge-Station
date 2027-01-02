import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import AdminAutoWalletToggleCard from '../AdminAutoWalletToggleCard';
import TwoFactorSettingsSection from '../TwoFactorSettingsSection';
import { formatDateTime, getApiErrorMessage } from '../../utils/formatters';

export default function AdminSettingProfileSection({ onBanner }) {
  const { refreshUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    company_name: '',
  });

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/settings/profile');
      const p = data.profile;
      setProfile(p);
      setForm({
        name: p?.name || '',
        phone: p?.phone || '',
        email: p?.email || '',
        company_name: p?.company_name || '',
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load admin profile') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/admin/settings/profile', form);
      setProfile(data.profile);
      await refreshUser();
      onBanner?.({ type: 'success', text: data.message || 'Admin profile updated.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update profile') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Admin User Profile</h2>
            <p className="text-xs text-slate-500">
              Manage Admin contact information, registered email, and company profile.
            </p>
          </div>
          {profile?.created_at && (
            <span className="text-xs text-slate-500">
              Account Created: {formatDateTime(profile.created_at)}
            </span>
          )}
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading profile...</div>
        ) : (
          <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Phone Number</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                placeholder="9876543210"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Registered Email
              </label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Company Name
              </label>
              <input
                type="text"
                value={form.company_name}
                onChange={(e) => setForm((f) => ({ ...f, company_name: e.target.value }))}
                placeholder="Recharge Station Pvt. Ltd."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>
        )}
      </div>

      <AdminAutoWalletToggleCard onBanner={onBanner} />

      <TwoFactorSettingsSection onBanner={onBanner} />
    </div>
  );
}
