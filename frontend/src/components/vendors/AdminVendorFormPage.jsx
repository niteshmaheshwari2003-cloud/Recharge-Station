import { useState } from 'react';

const PLACEHOLDER_COLUMNS = [
  [
    { token: '[UUU]', desc: 'Vendor user id' },
    { token: '[PPP]', desc: 'Vendor password' },
    { token: '[RRR]', desc: 'Token/Remark/Key' },
    { token: '[MMM]', desc: 'MobileNo/Number (Prepaid/BillPay)' },
    { token: '[HHH]', desc: 'Account (BillPay)' },
    { token: '[NNN]', desc: 'Account other (BillPay)' },
    { token: '[VVV]', desc: 'Vendor transaction number' },
    { token: '[OOO]', desc: 'Operator code' },
    { token: '[CMPID]', desc: 'Complaint Id' },
  ],
  [
    { token: '[CCC]', desc: 'Circle code' },
    { token: '[AAA]', desc: 'Amount' },
    { token: '[EEE]', desc: 'Extra Url (in Vendor Opcode Setting)' },
    { token: '[DDD]', desc: 'Extra Parameter/data (in Vendor Opcode Setting)' },
    { token: '[TTT]', desc: 'Reference transaction number (OurTxnId)' },
    { token: '[FFF1]', desc: 'optional1' },
    { token: '[FFF2]', desc: 'optional2' },
    { token: '[FFF3]', desc: 'optional3' },
  ],
  [
    { token: '[FFF4]', desc: 'optional4' },
    { token: '[FFFT]', desc: 'Current date time' },
    { token: '[FFFR]', desc: 'Random Key for API' },
    { token: '[KKKN]', desc: 'Lapu number' },
    { token: '[KKKP]', desc: 'Lapu password' },
    { token: '[KKKS]', desc: 'Lapu pin' },
    { token: '[KKK1]', desc: 'Lapu optional-1' },
    { token: '[KKK2]', desc: 'Lapu optional-2' },
    { token: '[VVT]', desc: 'Request Date' },
  ],
];

export const DEFAULT_VENDOR_URL_ROWS = [
  {
    id: 1,
    url_type: 'RechargeRequest',
    url: '',
    method: 'POST',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
  {
    id: 2,
    url_type: 'BalanceCheck',
    url: '',
    method: 'GET',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
  {
    id: 3,
    url_type: 'StatusCheck',
    url: '',
    method: 'GET',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
  {
    id: 4,
    url_type: 'CallBack',
    url: '/api/webhooks/vendor/<id>',
    method: 'GET',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
  {
    id: 5,
    url_type: 'Validation',
    url: '',
    method: 'GET',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
  {
    id: 6,
    url_type: 'ComplainRequest',
    url: '',
    method: 'GET',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
  {
    id: 7,
    url_type: 'ComplainStatus',
    url: '',
    method: 'GET',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
  {
    id: 8,
    url_type: 'Complaint Callback',
    url: '/api/webhooks/vendor/<id>/complaint',
    method: 'GET',
    response_type: 'JSON (application/json)',
    post_parameter: '',
  },
];

const RESPONSE_TYPE_OPTIONS = [
  'JSON (application/json)',
  'XML',
  'TEXT',
  'FormData (application/x-www-form-urlencoded)',
];

function normalizeResponseOption(raw) {
  const u = String(raw || '').toUpperCase();
  if (u === 'XML' || u.includes('XML')) return 'XML';
  if (u === 'TEXT') return 'TEXT';
  if (u.includes('FORMDATA') || u.includes('X-WWW-FORM-URLENCODED')) {
    return 'FormData (application/x-www-form-urlencoded)';
  }
  return 'JSON (application/json)';
}

export default function AdminVendorFormPage({
  editingVendorId = null,
  vendorForm,
  setVendorForm,
  saving = false,
  onSubmit,
  onCancel,
}) {
  const [bannerCollapsed, setBannerCollapsed] = useState(false);
  const [copiedToken, setCopiedToken] = useState('');

  const urlRows =
    Array.isArray(vendorForm.vendor_urls) && vendorForm.vendor_urls.length === 8
      ? vendorForm.vendor_urls
      : DEFAULT_VENDOR_URL_ROWS;

  function handleCopyToken(token) {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(token).catch(() => {});
    }
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(''), 1200);
  }

  function updateUrlRow(idx, field, value) {
    setVendorForm((prev) => {
      const currentRows =
        Array.isArray(prev.vendor_urls) && prev.vendor_urls.length === 8
          ? prev.vendor_urls
          : DEFAULT_VENDOR_URL_ROWS.map((r) => ({ ...r }));
      const nextRows = currentRows.map((row, i) =>
        i === idx ? { ...row, [field]: value } : row
      );
      const changed = nextRows[idx];
      const next = { ...prev, vendor_urls: nextRows };

      if (changed.url_type === 'RechargeRequest') {
        if (field === 'url') next.api_url = value;
        if (field === 'method') next.recharge_method = value;
        if (field === 'response_type') next.recharge_response_type = value;
        if (field === 'post_parameter') next.recharge_post_params = value;
      } else if (changed.url_type === 'BalanceCheck') {
        if (field === 'url') next.balance_check_url = value;
        if (field === 'method') next.balance_method = value;
        if (field === 'response_type') next.balance_response_type = value;
        if (field === 'post_parameter') next.balance_post_params = value;
      } else if (changed.url_type === 'StatusCheck') {
        if (field === 'url') next.status_check_url = value;
        if (field === 'method') next.status_method = value;
        if (field === 'response_type') next.status_response_type = value;
        if (field === 'post_parameter') next.status_post_params = value;
      } else if (changed.url_type === 'ComplainRequest' && field === 'url') {
        next.complaint_api_url = value;
      }
      return next;
    });
  }

  return (
    <div className="space-y-4 w-full">
      {/* Header bar */}
      <div className="rounded-xl bg-white px-5 py-4 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            {editingVendorId ? `Edit Vendor (#${editingVendorId})` : 'Add Vendor'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure vendor credentials, request controls, and dynamic API URL templates.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          ← Back to Vendor List
        </button>
      </div>

      {/* 1. Top Placeholder Reference Banner */}
      <div className="rounded-xl border border-indigo-200 bg-indigo-50/75 shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-indigo-100/70 border-b border-indigo-200">
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-950">
              Dynamic URL Placeholders Reference (Click any token to copy)
            </span>
            {copiedToken && (
              <span className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                Copied {copiedToken}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setBannerCollapsed((v) => !v)}
            className="rounded border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-800 hover:bg-indigo-50"
          >
            {bannerCollapsed ? 'Show Placeholders ▼' : 'Hide ▲'}
          </button>
        </div>

        {!bannerCollapsed && (
          <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            {PLACEHOLDER_COLUMNS.map((col, colIdx) => (
              <div key={colIdx} className="space-y-1.5">
                {col.map((item) => (
                  <div key={item.token} className="flex items-start gap-2 leading-snug">
                    <button
                      type="button"
                      onClick={() => handleCopyToken(item.token)}
                      title={`Copy ${item.token}`}
                      className="shrink-0 rounded border border-indigo-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-bold text-indigo-700 hover:bg-indigo-600 hover:text-white transition-colors"
                    >
                      {item.token}
                    </button>
                    <span className="text-slate-700 pt-0.5">{item.desc}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Two-Column Form Layout */}
      <form onSubmit={onSubmit} className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Panel — Vendor Info */}
        <div className="xl:col-span-4 rounded-xl bg-white border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
              Vendor Info
            </h3>
            <label className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(vendorForm.is_active)}
                onChange={(e) =>
                  setVendorForm((prev) => ({ ...prev, is_active: e.target.checked }))
                }
                className="rounded border-slate-300 text-emerald-600"
              />
              <span className={vendorForm.is_active ? 'text-emerald-700' : 'text-slate-500'}>
                {vendorForm.is_active ? 'Active' : 'Inactive'}
              </span>
            </label>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Vendor Name <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                value={vendorForm.name}
                onChange={(e) => setVendorForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g., Cyrus Recharge / Ezytm"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vendor Type
                </label>
                <select
                  value={vendorForm.vendor_type || 'WebApi'}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, vendor_type: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="WebApi">WebApi</option>
                  <option value="LapuApi">LapuApi</option>
                  <option value="Demo">Demo</option>
                  <option value="DefaultFailed">DefaultFailed</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Priority (1 = Top)
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={vendorForm.priority ?? 1}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, priority: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vendor LoginId <span className="font-mono text-indigo-600">[UUU]</span>
                </label>
                <input
                  type="text"
                  value={vendorForm.login_id || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, login_id: e.target.value }))
                  }
                  placeholder="Login / User ID"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vendor Password <span className="font-mono text-indigo-600">[PPP]</span>
                </label>
                <input
                  type="text"
                  value={vendorForm.api_password || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, api_password: e.target.value }))
                  }
                  placeholder="API Password"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Optional / API Token <span className="font-mono text-indigo-600">[RRR]</span>
                </label>
                <input
                  type="text"
                  value={vendorForm.api_token || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, api_token: e.target.value }))
                  }
                  placeholder="Token / Remark Key"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Block Amount (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={vendorForm.min_amount ?? '0.00'}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, min_amount: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Check
                </label>
                <input
                  type="number"
                  min="0"
                  value={vendorForm.check_count ?? 0}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, check_count: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono text-center"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Callback
                </label>
                <input
                  type="number"
                  min="0"
                  value={vendorForm.callback_delay ?? 0}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, callback_delay: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono text-center"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Resend
                </label>
                <input
                  type="number"
                  min="0"
                  value={vendorForm.resend_count ?? 0}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, resend_count: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono text-center"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  ReqGap
                </label>
                <input
                  type="number"
                  min="0"
                  value={vendorForm.req_gap ?? 0}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, req_gap: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono text-center"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Contact Person
                </label>
                <input
                  type="text"
                  value={vendorForm.contact_person || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, contact_person: e.target.value }))
                  }
                  placeholder="Account manager name"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Contact No.
                </label>
                <input
                  type="text"
                  value={vendorForm.contact_no || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, contact_no: e.target.value }))
                  }
                  placeholder="9876543210"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email-Id
                </label>
                <input
                  type="email"
                  value={vendorForm.email_id || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, email_id: e.target.value }))
                  }
                  placeholder="support@vendor.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  RequestDate <span className="font-mono text-indigo-600">[VVT]</span>
                </label>
                <input
                  type="text"
                  value={vendorForm.request_date || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, request_date: e.target.value }))
                  }
                  placeholder="YYYY-MM-DD"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Full Address
              </label>
              <textarea
                rows={2}
                value={vendorForm.full_address || ''}
                onChange={(e) =>
                  setVendorForm((prev) => ({ ...prev, full_address: e.target.value }))
                }
                placeholder="Office / Company address..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Low Bal Alert (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={vendorForm.low_bal_alert ?? 1000}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, low_bal_alert: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  x-api-key Header
                </label>
                <input
                  type="text"
                  value={vendorForm.api_key || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, api_key: e.target.value }))
                  }
                  placeholder="Optional header key"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Remark / Note
              </label>
              <input
                type="text"
                value={vendorForm.remark || ''}
                onChange={(e) =>
                  setVendorForm((prev) => ({ ...prev, remark: e.target.value }))
                }
                placeholder="Supplier account note"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-blue-700 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingVendorId ? 'Update Vendor' : 'Save Vendor'}
            </button>
          </div>
        </div>

        {/* Right Panel — Vendor URLs Table (8 Rows) */}
        <div className="xl:col-span-8 rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
                Vendor URLs Configuration
              </h3>
              <p className="text-xs text-slate-500">
                Configure all 8 endpoint URLs, HTTP methods, response formats, and POST parameters.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="px-3 py-2.5 text-center font-bold w-10">ID</th>
                  <th className="px-3 py-2.5 text-left font-bold w-36">URL Type</th>
                  <th className="px-3 py-2.5 text-left font-bold min-w-[240px]">URL</th>
                  <th className="px-3 py-2.5 text-left font-bold w-24">Method</th>
                  <th className="px-3 py-2.5 text-left font-bold w-44">Response-Type</th>
                  <th className="px-3 py-2.5 text-left font-bold min-w-[200px]">Post Parameter</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {urlRows.map((row, idx) => {
                  const isAutoCallback =
                    row.url_type === 'CallBack' || row.url_type === 'Complaint Callback';
                  const isRechargeRow = row.url_type === 'RechargeRequest';
                  const requiredUrl =
                    isRechargeRow && vendorForm.vendor_type !== 'DefaultFailed';
                  const displayUrl = isAutoCallback
                    ? editingVendorId
                      ? row.url_type === 'CallBack'
                        ? `/api/webhooks/vendor/${editingVendorId}`
                        : `/api/webhooks/vendor/${editingVendorId}/complaint`
                      : row.url_type === 'CallBack'
                      ? '/api/webhooks/vendor/<auto-id>'
                      : '/api/webhooks/vendor/<auto-id>/complaint'
                    : row.url || '';

                  return (
                    <tr key={row.url_type} className="align-top hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-600">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-bold text-slate-900">
                          {row.url_type}
                          {requiredUrl && <span className="text-rose-600 ml-0.5">*</span>}
                        </div>
                        {isAutoCallback && (
                          <div className="text-[10px] font-semibold text-indigo-600 mt-0.5">
                            Auto-generated
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <textarea
                          rows={2}
                          required={requiredUrl}
                          disabled={isAutoCallback}
                          value={displayUrl}
                          onChange={(e) => updateUrlRow(idx, 'url', e.target.value)}
                          placeholder={
                            isRechargeRow
                              ? 'https://vendor.com/api/recharge?uid=[UUU]&pwd=[PPP]&mob=[MMM]&op=[OOO]&amt=[AAA]&reqid=[TTT]'
                              : `Enter ${row.url_type} URL...`
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono disabled:bg-slate-100 disabled:text-slate-500"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`${row.url_type} Method`}
                          disabled={isAutoCallback}
                          value={row.method || 'GET'}
                          onChange={(e) => updateUrlRow(idx, 'method', e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold bg-white disabled:bg-slate-100"
                        >
                          <option value="GET">GET</option>
                          <option value="POST">POST</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`${row.url_type} Response Type`}
                          disabled={isAutoCallback}
                          value={normalizeResponseOption(row.response_type)}
                          onChange={(e) => updateUrlRow(idx, 'response_type', e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white disabled:bg-slate-100"
                        >
                          {RESPONSE_TYPE_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <textarea
                          rows={2}
                          disabled={isAutoCallback}
                          value={row.post_parameter || ''}
                          onChange={(e) => updateUrlRow(idx, 'post_parameter', e.target.value)}
                          placeholder='{"uid":"[UUU]","mob":"[MMM]","op":"[OOO]","amt":"[AAA]"}'
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono disabled:bg-slate-100"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </form>
    </div>
  );
}
