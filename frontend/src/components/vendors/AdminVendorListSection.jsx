import { useState } from 'react';
import client from '../../api/client';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';
import AdminVendorTxnModal from './AdminVendorTxnModal';

export default function AdminVendorListSection({
  vendors = [],
  loading = false,
  onAddVendor,
  onEditVendor,
  onOpenVendorMargins,
  onOpenVendorOpcodes,
  onDataUpdated,
  onBanner,
}) {
  const [refreshingId, setRefreshingId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);
  const [txnModalVendor, setTxnModalVendor] = useState(null);
  const [settingsVendor, setSettingsVendor] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingVendor, setDeletingVendor] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    priority: 1,
    low_bal_alert: 1000,
    balance_check_url: '',
    status_check_url: '',
    complaint_api_url: '',
    remark: '',
  });
  const [savingSettings, setSavingSettings] = useState(false);

  async function handleRefreshBalance(vendor) {
    setRefreshingId(vendor.id);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post(`/admin/vendors/${vendor.id}/refresh-balance`);
      onBanner?.({
        type: 'success',
        text: `${vendor.name} live balance synced: vBal ${formatINR(data.v_bal_inr)} | Diff: ${formatINR(
          data.diff
        )}.`,
      });
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to refresh vendor balance') });
    } finally {
      setRefreshingId(null);
    }
  }

  async function handleToggleActive(vendor) {
    setTogglingId(vendor.id);
    onBanner?.({ type: '', text: '' });
    try {
      await client.put(`/admin/vendors/${vendor.id}`, {
        is_active: vendor.is_active ? 0 : 1,
      });
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle vendor status') });
    } finally {
      setTogglingId(null);
    }
  }

  function openSettingsModal(vendor) {
    setSettingsVendor(vendor);
    setSettingsForm({
      priority: Number(vendor.priority || 1),
      low_bal_alert: Number(vendor.low_bal_alert ?? 1000),
      balance_check_url: vendor.balance_check_url || '',
      status_check_url: vendor.status_check_url || '',
      complaint_api_url: vendor.complaint_api_url || '',
      remark: vendor.remark || '',
    });
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    if (!settingsVendor) return;
    setSavingSettings(true);
    try {
      await client.put(`/admin/vendors/${settingsVendor.id}`, {
        priority: Number(settingsForm.priority),
        low_bal_alert: Number(settingsForm.low_bal_alert),
        balance_check_url: settingsForm.balance_check_url.trim(),
        status_check_url: settingsForm.status_check_url.trim(),
        complaint_api_url: settingsForm.complaint_api_url.trim(),
        remark: settingsForm.remark.trim(),
      });
      onBanner?.({ type: 'success', text: `Updated settings for ${settingsVendor.name}.` });
      setSettingsVendor(null);
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update vendor settings') });
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleConfirmDeleteVendor() {
    if (!deleteTarget) return;
    setDeletingVendor(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.delete(`/admin/vendors/${deleteTarget.id}`);
      onBanner?.({
        type: 'success',
        text: data?.message || `Deleted vendor ${deleteTarget.name}.`,
      });
      setDeleteTarget(null);
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, `Failed to delete vendor ${deleteTarget.name}`),
      });
    } finally {
      setDeletingVendor(false);
    }
  }

  return (
    <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Vendor List — Balance & Reconciliation</h2>
          <p className="text-xs text-slate-500">
            Track ledger balance (Balance(INR)), live vendor API balance (vBal(INR)), reconciliation diff, and vendor credit.
          </p>
        </div>
        <button
          type="button"
          onClick={onAddVendor}
          className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800"
        >
          + Add Vendor
        </button>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">Loading vendors...</div>
      ) : vendors.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-500">No vendors configured.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">VId</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor Name</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-600">Remark</th>
                <th className="px-4 py-3 text-center font-semibold text-slate-600">Active?</th>
                <th className="px-4 py-3 text-right font-semibold text-slate-600">Balance(INR)</th>
                <th className="px-4 py-3 text-right font-semibold text-slate-600">vBal(INR)</th>
                <th className="px-4 py-3 text-right font-semibold text-slate-600">(Balance - vBal)</th>
                <th className="px-4 py-3 text-right font-semibold text-slate-600">CreditBal</th>
                <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {vendors.map((v) => {
                const diff = Number(v.diff_inr ?? Number(v.balance_inr || 0) - Number(v.v_bal_inr || 0));
                const hasMismatch = Math.abs(diff) > 0.01;
                const hasCredit = Number(v.credit_bal || 0) > 0;

                async function handleConfirmDeleteVendor() {
    if (!deleteTarget) return;
    setDeletingVendor(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.delete(`/admin/vendors/${deleteTarget.id}`);
      onBanner?.({
        type: 'success',
        text: data?.message || `Deleted vendor ${deleteTarget.name}.`,
      });
      setDeleteTarget(null);
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, `Failed to delete vendor ${deleteTarget.name}`),
      });
    } finally {
      setDeletingVendor(false);
    }
  }

  return (
                  <tr key={v.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                      #{v.id}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{v.name}</span>
                        <span
                          className={`rounded px-1.5 py-0.2 text-[10px] font-bold border ${
                            v.vendor_type === 'Demo'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}
                        >
                          {v.vendor_type || 'WebApi'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Priority #{v.priority}
                        {Number(v.min_amount || 0) > 0 ? ` · Min ₹${Number(v.min_amount)}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-[200px] truncate" title={v.remark || ''}>
                      {v.remark || '-'}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        disabled={togglingId === v.id}
                        onClick={() => handleToggleActive(v)}
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-colors disabled:opacity-50 ${
                          v.is_active
                            ? 'bg-emerald-100 text-emerald-700 border border-emerald-300 hover:bg-emerald-200'
                            : 'bg-slate-100 text-slate-500 border border-slate-300 hover:bg-slate-200'
                        }`}
                      >
                        {v.is_active ? 'ON' : 'OFF'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(v.balance_inr)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-700 whitespace-nowrap">
                      {formatINR(v.v_bal_inr)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono whitespace-nowrap">
                      <span
                        className={`inline-block rounded px-2 py-0.5 font-bold ${
                          hasMismatch
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {formatINR(diff)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono whitespace-nowrap">
                      <span
                        className={`inline-block rounded px-2 py-0.5 font-bold ${
                          hasCredit
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'text-slate-500'
                        }`}
                      >
                        {formatINR(v.credit_bal)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={refreshingId === v.id}
                          onClick={() => handleRefreshBalance(v)}
                          title="Refresh Live Balance (vBal)"
                          aria-label={`Refresh live balance for ${v.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sm font-bold text-sky-700 hover:bg-sky-100 disabled:opacity-50"
                        >
                          <span className={refreshingId === v.id ? 'animate-spin' : ''}>↻</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setTxnModalVendor(v)}
                          title="Add / Pull Payment or Credit"
                          aria-label={`Add or pull payment for ${v.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-base font-bold text-emerald-700 hover:bg-emerald-100"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditVendor?.(v)}
                          title="Edit Vendor API & Settings"
                          aria-label={`Edit ${v.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-sm font-bold text-indigo-700 hover:bg-indigo-100"
                        >
                          ✎
                        </button>
                        {onOpenVendorOpcodes && (
                          <button
                            type="button"
                            onClick={() => onOpenVendorOpcodes(v)}
                            title="Vendor Opcode Mapping ([OOO])"
                            aria-label={`Opcodes for ${v.name}`}
                            className="inline-flex h-8 px-2 items-center justify-center rounded-lg border border-purple-200 bg-purple-50 text-[11px] font-bold text-purple-700 hover:bg-purple-100"
                          >
                            [OOO]
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openSettingsModal(v)}
                          title="Vendor Settings & Thresholds"
                          aria-label={`Settings for ${v.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-sm font-bold text-slate-700 hover:bg-slate-100"
                        >
                          ⚙
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(v)}
                          title="Delete Vendor"
                          aria-label="Delete Vendor"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="h-4 w-4"
                          >
                            <path d="M3 6h18" />
                            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                            <path d="M10 11v6" />
                            <path d="M14 11v6" />
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AdminVendorTxnModal
        vendor={txnModalVendor}
        onClose={() => setTxnModalVendor(null)}
        onSuccess={async (msg) => {
          onBanner?.({ type: 'success', text: msg });
          await onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />

      {settingsVendor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Vendor Settings — {settingsVendor.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Configure low-balance alert threshold, priority, and API endpoints.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsVendor(null)}
                className="rounded px-2 py-0.5 text-sm font-bold text-slate-400 hover:text-slate-700"
              >
                ×
              </button>
            </div>
            <form onSubmit={handleSaveSettings} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Priority
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={settingsForm.priority}
                    onChange={(e) => setSettingsForm((f) => ({ ...f, priority: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Low Balance Alert Threshold (INR)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settingsForm.low_bal_alert}
                    onChange={(e) =>
                      setSettingsForm((f) => ({ ...f, low_bal_alert: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Balance Check API URL
                </label>
                <input
                  type="text"
                  value={settingsForm.balance_check_url}
                  onChange={(e) =>
                    setSettingsForm((f) => ({ ...f, balance_check_url: e.target.value }))
                  }
                  placeholder="http://127.0.0.1:5001/api/supplier/balance"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Status Check URL
                </label>
                <input
                  type="text"
                  value={settingsForm.status_check_url}
                  onChange={(e) =>
                    setSettingsForm((f) => ({ ...f, status_check_url: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Complaint API URL
                </label>
                <input
                  type="text"
                  value={settingsForm.complaint_api_url}
                  onChange={(e) =>
                    setSettingsForm((f) => ({ ...f, complaint_api_url: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Remark</label>
                <input
                  type="text"
                  value={settingsForm.remark}
                  onChange={(e) => setSettingsForm((f) => ({ ...f, remark: e.target.value }))}
                  placeholder="Wholesale supplier note"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                {onOpenVendorMargins && (
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsVendor(null);
                      onOpenVendorMargins();
                    }}
                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Configure Operator Margins →
                  </button>
                )}
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setSettingsVendor(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {savingSettings ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Delete Vendor</h3>
            <p className="text-sm text-slate-700">
              Are you sure you want to delete vendor <strong>{deleteTarget.name}</strong>?
            </p>
            <p className="text-xs text-slate-500">
              If this vendor has no transactions, it will be permanently deleted. If historical
              transactions or ledger records exist, it will be archived and hidden from active
              routing while keeping reports intact.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deletingVendor}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingVendor}
                onClick={handleConfirmDeleteVendor}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deletingVendor ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
