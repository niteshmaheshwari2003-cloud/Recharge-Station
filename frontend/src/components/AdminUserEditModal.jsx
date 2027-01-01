import { useEffect, useState } from 'react';
import client from '../api/client';
import { getApiErrorMessage } from '../utils/formatters';

const PACKAGE_PLAN_OPTIONS = [
  'Standard',
  'Retailer Basic',
  'Silver Margin',
  'Gold Margin',
  'Platinum Distributor',
  'VIP B2B API',
];

const CALLBACK_PLACEHOLDERS = [
  { token: '[SSS]', label: 'Status' },
  { token: '[OOO]', label: 'Operator' },
  { token: '[TTT]', label: 'TxnId' },
  { token: '[RRR]', label: 'OpRef' },
  { token: '[MMM]', label: 'Mobile' },
  { token: '[AAA]', label: 'Amount' },
];

const DEFAULT_FALLBACK_ROLES = [
  { id: 'SuperAdmin', name: 'SuperAdmin' },
  { id: 'Admin', name: 'Admin' },
  { id: 'ApiUser', name: 'ApiUser' },
  { id: 'Retailer', name: 'Retailer' },
  { id: 'TEST API', name: 'TEST API' },
  { id: 'Employee', name: 'Employee' },
];

export default function AdminUserEditModal({
  userId,
  vendors = [],
  roles: propRoles = null,
  onClose,
  onSaved,
  onBanner,
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [copiedToken, setCopiedToken] = useState('');
  const [rolesList, setRolesList] = useState(() =>
    Array.isArray(propRoles) && propRoles.length > 0 ? propRoles : DEFAULT_FALLBACK_ROLES
  );
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    username: '',
    role: 'RETAILER',
    role_id: '',
    package_plan: 'Standard',
    block_amount: 0,
    credit_limit: 0,
    is_active: true,
    is_locked: false,
    assigned_vendor_id: '',
    api_key: '',
    h_key: '',
    h_pass: '',
    allowed_ips: '',
    is_api_enabled: false,
    callback_url: '',
    complaint_callback_url: '',
    dmt_callback_url: '',
  });

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      client.get(`/admin/users/${userId}`),
      client.get('/admin/roles').catch(() => null),
    ])
      .then(([userRes, rolesRes]) => {
        if (cancelled) return;
        const fetchedRoles = rolesRes?.data?.roles;
        if (Array.isArray(fetchedRoles) && fetchedRoles.length > 0) {
          setRolesList(fetchedRoles);
        } else if (Array.isArray(propRoles) && propRoles.length > 0) {
          setRolesList(propRoles);
        }
        const u = userRes?.data?.user;
        if (!u) return;
        const activeRoles =
          Array.isArray(fetchedRoles) && fetchedRoles.length > 0 ? fetchedRoles : rolesList;
        const matchedRole =
          activeRoles.find((r) => u.role_id && Number(r.id) === Number(u.role_id)) ||
          activeRoles.find(
            (r) =>
              String(r.name).toLowerCase() === String(u.role_name || u.role || '').toLowerCase()
          );
        setForm({
          name: u.name || '',
          email: u.email || '',
          phone: u.phone || '',
          username: u.username || '',
          role: matchedRole?.name || u.role_name || u.role || 'Retailer',
          role_id: u.role_id ? String(u.role_id) : matchedRole ? String(matchedRole.id) : '',
          package_plan: u.package_plan || 'Standard',
          block_amount: Number(u.block_amount ?? 0),
          credit_limit: Number(u.credit_limit ?? 0),
          is_active: Boolean(u.is_active),
          is_locked: Boolean(u.is_locked),
          assigned_vendor_id: u.assigned_vendor_id ? String(u.assigned_vendor_id) : '',
          api_key: u.api_key || '',
          h_key: u.h_key || '',
          h_pass: u.h_pass || '',
          allowed_ips: u.allowed_ips || '',
          is_api_enabled: Boolean(u.is_api_enabled),
          callback_url: u.callback_url || '',
          complaint_callback_url: u.complaint_callback_url || '',
          dmt_callback_url: u.dmt_callback_url || '',
        });
      })
      .catch((err) => {
        if (!cancelled) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load user details') });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userId, onBanner, propRoles]);

  if (!userId) return null;

  async function handleRegenerateKey() {
    setRegenerating(true);
    try {
      const { data } = await client.post(`/admin/users/${userId}/regenerate-api-key`);
      if (data?.api_key) {
        setForm((prev) => ({ ...prev, api_key: data.api_key }));
      }
      onBanner?.({ type: 'success', text: data?.message || 'API Key regenerated.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to regenerate API key') });
    } finally {
      setRegenerating(false);
    }
  }

  function handleCopyPlaceholder(token) {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(token).catch(() => {});
    }
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(''), 1200);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const parsedRoleId = Number(form.role_id);
      const payload = {
        ...form,
        role_id: Number.isInteger(parsedRoleId) && parsedRoleId > 0 ? parsedRoleId : undefined,
        role_name: form.role || undefined,
        block_amount: Number(form.block_amount || 0),
        credit_limit: Number(form.credit_limit || 0),
        assigned_vendor_id: form.assigned_vendor_id ? Number(form.assigned_vendor_id) : null,
        is_active: form.is_active ? 1 : 0,
        is_locked: form.is_locked ? 1 : 0,
        is_api_enabled: form.is_api_enabled ? 1 : 0,
      };
      const { data } = await client.put(`/admin/users/${userId}`, payload);
      onBanner?.({
        type: 'success',
        text: data?.message || `Updated user #${userId}.`,
      });
      await onSaved?.(data?.user);
      onClose?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update user') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-3 sm:px-4">
      <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-6 py-4 text-white">
          <div>
            <h3 className="text-base sm:text-lg font-bold">
              Edit User &amp; B2B API Configuration (#{userId})
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              Manage profile, role, block/credit limits, API credentials, IP whitelist, and webhook URLs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1 text-sm font-bold text-slate-300 hover:bg-white/15 hover:text-white"
            aria-label="Close edit user modal"
          >
            ✕
          </button>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading user profile...</div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* 1. General Info */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                  1. General Info
                </h4>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form.is_active)}
                      onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>IsActive ({form.is_active ? 'ON' : 'OFF'})</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form.is_locked)}
                      onChange={(e) => setForm((p) => ({ ...p, is_locked: e.target.checked }))}
                      className="rounded border-slate-300 text-rose-600"
                    />
                    <span>IsLocked ({form.is_locked ? 'LOCKED' : 'NO'})</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Name <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Contact Number
                  </label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="9876543210"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    value={form.username}
                    onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
                    placeholder="b2b_partner01"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                  <select
                    value={form.role_id || form.role}
                    onChange={(e) => {
                      const val = e.target.value;
                      const picked = rolesList.find((r) => String(r.id) === val);
                      setForm((p) => ({
                        ...p,
                        role_id: picked && Number.isInteger(Number(picked.id)) ? String(picked.id) : '',
                        role: picked ? picked.name : val,
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {rolesList.map((r) => (
                      <option key={r.id} value={String(r.id)}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Package / Margin Plan
                  </label>
                  <select
                    value={form.package_plan}
                    onChange={(e) => setForm((p) => ({ ...p, package_plan: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {PACKAGE_PLAN_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    BlockAmt (Min Bal ₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.block_amount}
                    onChange={(e) => setForm((p) => ({ ...p, block_amount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Credit Limit (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.credit_limit}
                    onChange={(e) => setForm((p) => ({ ...p, credit_limit: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Assigned Vendor
                  </label>
                  <select
                    value={form.assigned_vendor_id}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, assigned_vendor_id: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">--All--</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        #{v.id} - {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* 2. API Credentials & Security */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  2. API Credentials &amp; Security
                </h4>
                <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.is_api_enabled)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, is_api_enabled: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>API Access Enabled</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ApiKey
                  </label>
                  <input
                    type="text"
                    value={form.api_key}
                    onChange={(e) => setForm((p) => ({ ...p, api_key: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <button
                    type="button"
                    disabled={regenerating}
                    onClick={handleRegenerateKey}
                    className="w-full rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {regenerating ? 'Regenerating...' : 'Regenerate ApiKey'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    HKey (optional secret)
                  </label>
                  <input
                    type="text"
                    value={form.h_key}
                    onChange={(e) => setForm((p) => ({ ...p, h_key: e.target.value }))}
                    placeholder="Optional header key"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    HPass (optional password)
                  </label>
                  <input
                    type="text"
                    value={form.h_pass}
                    onChange={(e) => setForm((p) => ({ ...p, h_pass: e.target.value }))}
                    placeholder="Optional secret password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    IP Whitelisting (allowed_ips)
                  </label>
                  <input
                    type="text"
                    value={form.allowed_ips}
                    onChange={(e) => setForm((p) => ({ ...p, allowed_ips: e.target.value }))}
                    placeholder="103.10.20.30, 127.0.0.1"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {/* 3. Callback / Webhook URLs */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  3. Callback / Webhook URLs
                </h4>
                {copiedToken && (
                  <span className="text-[11px] font-bold text-emerald-700">
                    Copied {copiedToken}!
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50/70 p-2">
                {CALLBACK_PLACEHOLDERS.map((ph) => (
                  <button
                    key={ph.token}
                    type="button"
                    onClick={() => handleCopyPlaceholder(ph.token)}
                    className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-indigo-100"
                  >
                    <code className="font-mono font-bold text-indigo-700">{ph.token}</code>
                    <span className="text-slate-500">({ph.label})</span>
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Recharge Callback URL
                </label>
                <input
                  type="text"
                  value={form.callback_url}
                  onChange={(e) => setForm((p) => ({ ...p, callback_url: e.target.value }))}
                  placeholder="https://partner-site.com/callback?status=[SSS]&op=[OOO]&txnid=[TTT]&opid=[RRR]&mob=[MMM]&amt=[AAA]"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Complaint Callback URL
                </label>
                <input
                  type="text"
                  value={form.complaint_callback_url}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, complaint_callback_url: e.target.value }))
                  }
                  placeholder="https://partner-site.com/complaint-callback?status=[SSS]&txnid=[TTT]&opid=[RRR]"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  DMT Callback URL
                </label>
                <input
                  type="text"
                  value={form.dmt_callback_url}
                  onChange={(e) => setForm((p) => ({ ...p, dmt_callback_url: e.target.value }))}
                  placeholder="https://partner-site.com/dmt-callback?status=[SSS]&txnid=[TTT]&utr=[RRR]"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-blue-700 px-5 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save User Settings'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
