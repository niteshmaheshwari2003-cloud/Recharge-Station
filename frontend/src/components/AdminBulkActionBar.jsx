import { useMemo, useState } from 'react';
import client from '../api/client';
import { formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminBulkActionBar({
  selectedTxns,
  vendors = [],
  onClearSelection,
  onCompleted,
  onBanner,
}) {
  const [busyAction, setBusyAction] = useState('');
  const [showResendModal, setShowResendModal] = useState(false);
  const [targetVendorId, setTargetVendorId] = useState('');
  const [showForceFailModal, setShowForceFailModal] = useState(false);
  const [forceFailRemark, setForceFailRemark] = useState('');
  const [modalError, setModalError] = useState('');

  const selectedCount = selectedTxns.length;
  const unhitSelectedCount = useMemo(
    () =>
      selectedTxns.filter(
        (txn) =>
          (txn.status === 'PROCESSING' || txn.status === 'PENDING' || txn.status === 'ACCEPTED') &&
          !txn.api_sent_at
      ).length,
    [selectedTxns]
  );
  const totalSelectedAmount = useMemo(
    () =>
      selectedTxns.reduce((sum, txn) => sum + (Number.isFinite(Number(txn.amount)) ? Number(txn.amount) : 0), 0),
    [selectedTxns]
  );

  const activeVendors = useMemo(
    () => vendors.filter((v) => v.is_active !== false && v.is_active !== 0),
    [vendors]
  );

  if (selectedCount === 0) {
    return null;
  }

  const txnIdsPayload = selectedTxns.map((txn) => txn.id ?? txn.txn_id);

  async function handleBulkAutoCheck() {
    setBusyAction('auto-check');
    try {
      const { data } = await client.post('/admin/transactions/bulk-auto-check', {
        txnIds: txnIdsPayload,
      });
      const checkedTotal = data?.checkedCount ?? data?.total ?? selectedCount;
      const summaryText = `Checked ${checkedTotal}: ${data?.successCount || 0} Success, ${
        data?.failedCount || 0
      } Failed & Refunded, ${data?.stillPendingCount || 0} Still Pending${
        data?.skippedCount ? ` (${data.skippedCount} Skipped)` : ''
      }`;
      onBanner?.({ type: 'success', text: summaryText });
      onClearSelection?.();
      await onCompleted?.();
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Bulk auto-check failed'),
      });
    } finally {
      setBusyAction('');
    }
  }

  async function handleBulkResendSubmit(e) {
    e.preventDefault();
    setModalError('');
    setBusyAction('resend');
    try {
      const payload = {
        txnIds: txnIdsPayload,
        ...(targetVendorId ? { targetVendorId: Number(targetVendorId) } : {}),
      };
      const { data } = await client.post('/admin/transactions/bulk-resend', payload);
      const vendorLabel = targetVendorId
        ? activeVendors.find((v) => String(v.id) === String(targetVendorId))?.name ||
          `Vendor #${targetVendorId}`
        : 'Next Active Vendor';
      onBanner?.({
        type: 'success',
        text: `Bulk Resend: Queued ${data?.queuedCount || 0} of ${
          data?.total || selectedCount
        } transaction(s) via ${vendorLabel}${
          data?.skippedCount ? ` (${data.skippedCount} Skipped)` : ''
        }.`,
      });
      setShowResendModal(false);
      setTargetVendorId('');
      onClearSelection?.();
      await onCompleted?.();
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Bulk resend failed');
      setModalError(msg);
      onBanner?.({ type: 'error', text: msg });
    } finally {
      setBusyAction('');
    }
  }

  async function handleBulkForceFailSubmit(e) {
    e.preventDefault();
    const cleanRemark = forceFailRemark.trim();
    if (!cleanRemark) {
      setModalError('Remark is mandatory for Bulk Force Fail & Refund.');
      return;
    }

    setModalError('');
    setBusyAction('force-fail');
    try {
      const { data } = await client.post('/admin/transactions/bulk-force-fail', {
        txnIds: txnIdsPayload,
        remark: cleanRemark,
      });
      onBanner?.({
        type: 'success',
        text: `Force Failed & Refunded ${data?.refundedCount || 0} transaction(s) totaling ${formatINR(
          data?.totalRefundAmount || 0
        )}${data?.skippedCount ? ` (${data.skippedCount} Skipped)` : ''}.`,
      });
      setShowForceFailModal(false);
      setForceFailRemark('');
      onClearSelection?.();
      await onCompleted?.();
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Bulk force fail & refund failed');
      setModalError(msg);
      onBanner?.({ type: 'error', text: msg });
    } finally {
      setBusyAction('');
    }
  }

  const isBusy = Boolean(busyAction);

  return (
    <>
      <div className="sticky top-2 z-20 rounded-xl border border-indigo-200 bg-white/95 backdrop-blur px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center rounded-full bg-indigo-600 px-3 py-1 text-xs font-bold text-white shadow-sm">
            {selectedCount} selected
          </span>
          {unhitSelectedCount > 0 && (
            <span className="inline-flex items-center rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-extrabold text-white shadow-sm">
              {unhitSelectedCount} NOT SENT TO VENDOR
            </span>
          )}
          <span className="text-xs font-semibold text-slate-700">
            Total Amount: <span className="font-bold text-slate-900">{formatINR(totalSelectedAmount)}</span>
          </span>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClearSelection}
            className="text-xs font-semibold text-slate-500 hover:text-slate-800 underline disabled:opacity-50"
          >
            Clear Selection
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={handleBulkAutoCheck}
            className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {busyAction === 'auto-check' ? 'Checking...' : 'Bulk Auto-Check'}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setModalError('');
              setShowResendModal(true);
            }}
            className="rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50 cursor-pointer"
          >
            Retry ({selectedCount})
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setModalError('');
              setForceFailRemark(
                unhitSelectedCount > 0
                  ? 'Unhit pending recharge — never reached vendor API; auto-refunded'
                  : ''
              );
              setShowForceFailModal(true);
            }}
            className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50 cursor-pointer"
          >
            Fail &amp; Auto-Refund ({selectedCount})
          </button>
        </div>
      </div>

      {showResendModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleBulkResendSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Confirm Bulk Retry</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Re-queue {selectedCount} selected transaction(s) ({formatINR(totalSelectedAmount)}).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowResendModal(false)}
                className="text-slate-400 hover:text-slate-700 text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Target Vendor (Optional)
              </label>
              <select
                value={targetVendorId}
                onChange={(e) => setTargetVendorId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
              >
                <option value="">Auto (Next Active Vendor)</option>
                {activeVendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} (Priority {v.priority ?? 1})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                Each eligible PENDING/ACCEPTED recharge will record a new attempt trace and enter the worker queue.
              </p>
            </div>

            {modalError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setShowResendModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
              >
                {busyAction === 'resend' ? 'Retrying...' : `Confirm Retry (${selectedCount})`}
              </button>
            </div>
          </form>
        </div>
      )}

      {showForceFailModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleBulkForceFailSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-red-700">Fail &amp; Auto-Refund</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  This atomically marks eligible transactions FAILED, refunds wallets, and clears 60s duplicate locks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowForceFailModal(false)}
                className="text-slate-400 hover:text-slate-700 text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <div className="rounded-xl bg-red-50 border border-red-200 p-3 grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-red-600 font-medium">Selected Count</div>
                <div className="text-base font-bold text-red-900">{selectedCount} txns</div>
              </div>
              <div>
                <div className="text-red-600 font-medium">Max Refund Amount</div>
                <div className="text-base font-bold text-red-900">{formatINR(totalSelectedAmount)}</div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Audit Remark <span className="text-red-600">*</span>
              </label>
              <textarea
                rows={3}
                required
                value={forceFailRemark}
                onChange={(e) => setForceFailRemark(e.target.value)}
                placeholder="e.g., Confirmed failed with vendor NOC, bulk refund approved"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-red-500 focus:outline-none"
              />
            </div>

            {modalError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setShowForceFailModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isBusy || !forceFailRemark.trim()}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {busyAction === 'force-fail'
                  ? 'Refunding...'
                  : `Fail & Auto-Refund (${selectedCount})`}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
