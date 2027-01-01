import { useState } from 'react';

const PLACEHOLDER_HELPERS = [
  { token: '[UUU]', label: 'LoginId' },
  { token: '[PPP]', label: 'Password' },
  { token: '[RRR]', label: 'Token' },
  { token: '[MMM]', label: 'Mobile' },
  { token: '[OOO]', label: 'Operator Code' },
  { token: '[CCC]', label: 'Circle Code' },
  { token: '[AAA]', label: 'Amount' },
  { token: '[TTT]', label: 'OurTxnId' },
];

export default function AdminVendorEditModal({
  open,
  editingVendorId,
  vendorForm,
  setVendorForm,
  saving,
  onClose,
  onSubmit,
}) {
  const [copiedToken, setCopiedToken] = useState('');

  if (!open) return null;

  function handleCopyPlaceholder(token) {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(token).catch(() => {});
    }
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(''), 1200);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-3 sm:px-4">
      <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-6 py-4 text-white">
          <div>
            <h3 className="text-base sm:text-lg font-bold">
              {editingVendorId ? 'Edit Third-Party B2B Vendor' : 'Add New B2B Vendor API'}
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              Configure credentials, block thresholds, HTTP methods, response formats, and dynamic URLs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1 text-sm font-bold text-slate-300 hover:bg-white/15 hover:text-white"
            aria-label="Close vendor modal"
          >
            ✕
          </button>
        </div>

        <form onSubmit={onSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* 1. Vendor Info */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                1. Vendor Info & Credentials
              </h4>
              <label className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(vendorForm.is_active)}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, is_active: e.target.checked }))
                  }
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span>{vendorForm.is_active ? 'Active (ON)' : 'Inactive (OFF)'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vendor Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={vendorForm.name}
                  onChange={(e) => setVendorForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g., Cyrus Recharge / Ezytm / Mrobotics"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vendor Type
                </label>
                <select
                  value={vendorForm.vendor_type || 'WebApi'}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, vendor_type: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="WebApi">WebApi</option>
                  <option value="Demo">Demo</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Priority (1 = Highest)
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={vendorForm.priority}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, priority: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Login ID <span className="font-mono text-indigo-600">[UUU]</span>
                </label>
                <input
                  type="text"
                  value={vendorForm.login_id || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, login_id: e.target.value }))
                  }
                  placeholder="MemberId / Username"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password <span className="font-mono text-indigo-600">[PPP]</span>
                </label>
                <input
                  type="text"
                  value={vendorForm.api_password || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, api_password: e.target.value }))
                  }
                  placeholder="API Password / PIN"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  API Token (Opt) <span className="font-mono text-indigo-600">[RRR]</span>
                </label>
                <input
                  type="text"
                  value={vendorForm.api_token || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, api_token: e.target.value }))
                  }
                  placeholder="Token / Secret Key"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Min / Block Amount (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={vendorForm.min_amount ?? 0}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, min_amount: e.target.value }))
                  }
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  x-api-key Header (optional)
                </label>
                <input
                  type="text"
                  value={vendorForm.api_key || ''}
                  onChange={(e) => setVendorForm((prev) => ({ ...prev, api_key: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Low Balance Alert (INR)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={vendorForm.low_bal_alert ?? 1000}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, low_bal_alert: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Remark / Note
                </label>
                <input
                  type="text"
                  value={vendorForm.remark || ''}
                  onChange={(e) => setVendorForm((prev) => ({ ...prev, remark: e.target.value }))}
                  placeholder="Supplier account note"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          {/* 2. Supported Placeholders Helper */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-bold text-indigo-900">
                Supported Dynamic Placeholders (Click to Copy)
              </span>
              {copiedToken && (
                <span className="text-[11px] font-bold text-emerald-700">
                  Copied {copiedToken}!
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PLACEHOLDER_HELPERS.map((item) => (
                <button
                  key={item.token}
                  type="button"
                  onClick={() => handleCopyPlaceholder(item.token)}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-indigo-100"
                >
                  <code className="font-mono font-bold text-indigo-700">{item.token}</code>
                  <span className="text-slate-500">({item.label})</span>
                </button>
              ))}
            </div>
          </div>

          {/* 3. Dynamic Vendor URLs */}
          <div className="space-y-4">
            {/* RechargeRequest */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  RechargeRequest URL Config <span className="text-rose-600">*</span>
                </h4>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Recharge Method"
                    value={vendorForm.recharge_method || 'POST'}
                    onChange={(e) =>
                      setVendorForm((prev) => ({ ...prev, recharge_method: e.target.value }))
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                  <select
                    aria-label="Recharge Response Type"
                    value={vendorForm.recharge_response_type || 'JSON'}
                    onChange={(e) =>
                      setVendorForm((prev) => ({
                        ...prev,
                        recharge_response_type: e.target.value,
                      }))
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold"
                  >
                    <option value="JSON">JSON</option>
                    <option value="XML">XML</option>
                    <option value="TEXT">TEXT</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                required
                value={vendorForm.api_url}
                onChange={(e) => setVendorForm((prev) => ({ ...prev, api_url: e.target.value }))}
                placeholder="https://vendor.com/api/recharge?uid=[UUU]&pwd=[PPP]&mob=[MMM]&op=[OOO]&amt=[AAA]&reqid=[TTT]"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  POST Parameters (JSON or form-urlencoded with placeholders, used when Method = POST)
                </label>
                <textarea
                  rows={2}
                  value={vendorForm.recharge_post_params || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, recharge_post_params: e.target.value }))
                  }
                  placeholder='{"userid":"[UUU]","token":"[RRR]","mobile":"[MMM]","opcode":"[OOO]","amount":"[AAA]","txnid":"[TTT]"}'
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            {/* BalanceCheck */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  BalanceCheck URL Config
                </h4>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Balance Method"
                    value={vendorForm.balance_method || 'GET'}
                    onChange={(e) =>
                      setVendorForm((prev) => ({ ...prev, balance_method: e.target.value }))
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                  <select
                    aria-label="Balance Response Type"
                    value={vendorForm.balance_response_type || 'JSON'}
                    onChange={(e) =>
                      setVendorForm((prev) => ({
                        ...prev,
                        balance_response_type: e.target.value,
                      }))
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold"
                  >
                    <option value="JSON">JSON</option>
                    <option value="XML">XML</option>
                    <option value="TEXT">TEXT</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                value={vendorForm.balance_check_url || ''}
                onChange={(e) =>
                  setVendorForm((prev) => ({ ...prev, balance_check_url: e.target.value }))
                }
                placeholder="https://vendor.com/api/balance?uid=[UUU]&pwd=[PPP]&token=[RRR]"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              {vendorForm.balance_method === 'POST' && (
                <textarea
                  rows={2}
                  value={vendorForm.balance_post_params || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, balance_post_params: e.target.value }))
                  }
                  placeholder="POST params for Balance Check..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              )}
            </div>

            {/* StatusCheck */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  StatusCheck URL Config
                </h4>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Status Check Method"
                    value={vendorForm.status_method || 'GET'}
                    onChange={(e) =>
                      setVendorForm((prev) => ({ ...prev, status_method: e.target.value }))
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                  <select
                    aria-label="Status Check Response Type"
                    value={vendorForm.status_response_type || 'JSON'}
                    onChange={(e) =>
                      setVendorForm((prev) => ({
                        ...prev,
                        status_response_type: e.target.value,
                      }))
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold"
                  >
                    <option value="JSON">JSON</option>
                    <option value="XML">XML</option>
                    <option value="TEXT">TEXT</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                value={vendorForm.status_check_url || ''}
                onChange={(e) =>
                  setVendorForm((prev) => ({ ...prev, status_check_url: e.target.value }))
                }
                placeholder="https://vendor.com/api/status?uid=[UUU]&pwd=[PPP]&txnid=[TTT]"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              {vendorForm.status_method === 'POST' && (
                <textarea
                  rows={2}
                  value={vendorForm.status_post_params || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, status_post_params: e.target.value }))
                  }
                  placeholder="POST params for Status Check..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              )}
            </div>

            {/* Complaint & WhatsApp optional */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Complaint API URL (optional)
                </label>
                <input
                  type="text"
                  value={vendorForm.complaint_api_url || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, complaint_api_url: e.target.value }))
                  }
                  placeholder="http://127.0.0.1:5001/api/supplier/complaint"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  WhatsApp Number (optional)
                </label>
                <input
                  type="text"
                  value={vendorForm.whatsapp_number || ''}
                  onChange={(e) =>
                    setVendorForm((prev) => ({ ...prev, whatsapp_number: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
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
              {saving ? 'Saving...' : editingVendorId ? 'Update Vendor Config' : 'Save New Vendor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
