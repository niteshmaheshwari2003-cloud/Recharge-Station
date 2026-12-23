import { useEffect, useRef, useState } from 'react';
import client from '../../api/client';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

const EMPTY_VENDORS = [];

const TXN_TYPE_OPTIONS = [
  { value: 'ADD_PAYMENT', label: 'Add Payment (+ Balance INR)' },
  { value: 'PULL_PAYMENT', label: 'Pull Payment (- Balance INR)' },
  { value: 'ADD_CREDIT', label: 'Add Credit / Udhaar (+ CreditBal)' },
  { value: 'SETTLE_CREDIT', label: 'Settle Credit (- CreditBal)' },
];

export default function AdminVendorTxnModal({
  vendor,
  vendors = EMPTY_VENDORS,
  initialType = 'ADD_PAYMENT',
  isOpen = false,
  onClose,
  onSuccess,
  onError,
}) {
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [txnType, setTxnType] = useState(initialType);
  const [amount, setAmount] = useState('');
  const [utrRef, setUtrRef] = useState('');
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const visible = Boolean(vendor) || isOpen;
  const vendorId = vendor?.id ?? null;
  const prevOpenKeyRef = useRef('');

  useEffect(() => {
    if (!visible) {
      prevOpenKeyRef.current = '';
      return;
    }
    const openKey = `${vendorId ?? 'select'}:${initialType || 'ADD_PAYMENT'}`;
    if (prevOpenKeyRef.current === openKey) return;
    prevOpenKeyRef.current = openKey;

    setSelectedVendorId(vendorId ? String(vendorId) : vendors[0]?.id ? String(vendors[0].id) : '');
    setTxnType(initialType || 'ADD_PAYMENT');
    setAmount('');
    setUtrRef('');
    setRemark('');
  }, [visible, vendorId, initialType, vendors]);

  if (!visible) return null;

  const activeVendor =
    vendor || vendors.find((v) => String(v.id) === String(selectedVendorId)) || null;

  async function handleSubmit(e) {
    e.preventDefault();
    const targetId = activeVendor?.id || Number(selectedVendorId);
    if (!targetId) return;

    setSubmitting(true);
    try {
      const { data } = await client.post(`/admin/vendors/${targetId}/txn`, {
        txn_type: txnType,
        amount: Number(amount),
        utr_ref: utrRef.trim() || null,
        remark: remark.trim() || null,
      });
      onSuccess?.(
        `Recorded ${txnType.replace('_', ' ')} (${formatINR(amount)}) for ${data.vendor.name}.`,
        data
      );
      onClose?.();
    } catch (err) {
      onError?.(getApiErrorMessage(err, 'Failed to record vendor transaction'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              Vendor Payment / Credit
            </h3>
            {activeVendor && (
              <p className="mt-0.5 text-xs text-slate-500">
                {activeVendor.name} · Bal: <strong>{formatINR(activeVendor.balance_inr)}</strong> ·
                Credit: <strong className="text-amber-700">{formatINR(activeVendor.credit_bal)}</strong>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-0.5 text-sm font-bold text-slate-400 hover:text-slate-700"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {!vendor && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor *</label>
              <select
                required
                value={selectedVendorId}
                onChange={(e) => setSelectedVendorId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    V#{v.id} — {v.name} (Bal: {formatINR(v.balance_inr)})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Transaction Type *
            </label>
            <select
              value={txnType}
              onChange={(e) => setTxnType(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium focus:border-blue-600 focus:outline-none"
            >
              {TXN_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Amount (INR) *
            </label>
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="5000"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              UTR / Bank Reference (optional)
            </label>
            <input
              type="text"
              value={utrRef}
              onChange={(e) => setUtrRef(e.target.value)}
              placeholder="IMPS / NEFT / UTR123456"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Remark</label>
            <input
              type="text"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="Settlement / Fund load / Note"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Submit Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
