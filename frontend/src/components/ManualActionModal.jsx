import { useEffect, useState } from 'react';
import client from '../api/client';
import { formatINR, getApiErrorMessage } from '../utils/formatters';

export default function ManualActionModal({
  target,
  onClose,
  onSuccess,
  onError,
}) {
  // target: { txn_id, rec_id?, complaint_id?, mobile?, operator?, amount?, status?, reason?, initialAction? }
  const hasComplaint = Boolean(target?.complaint_id);
  const isSuccessTxn = target?.status === 'SUCCESS';
  const isFailedTxn = target?.status === 'FAILED';

  const [tab, setTab] = useState('FORCE_SUCCESS');
  const [opTxnId, setOpTxnId] = useState('');
  const [adminRemark, setAdminRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [guardLoading, setGuardLoading] = useState(false);
  const [activeComplaint, setActiveComplaint] = useState(null);
  const [latestComplaint, setLatestComplaint] = useState(null);

  useEffect(() => {
    if (!target) {
      setActiveComplaint(null);
      setLatestComplaint(null);
      return undefined;
    }
    if (target.initialAction) {
      setTab(target.initialAction);
    } else if (target.status === 'FAILED') {
      setTab('LATE_SUCCESS_REDEBIT');
    } else if (target.status === 'SUCCESS' && !target.complaint_id) {
      setTab('RAISE_COMPLAINT');
    } else {
      setTab('FORCE_SUCCESS');
    }
    setOpTxnId(target.op_txn_id || '');
    setAdminRemark('');

    if (target.status === 'SUCCESS' && !target.complaint_id && (target.rec_id || target.txn_id)) {
      let cancelled = false;
      setGuardLoading(true);
      client
        .get(`/complaints/status-by-txn/${encodeURIComponent(target.rec_id || target.txn_id)}`)
        .then(({ data }) => {
          if (cancelled) return;
          setActiveComplaint(data?.active_complaint || null);
          setLatestComplaint(data?.latest_complaint || null);
        })
        .catch(() => {
          if (cancelled) return;
          setActiveComplaint(null);
          setLatestComplaint(null);
        })
        .finally(() => {
          if (!cancelled) setGuardLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setActiveComplaint(null);
    setLatestComplaint(null);
    return undefined;
  }, [target]);

  if (!target) return null;

  const txnIdentifier = target.rec_id || target.txn_id;

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (tab === 'RAISE_COMPLAINT') {
        const { data } = await client.post('/admin/complaints', {
          txn_id: target.txn_id,
          reason: adminRemark.trim() || 'Dispute raised from transaction console',
        });
        const fwdStatus = data.complaint?.vendor_complaint_status || 'MANUAL_PENDING';
        onSuccess?.(
          `Complaint #${data.complaint.id} raised for ${target.txn_id} (Vendor forward: ${fwdStatus}).`
        );
      } else if (tab === 'REJECT_COMPLAINT') {
        await client.put(`/admin/complaints/${target.complaint_id}/reject`, {
          admin_remark: adminRemark,
        });
        onSuccess?.(`Complaint #${target.complaint_id} rejected.`);
      } else {
        const requiresOpTxn = tab === 'LATE_SUCCESS_REDEBIT' || (tab === 'FORCE_SUCCESS' && !isSuccessTxn);
        const { data } = await client.post(`/admin/transactions/${txnIdentifier}/manual-action`, {
          action: tab,
          op_txn_id: requiresOpTxn || opTxnId.trim() ? opTxnId.trim() || undefined : undefined,
          admin_remark: adminRemark,
        });
        const actionLabel =
          tab === 'FORCE_SUCCESS'
            ? isSuccessTxn
              ? 'Updated SUCCESS / OP Txn ID'
              : 'Forced SUCCESS'
            : tab === 'LATE_SUCCESS_REDEBIT'
            ? `Late Success Re-Debited (Wallet: ${formatINR(data.wallet_before)} -> ${formatINR(
                data.wallet_after
              )})`
            : 'Marked FAILED & Refunded Wallet';
        onSuccess?.(
          `${actionLabel} for ${target.txn_id}${
            data.resolved_complaints > 0
              ? ` (${data.resolved_complaints} complaint auto-resolved)`
              : ''
          }.`
        );
      }
      onClose?.();
    } catch (err) {
      const activeFromErr = err?.response?.data?.active_complaint;
      if (err?.response?.status === 409 && activeFromErr) {
        setActiveComplaint(activeFromErr);
        setLatestComplaint(activeFromErr);
      }
      onError?.(getApiErrorMessage(err, 'Action failed'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {isSuccessTxn && !hasComplaint
                ? 'Complaint & Action'
                : 'Manual Override Action'}
              {hasComplaint ? ` · Complaint #${target.complaint_id}` : ''}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 font-mono">
              {target.txn_id}
              {target.mobile ? ` · ${target.mobile}` : ''}
              {target.operator ? ` · ${target.operator}` : ''}
              {target.amount !== undefined ? ` · ${formatINR(target.amount)}` : ''}
              {target.status ? ` · ${target.status}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
          >
            ×
          </button>
        </div>

        {target.reason && (
          <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-700 border border-slate-200">
            <span className="font-semibold">Retailer Reason:</span> {target.reason}
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-1.5 rounded-xl bg-slate-100 p-1">
          {isSuccessTxn && !hasComplaint && (
            <button
              type="button"
              onClick={() => setTab('RAISE_COMPLAINT')}
              className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                tab === 'RAISE_COMPLAINT'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Raise Complaint
            </button>
          )}
          {!isFailedTxn && (
            <>
              <button
                type="button"
                onClick={() => setTab('FORCE_FAIL_REFUND')}
                className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                  tab === 'FORCE_FAIL_REFUND'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Mark FAILED &amp; Refund
              </button>
              <button
                type="button"
                onClick={() => setTab('FORCE_SUCCESS')}
                className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                  tab === 'FORCE_SUCCESS'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                {isSuccessTxn ? 'Keep SUCCESS / Update OP ID' : 'Force Success'}
              </button>
            </>
          )}
          {isFailedTxn && (
            <button
              type="button"
              onClick={() => setTab('LATE_SUCCESS_REDEBIT')}
              className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                tab === 'LATE_SUCCESS_REDEBIT'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Late Success Re-Debit
            </button>
          )}
          {hasComplaint && (
            <button
              type="button"
              onClick={() => setTab('REJECT_COMPLAINT')}
              className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                tab === 'REJECT_COMPLAINT'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Reject Complaint
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {tab === 'RAISE_COMPLAINT' && activeComplaint && (
            <div className="rounded-lg bg-amber-50 border border-amber-300 px-3 py-2.5 text-xs text-amber-900 font-medium">
              Complaint already pending (#{activeComplaint.id} — {activeComplaint.status}). Wait
              until it is resolved to raise another.
            </div>
          )}

          {tab === 'RAISE_COMPLAINT' && !activeComplaint && latestComplaint && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-900">
              Previous complaint (#{latestComplaint.id} — {latestComplaint.status}) is closed — you
              may re-raise if needed.
            </div>
          )}

          {tab === 'RAISE_COMPLAINT' && !activeComplaint && (
            <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 text-xs text-indigo-900">
              Logs a complaint in the Disputes queue and automatically forwards the ticket to the
              assigned vendor&apos;s complaint API.
            </div>
          )}

          {tab === 'FORCE_FAIL_REFUND' && isSuccessTxn && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-900">
              Changes status from <strong>SUCCESS</strong> to <strong>FAILED</strong> and
              atomically refunds <strong>{formatINR(target.amount)}</strong> back to the retailer
              wallet.
            </div>
          )}

          {tab === 'LATE_SUCCESS_REDEBIT' && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
              Re-debits {formatINR(target.amount)} from the retailer wallet because this FAILED
              transaction actually succeeded. Balance is allowed to go negative (dues).
            </div>
          )}

          {(tab === 'FORCE_SUCCESS' || tab === 'LATE_SUCCESS_REDEBIT') && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Operator Transaction ID (OP Txn ID){' '}
                {tab === 'LATE_SUCCESS_REDEBIT' || !isSuccessTxn ? '*' : '(optional)'}
              </label>
              <input
                type="text"
                required={tab === 'LATE_SUCCESS_REDEBIT' || !isSuccessTxn}
                value={opTxnId}
                onChange={(e) => setOpTxnId(e.target.value)}
                placeholder="e.g., OP9988776655"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              {tab === 'RAISE_COMPLAINT'
                ? 'Complaint Reason / Remark *'
                : `Admin Remark ${tab === 'REJECT_COMPLAINT' ? '*' : '(optional)'}`}
            </label>
            <textarea
              rows={3}
              required={tab === 'REJECT_COMPLAINT' || tab === 'RAISE_COMPLAINT'}
              disabled={tab === 'RAISE_COMPLAINT' && Boolean(activeComplaint)}
              value={adminRemark}
              onChange={(e) => setAdminRemark(e.target.value)}
              placeholder={
                tab === 'RAISE_COMPLAINT'
                  ? 'Customer did not receive recharge; please verify with operator...'
                  : tab === 'FORCE_SUCCESS'
                  ? 'Confirmed success from operator portal'
                  : tab === 'LATE_SUCCESS_REDEBIT'
                  ? 'Vendor confirmed late SUCCESS; re-debiting wallet'
                  : tab === 'FORCE_FAIL_REFUND'
                  ? 'Confirmed failed from vendor; wallet refunded'
                  : 'Mandatory reason for rejecting complaint...'
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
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
              disabled={
                submitting ||
                (tab === 'RAISE_COMPLAINT' && (guardLoading || Boolean(activeComplaint)))
              }
              className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed ${
                tab === 'RAISE_COMPLAINT'
                  ? 'bg-indigo-600 hover:bg-indigo-700'
                  : tab === 'FORCE_SUCCESS'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : tab === 'LATE_SUCCESS_REDEBIT'
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : tab === 'FORCE_FAIL_REFUND'
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-slate-800 hover:bg-slate-900'
              }`}
            >
              {submitting
                ? 'Processing...'
                : tab === 'RAISE_COMPLAINT'
                ? 'Submit & Forward to Vendor'
                : tab === 'FORCE_SUCCESS'
                ? isSuccessTxn
                  ? 'Save SUCCESS Update'
                  : 'Confirm Force Success'
                : tab === 'LATE_SUCCESS_REDEBIT'
                ? 'Confirm Re-Debit Wallet'
                : tab === 'FORCE_FAIL_REFUND'
                ? 'Confirm Fail & Refund'
                : 'Confirm Reject'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
