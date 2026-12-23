import { useState } from 'react';
import client, { API_BASE_URL } from '../api/client';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const BACKEND_ORIGIN = API_BASE_URL.replace(/\/api\/v1\/?$/, '');

export function resolveBankQrUrl(url) {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  return `${BACKEND_ORIGIN}${url.startsWith('/') ? url : `/${url}`}`;
}

const EMPTY_FORM = {
  bank_name: '',
  account_holder_name: 'Recharge Station',
  account_number: '',
  ifsc_code: '',
  branch_name: '',
  account_type: 'CURRENT',
  upi_id: '',
  qr_image_url: '',
  qr_code_data_url: '',
  min_deposit: '100.00',
  max_deposit: '200000.00',
  is_active: true,
};

export default function AdminCompanyBanksSection({ banks = [], loading = false, onChanged, onBanner }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState('');

  function openAddModal() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }

  function openEditModal(bank) {
    setEditingId(bank.id);
    setForm({
      bank_name: bank.bank_name || '',
      account_holder_name: bank.account_holder_name || '',
      account_number: bank.account_number || '',
      ifsc_code: bank.ifsc_code || '',
      branch_name: bank.branch_name || '',
      account_type: bank.account_type || 'CURRENT',
      upi_id: bank.upi_id || '',
      qr_image_url: bank.qr_image_url || bank.qr_code_url || '',
      qr_code_data_url: '',
      min_deposit: String(bank.min_deposit ?? 100),
      max_deposit: String(bank.max_deposit ?? 200000),
      is_active: Boolean(bank.is_active),
    });
    setModalOpen(true);
  }

  async function copyText(key, value) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId(''), 1500);
    } catch {
      onBanner?.({ type: 'error', text: 'Clipboard copy not permitted by browser.' });
    }
  }

  function handleQrFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onBanner?.({ type: 'error', text: 'QR image file must be smaller than 2 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, qr_code_data_url: reader.result }));
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const qrTrimmed = form.qr_image_url.trim();
      const payload = {
        bank_name: form.bank_name.trim(),
        account_holder_name: form.account_holder_name.trim(),
        account_number: form.account_number.trim(),
        ifsc_code: form.ifsc_code.trim().toUpperCase(),
        branch_name: form.branch_name.trim(),
        account_type: form.account_type,
        upi_id: form.upi_id.trim(),
        qr_image_url: qrTrimmed,
        qr_code_url: qrTrimmed,
        qr_code_data_url: form.qr_code_data_url || undefined,
        min_deposit: Number(form.min_deposit || 100),
        max_deposit: Number(form.max_deposit || 200000),
        is_active: form.is_active,
      };

      if (editingId) {
        await client.put(`/admin/banks/${editingId}`, payload);
        onBanner?.({ type: 'success', text: `Updated bank account "${payload.bank_name}".` });
      } else {
        await client.post('/admin/banks', payload);
        onBanner?.({ type: 'success', text: `Added bank account "${payload.bank_name}".` });
      }

      setModalOpen(false);
      await onChanged?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save bank account') });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(bank) {
    try {
      await client.put(`/admin/banks/${bank.id}`, { is_active: !bank.is_active });
      onBanner?.({
        type: 'success',
        text: `${bank.bank_name} is now ${!bank.is_active ? 'ON (Active)' : 'OFF (Inactive)'}.`,
      });
      await onChanged?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle bank status') });
    }
  }

  async function handleDelete(bank) {
    if (!window.confirm(`Delete bank account "${bank.bank_name}" (${bank.account_number})?`)) {
      return;
    }
    try {
      await client.delete(`/admin/banks/${bank.id}`);
      onBanner?.({ type: 'success', text: `Deleted bank account "${bank.bank_name}".` });
      await onChanged?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete bank account') });
    }
  }

  function handleExportCsv() {
    const esc = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'ID',
      'Bank Name',
      'Account Holder',
      'Account Number',
      'IFSC Code',
      'Branch',
      'Type',
      'UPI ID',
      'Min Deposit',
      'Max Deposit',
      'Active',
      'Updated At (IST)',
    ];
    const lines = [headers.map(esc).join(',')];
    for (const b of banks) {
      lines.push(
        [
          b.id,
          b.bank_name,
          b.account_holder_name,
          b.account_number,
          b.ifsc_code,
          b.branch_name || '',
          b.account_type || 'CURRENT',
          b.upi_id || '',
          Number(b.min_deposit ?? 100).toFixed(2),
          Number(b.max_deposit ?? 200000).toFixed(2),
          b.is_active ? 'ON' : 'OFF',
          formatDateTime(b.updated_at || b.created_at),
        ]
          .map(esc)
          .join(',')
      );
    }
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'company-bank-details.csv');
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }

  const previewSrc = form.qr_code_data_url || resolveBankQrUrl(form.qr_image_url);

  return (
    <div className="w-full space-y-4">
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Company Bank Details &amp; UPI QR</h2>
            <p className="text-xs text-slate-500">
              Active bank accounts (ON) appear immediately on the Retailer Add Money &amp; Fund Request page.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              Add Bank Account +
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading bank accounts...</div>
        ) : banks.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No company bank accounts added yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Bank Name</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Account Holder</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Account Number</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">IFSC Code</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Branch</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Type</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">UPI ID / QR</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Min–Max Limit</th>
                  <th className="px-3 py-3 text-center font-semibold text-slate-600">Active?</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Updated (IST)</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {banks.map((b) => {
                  const qrSrc = resolveBankQrUrl(b.qr_image_url || b.qr_code_url);
                  return (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="px-3 py-3 font-bold text-slate-900 whitespace-nowrap">
                        {b.bank_name}
                      </td>
                      <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                        {b.account_holder_name}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <code className="font-mono font-semibold text-slate-900">
                            {b.account_number}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyText(`ac-${b.id}`, b.account_number)}
                            className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {copiedId === `ac-${b.id}` ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {b.ifsc_code}
                      </td>
                      <td className="px-3 py-3 text-slate-600 whitespace-nowrap">
                        {b.branch_name || '-'}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="rounded bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                          {b.account_type || 'CURRENT'}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          {b.upi_id ? (
                            <span className="font-mono text-indigo-700 font-semibold whitespace-nowrap">
                              {b.upi_id}
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                          {qrSrc && (
                            <img
                              src={qrSrc}
                              alt={`${b.bank_name} QR`}
                              className="h-8 w-8 rounded border border-slate-200 bg-white object-contain p-0.5 shrink-0"
                            />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {formatINR(b.min_deposit ?? 100)} – {formatINR(b.max_deposit ?? 200000)}
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(b)}
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold cursor-pointer border ${
                            b.is_active
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                              : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {b.is_active ? 'ON' : 'OFF'}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-slate-600 whitespace-nowrap">
                        {formatDateTime(b.updated_at || b.created_at)}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(b)}
                          className="rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(b)}
                          className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4 overflow-y-auto py-6">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">
                {editingId ? 'Edit Bank Account' : 'Add Bank Account'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Bank Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.bank_name}
                    onChange={(e) => setForm((f) => ({ ...f, bank_name: e.target.value }))}
                    placeholder="Kotak Mahindra Bank"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Account Holder Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.account_holder_name}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, account_holder_name: e.target.value }))
                    }
                    placeholder="Recharge Station"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Account Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.account_number}
                    onChange={(e) => setForm((f) => ({ ...f, account_number: e.target.value }))}
                    placeholder="001105009988"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    IFSC Code *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.ifsc_code}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, ifsc_code: e.target.value.toUpperCase() }))
                    }
                    placeholder="KKBK0000123"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Branch</label>
                  <input
                    type="text"
                    value={form.branch_name}
                    onChange={(e) => setForm((f) => ({ ...f, branch_name: e.target.value }))}
                    placeholder="MG Road"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Account Type
                  </label>
                  <select
                    value={form.account_type}
                    onChange={(e) => setForm((f) => ({ ...f, account_type: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    <option value="CURRENT">Current</option>
                    <option value="SAVINGS">Savings</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Min Deposit (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.min_deposit}
                    onChange={(e) => setForm((f) => ({ ...f, min_deposit: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Max Deposit (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={form.max_deposit}
                    onChange={(e) => setForm((f) => ({ ...f, max_deposit: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">UPI ID</label>
                <input
                  type="text"
                  value={form.upi_id}
                  onChange={(e) => setForm((f) => ({ ...f, upi_id: e.target.value }))}
                  placeholder="rechargestation@kotak"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    QR Image URL
                  </label>
                  <input
                    type="text"
                    value={form.qr_image_url}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        qr_image_url: e.target.value,
                        qr_code_data_url: '',
                      }))
                    }
                    placeholder="https://... or upload below"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Or Upload QR Image
                  </label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleQrFileSelect}
                    className="w-full text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100"
                  />
                </div>
              </div>

              {previewSrc && (
                <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <img
                    src={previewSrc}
                    alt="QR preview"
                    className="h-16 w-16 rounded border border-slate-200 bg-white object-contain p-1"
                  />
                  <span className="text-xs text-slate-600">QR Code Preview</span>
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
                  className="rounded border-slate-300 text-blue-600"
                />
                Active ON (visible to retailers)
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Bank Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
