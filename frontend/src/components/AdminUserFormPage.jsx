import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { GST_MODE_OPTIONS, GST_TYPE_OPTIONS, INDIAN_STATES } from '../utils/constants';
import { getApiErrorMessage } from '../utils/formatters';

const DEFAULT_FALLBACK_ROLES = [
  { id: 'SuperAdmin', name: 'SuperAdmin' },
  { id: 'Admin', name: 'Admin' },
  { id: 'ApiUser', name: 'ApiUser' },
  { id: 'Retailer', name: 'Retailer' },
  { id: 'TEST API', name: 'TEST API' },
  { id: 'Employee', name: 'Employee' },
];

const DEFAULT_FALLBACK_PACKAGES = [
  { id: 1, name: 'Standard' },
  { id: 2, name: 'Retailer Basic' },
  { id: 3, name: 'Silver Margin' },
  { id: 4, name: 'Gold Margin' },
  { id: 5, name: 'Platinum Distributor' },
  { id: 6, name: 'VIP B2B API' },
];

function generateUuidClient() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function createInitialFormState(defaultRoles, defaultPackages) {
  const retailerRole =
    defaultRoles.find((r) => String(r.name).toLowerCase() === 'retailer') || defaultRoles[0];
  const stdPkg =
    defaultPackages.find((p) => String(p.name).toLowerCase() === 'standard') ||
    defaultPackages[0];

  return {
    // Left Column — General Info
    company_name: '',
    firm_name: '',
    email: '',
    phone: '',
    role_id: retailerRole ? String(retailerRole.id) : '',
    role_name: retailerRole?.name || 'Retailer',
    package_id: stdPkg ? String(stdPkg.id) : '',
    package_plan: stdPkg?.name || 'Standard',
    block_amt: '0',
    state_id: '',
    address: '',
    pincode: '',
    credit_limit: '0',
    vendor_id: '',

    // Right Column — Login Info
    username: '',
    password: '',
    name: '',
    gst_number: '',
    gst_type_id: 'ALL',
    gst_mode: 'P2P',
    is_active: true,
    is_locked: false,
    is_status_check: false,
    is_logout: false,
    can_use_new_recharge: true,
    h_key: generateUuidClient(),
    h_pass: generateUuidClient(),
    recharge_callback_url: '',
    complaint_callback_url: '',

    // B2B API Key & IP whitelist
    api_key: '',
    allowed_ips: '',
    is_api_enabled: false,
  };
}

export default function AdminUserFormPage({
  userId = null,
  vendors = [],
  roles: propRoles = null,
  packages: propPackages = null,
  isModal = false,
  onCancel,
  onSaved,
  onBanner,
}) {
  const isEdit = Boolean(userId);
  const [rolesList, setRolesList] = useState(() =>
    Array.isArray(propRoles) && propRoles.length > 0 ? propRoles : DEFAULT_FALLBACK_ROLES
  );
  const [packagesList, setPackagesList] = useState(() =>
    Array.isArray(propPackages) && propPackages.length > 0
      ? propPackages
      : DEFAULT_FALLBACK_PACKAGES
  );
  const [form, setForm] = useState(() =>
    createInitialFormState(
      Array.isArray(propRoles) && propRoles.length > 0 ? propRoles : DEFAULT_FALLBACK_ROLES,
      Array.isArray(propPackages) && propPackages.length > 0
        ? propPackages
        : DEFAULT_FALLBACK_PACKAGES
    )
  );
  const [loading, setLoading] = useState(Boolean(userId));
  const [saving, setSaving] = useState(false);
  const [regenBusy, setRegenBusy] = useState('');

  const hydrateData = useCallback(async () => {
    setLoading(Boolean(userId));
    try {
      const [rolesRes, pkgsRes, userRes] = await Promise.all([
        client.get('/admin/roles').catch(() => null),
        client.get('/admin/packages').catch(() => null),
        userId ? client.get(`/admin/users/${userId}`) : Promise.resolve(null),
      ]);

      const fetchedRoles =
        Array.isArray(rolesRes?.data?.roles) && rolesRes.data.roles.length > 0
          ? rolesRes.data.roles
          : Array.isArray(propRoles) && propRoles.length > 0
          ? propRoles
          : DEFAULT_FALLBACK_ROLES;
      const fetchedPackages =
        Array.isArray(pkgsRes?.data?.packages) && pkgsRes.data.packages.length > 0
          ? pkgsRes.data.packages
          : Array.isArray(propPackages) && propPackages.length > 0
          ? propPackages
          : DEFAULT_FALLBACK_PACKAGES;

      setRolesList(fetchedRoles);
      setPackagesList(fetchedPackages);

      const u = userRes?.data?.user;
      if (u) {
        const matchedRole =
          fetchedRoles.find((r) => u.role_id && Number(r.id) === Number(u.role_id)) ||
          fetchedRoles.find(
            (r) =>
              String(r.name).toLowerCase() === String(u.role_name || u.role || '').toLowerCase()
          );
        const matchedPkg =
          fetchedPackages.find((p) => u.package_id && Number(p.id) === Number(u.package_id)) ||
          fetchedPackages.find(
            (p) =>
              String(p.name).toLowerCase() === String(u.package_plan || '').toLowerCase()
          );

        setForm({
          company_name: u.company_name || '',
          firm_name: u.firm_name || '',
          email: u.email || '',
          phone: u.contact_no || u.phone || '',
          role_id: u.role_id ? String(u.role_id) : matchedRole ? String(matchedRole.id) : '',
          role_name: matchedRole?.name || u.role_name || u.role || 'Retailer',
          package_id: u.package_id
            ? String(u.package_id)
            : matchedPkg
            ? String(matchedPkg.id)
            : '',
          package_plan: matchedPkg?.name || u.package_plan || 'Standard',
          block_amt: String(u.block_amt ?? u.block_amount ?? 0),
          state_id: u.state_id || '',
          address: u.address || '',
          pincode: u.pincode || '',
          credit_limit: String(u.credit_limit ?? 0),
          vendor_id: u.vendor_id || u.assigned_vendor_id ? String(u.vendor_id || u.assigned_vendor_id) : '',

          username: u.username || '',
          password: '',
          name: u.name || '',
          gst_number: u.gst_number || '',
          gst_type_id: u.gst_type_id || 'ALL',
          gst_mode: u.gst_mode || 'P2P',
          is_active: Boolean(u.is_active),
          is_locked: Boolean(u.is_locked),
          is_status_check: Boolean(u.is_status_check),
          is_logout: Boolean(u.is_logout),
          can_use_new_recharge:
            u.can_use_new_recharge !== undefined ? Boolean(u.can_use_new_recharge) : true,
          h_key: u.h_key || generateUuidClient(),
          h_pass: u.h_pass || generateUuidClient(),
          recharge_callback_url: u.recharge_callback_url || u.callback_url || '',
          complaint_callback_url: u.complaint_callback_url || '',
          api_key: u.api_key || '',
          allowed_ips: u.allowed_ips || '',
          is_api_enabled: Boolean(u.is_api_enabled),
        });
      } else {
        setForm(createInitialFormState(fetchedRoles, fetchedPackages));
      }
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load user details') });
    } finally {
      setLoading(false);
    }
  }, [userId, propRoles, propPackages, onBanner]);

  useEffect(() => {
    hydrateData();
  }, [hydrateData]);

  async function handleRegenerateHKey(which) {
    if (!userId) {
      setForm((p) => ({
        ...p,
        ...(which === 'h_key' ? { h_key: generateUuidClient() } : { h_pass: generateUuidClient() }),
      }));
      return;
    }
    setRegenBusy(which);
    try {
      const { data } = await client.post(`/admin/users/${userId}/regenerate-hkeys`, { which });
      setForm((p) => ({
        ...p,
        h_key: data?.h_key || p.h_key,
        h_pass: data?.h_pass || p.h_pass,
      }));
      onBanner?.({ type: 'success', text: data?.message || 'UUID regenerated.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to regenerate UUID') });
    } finally {
      setRegenBusy('');
    }
  }

  async function handleRegenerateApiKey() {
    if (!userId) return;
    setRegenBusy('api_key');
    try {
      const { data } = await client.post(`/admin/users/${userId}/regenerate-api-key`);
      if (data?.api_key) {
        setForm((p) => ({ ...p, api_key: data.api_key }));
      }
      onBanner?.({ type: 'success', text: data?.message || 'API Key regenerated.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to regenerate API key') });
    } finally {
      setRegenBusy('');
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });

    const parsedRoleId = Number(form.role_id);
    const parsedPkgId = Number(form.package_id);
    const parsedVendorId = Number(form.vendor_id);

    const payload = {
      company_name: form.company_name.trim(),
      firm_name: form.firm_name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      contact_no: form.phone.trim(),
      role_id: Number.isInteger(parsedRoleId) && parsedRoleId > 0 ? parsedRoleId : undefined,
      role_name: form.role_name || 'Retailer',
      package_id: Number.isInteger(parsedPkgId) && parsedPkgId > 0 ? parsedPkgId : undefined,
      package_plan: form.package_plan || 'Standard',
      block_amt: Number(form.block_amt || 0),
      block_amount: Number(form.block_amt || 0),
      state_id: form.state_id,
      address: form.address.trim(),
      pincode: form.pincode.trim(),
      credit_limit: Number(form.credit_limit || 0),
      vendor_id: Number.isInteger(parsedVendorId) && parsedVendorId > 0 ? parsedVendorId : null,
      assigned_vendor_id:
        Number.isInteger(parsedVendorId) && parsedVendorId > 0 ? parsedVendorId : null,

      username: form.username.trim(),
      name: form.name.trim(),
      gst_number: form.gst_number.trim(),
      gst_type_id: form.gst_type_id || 'ALL',
      gst_mode: form.gst_mode || 'P2P',
      is_active: form.is_active ? 1 : 0,
      is_locked: form.is_locked ? 1 : 0,
      is_status_check: form.is_status_check ? 1 : 0,
      is_logout: form.is_logout ? 1 : 0,
      can_use_new_recharge: form.can_use_new_recharge ? 1 : 0,
      h_key: form.h_key,
      h_pass: form.h_pass,
      recharge_callback_url: form.recharge_callback_url.trim(),
      callback_url: form.recharge_callback_url.trim(),
      complaint_callback_url: form.complaint_callback_url.trim(),
      allowed_ips: form.allowed_ips.trim(),
      is_api_enabled: form.is_api_enabled ? 1 : 0,
    };

    if (form.password.trim() !== '') {
      payload.password = form.password.trim();
    }
    if (isEdit && form.api_key.trim() !== '') {
      payload.api_key = form.api_key.trim();
    }

    try {
      const { data } = isEdit
        ? await client.put(`/admin/users/${userId}`, payload)
        : await client.post('/admin/users', payload);

      onBanner?.({
        type: 'success',
        text: data?.message || (isEdit ? `Updated user #${userId}.` : 'Created user successfully.'),
      });
      await onSaved?.(data?.user);
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, isEdit ? 'Failed to update user' : 'Failed to create user'),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 w-full">
      {!isModal && (
        <div className="rounded-xl bg-white px-5 py-4 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              {isEdit ? `Edit User (#${userId})` : 'Add User'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete B2B API Partner &amp; Retailer onboarding configuration.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            ← Back to Users
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl bg-white border border-slate-200 p-12 text-center text-sm text-slate-500">
          Loading user form...
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* LEFT COLUMN — GENERAL INFO */}
            <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
                  General Info
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    CompanyName
                  </label>
                  <input
                    type="text"
                    value={form.company_name}
                    onChange={(e) => setForm((p) => ({ ...p, company_name: e.target.value }))}
                    placeholder="Recharge Station Pvt Ltd"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    FirmName
                  </label>
                  <input
                    type="text"
                    value={form.firm_name}
                    onChange={(e) => setForm((p) => ({ ...p, firm_name: e.target.value }))}
                    placeholder="Sharma Telecom"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Id <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="partner@example.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ContactNo
                  </label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="9876543210"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    RoleId <span className="text-rose-600">*</span>
                  </label>
                  <select
                    value={form.role_id || form.role_name}
                    onChange={(e) => {
                      const val = e.target.value;
                      const picked = rolesList.find((r) => String(r.id) === val);
                      setForm((p) => ({
                        ...p,
                        role_id: picked && Number.isInteger(Number(picked.id)) ? String(picked.id) : '',
                        role_name: picked ? picked.name : val,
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
                    PackageId
                  </label>
                  <select
                    value={form.package_id || form.package_plan}
                    onChange={(e) => {
                      const val = e.target.value;
                      const picked = packagesList.find((pk) => String(pk.id) === val);
                      setForm((p) => ({
                        ...p,
                        package_id: picked ? String(picked.id) : '',
                        package_plan: picked ? picked.name : val,
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {packagesList.map((pk) => (
                      <option key={pk.id} value={String(pk.id)}>
                        {pk.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    BlockAmt (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.block_amt}
                    onChange={(e) => setForm((p) => ({ ...p, block_amt: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    StateID
                  </label>
                  <select
                    value={form.state_id}
                    onChange={(e) => setForm((p) => ({ ...p, state_id: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">--Select State--</option>
                    {INDIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Address
                  </label>
                  <input
                    type="text"
                    value={form.address}
                    onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
                    placeholder="Shop / Office full street address"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Pincode
                  </label>
                  <input
                    type="text"
                    value={form.pincode}
                    onChange={(e) => setForm((p) => ({ ...p, pincode: e.target.value }))}
                    placeholder="452001"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    CreditLimit (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.credit_limit}
                    onChange={(e) => setForm((p) => ({ ...p, credit_limit: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    VendorId
                  </label>
                  <select
                    value={form.vendor_id}
                    onChange={(e) => setForm((p) => ({ ...p, vendor_id: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">--All--</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={String(v.id)}>
                        #{v.id} - {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN — LOGIN INFO */}
            <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
                  Login Info
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    value={form.username}
                    onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
                    placeholder="b2b_partner01"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password {isEdit ? '(optional on Edit)' : <span className="text-rose-600">*</span>}
                  </label>
                  <input
                    type="password"
                    required={!isEdit}
                    minLength={isEdit ? undefined : 6}
                    value={form.password}
                    onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
                    placeholder={isEdit ? 'Leave blank to keep unchanged' : 'Min 6 characters'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Name (Full Name) <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Rahul Sharma"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GSTNumber
                  </label>
                  <input
                    type="text"
                    value={form.gst_number}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, gst_number: e.target.value.toUpperCase() }))
                    }
                    placeholder="23AABCU9603R1ZM"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GSTTYPEId
                  </label>
                  <select
                    value={form.gst_type_id}
                    onChange={(e) => setForm((p) => ({ ...p, gst_type_id: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {GST_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GST Mode <span className="text-[11px] font-normal text-slate-500">(Admin Only)</span>
                  </label>
                  <select
                    value={form.gst_mode}
                    onChange={(e) => setForm((p) => ({ ...p, gst_mode: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
                  >
                    {GST_MODE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Checkboxes Row */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center gap-5">
                {[
                  ['is_active', 'IsActive'],
                  ['is_locked', 'IsLocked'],
                  ['is_status_check', 'IsStatusCheck'],
                  ['is_logout', 'IsLogout'],
                  ['can_use_new_recharge', 'New Recharge (Web Panel)'],
                ].map(([field, label]) => (
                  <label
                    key={field}
                    className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(form[field])}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, [field]: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              {/* HKey & HPass UUID inputs */}
              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    HKey (UUID)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={form.h_key}
                      className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700"
                    />
                    <button
                      type="button"
                      disabled={regenBusy === 'h_key'}
                      onClick={() => handleRegenerateHKey('h_key')}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                    >
                      {regenBusy === 'h_key' ? '...' : 'Regenerate'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    HPass (UUID)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={form.h_pass}
                      className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700"
                    />
                    <button
                      type="button"
                      disabled={regenBusy === 'h_pass'}
                      onClick={() => handleRegenerateHKey('h_pass')}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                    >
                      {regenBusy === 'h_pass' ? '...' : 'Regenerate'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Callback URLs */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Recharge CallBack Url
                  </label>
                  <input
                    type="text"
                    value={form.recharge_callback_url}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, recharge_callback_url: e.target.value }))
                    }
                    placeholder="https://partner.com/callback?status=[SSS]&op=[OOO]&txnid=[TTT]&reqid=[RRR]&mob=[MMM]"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                  <p className="mt-1 text-[11px] font-mono text-slate-500">
                    Status=[SSS], OPtxnId=[OOO], OurTxnId=[TTT], RequesterTxnId=[RRR], Mobileno=[MMM]
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Complaint CallBack Url
                  </label>
                  <input
                    type="text"
                    value={form.complaint_callback_url}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, complaint_callback_url: e.target.value }))
                    }
                    placeholder="https://partner.com/complaint-cb?cmpid=[CMPID]&status=[SSS]&txnid=[TTT]"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                  <p className="mt-1 text-[11px] font-mono text-slate-500 leading-relaxed">
                    ComplaintId=[CMPID], Complaint-Status=[SSS], Remark=[FFF1], Comment=[FFF2], OPtxnId=[OOO], OurTxnId=[TTT], RequesterTxnId=[RRR], Mobileno=[MMM], Amount=[AAA], recharge-Status=[KKKS]
                  </p>
                </div>
              </div>

              {/* API Credentials strip (ApiKey / IP Whitelist / API Toggle) */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
                    API Key &amp; IP Whitelisting
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form.is_api_enabled)}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, is_api_enabled: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>API Access Enabled</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      ApiKey {isEdit ? '' : '(auto-generated on save)'}
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        readOnly={!isEdit}
                        value={form.api_key || (isEdit ? '' : 'Auto-generated on submit')}
                        onChange={(e) => setForm((p) => ({ ...p, api_key: e.target.value }))}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                      />
                      {isEdit && (
                        <button
                          type="button"
                          disabled={regenBusy === 'api_key'}
                          onClick={handleRegenerateApiKey}
                          className="shrink-0 rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Allowed IPs (comma separated)
                    </label>
                    <input
                      type="text"
                      value={form.allowed_ips}
                      onChange={(e) => setForm((p) => ({ ...p, allowed_ips: e.target.value }))}
                      placeholder="103.10.20.30, 127.0.0.1"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 rounded-xl bg-white border border-slate-200 px-5 py-3.5 shadow-sm">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : isEdit ? 'Save User Changes' : 'Create User'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
