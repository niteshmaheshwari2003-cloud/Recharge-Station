import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { getSocket } from '../socket';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import { formatDateTime } from '../utils/formatDateTime';
import { getApiErrorMessage } from '../utils/formatters';

const STATUS_BADGE = {
  submitted: 'bg-amber-100 text-amber-800 border-amber-200',
  under_review: 'bg-amber-100 text-amber-800 border-amber-200',
  approved: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  rejected: 'bg-rose-100 text-rose-800 border-rose-200',
  pending: 'bg-slate-100 text-slate-700 border-slate-200',
};

const DOC_LABELS = {
  aadhaar_front: 'Aadhaar Front',
  aadhaar_back: 'Aadhaar Back',
  pan_card: 'PAN Card',
  gst_certificate: 'GST Certificate',
  cancelled_cheque: 'Cancelled Cheque / Shop Proof',
};

export default function AdminKycRequestsSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [statusFilter, setStatusFilter] = useState('all');
  const [requests, setRequests] = useState([]);
  const [counts, setCounts] = useState({
    submitted: 0,
    approved: 0,
    rejected: 0,
    pending: 0,
  });
  const [loading, setLoading] = useState(true);
  const [selectedReq, setSelectedReq] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  const [docPreview, setDocPreview] = useState(null);
  const [loadingDocField, setLoadingDocField] = useState('');

  const loadKycRequests = useCallback(
    async (filterValue = statusFilter, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/kyc', {
          params: { status: filterValue },
        });
        setRequests(data.requests || []);
        if (data.counts) setCounts(data.counts);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load KYC requests') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [statusFilter, onBanner]
  );

  useEffect(() => {
    loadKycRequests(statusFilter, false);
  }, [statusFilter, loadKycRequests]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (
        !refreshEvent.manual &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      loadKycRequests(statusFilter, !refreshEvent.manual);
    }
  }, [refreshEvent, statusFilter, loadKycRequests]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleKycUpdated = () => {
      loadKycRequests(statusFilter, true);
    };

    sock.on('kyc:updated', handleKycUpdated);
    return () => {
      sock.off('kyc:updated', handleKycUpdated);
    };
  }, [statusFilter, loadKycRequests]);

  useEffect(() => {
    return () => {
      if (docPreview?.objectUrl) {
        URL.revokeObjectURL(docPreview.objectUrl);
      }
    };
  }, [docPreview]);

  function openReviewModal(row) {
    setSelectedReq(row);
    setRejectionReason(row.rejection_reason || '');
    setShowRejectBox(false);
    if (docPreview?.objectUrl) {
      URL.revokeObjectURL(docPreview.objectUrl);
      setDocPreview(null);
    }
  }

  function closeReviewModal() {
    if (docPreview?.objectUrl) {
      URL.revokeObjectURL(docPreview.objectUrl);
    }
    setDocPreview(null);
    setSelectedReq(null);
    setRejectionReason('');
    setShowRejectBox(false);
  }

  async function handlePreviewDocument(userId, docField, downloadOnly = false) {
    setLoadingDocField(docField);
    try {
      const response = await client.get(`/kyc/documents/${userId}/${docField}`, {
        params: downloadOnly ? { download: '1' } : undefined,
        responseType: 'blob',
      });
      const mimeType =
        response.headers['content-type'] || response.data?.type || 'application/octet-stream';
      const objectUrl = URL.createObjectURL(response.data);

      if (downloadOnly) {
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = `${docField}_user_${userId}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        return;
      }

      if (docPreview?.objectUrl) {
        URL.revokeObjectURL(docPreview.objectUrl);
      }
      setDocPreview({
        field: docField,
        label: DOC_LABELS[docField] || docField,
        objectUrl,
        mimeType,
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to fetch KYC document') });
    } finally {
      setLoadingDocField('');
    }
  }

  async function handleDecision(decision) {
    if (!selectedReq) return;
    if (decision === 'rejected' && !rejectionReason.trim()) {
      onBanner?.({ type: 'error', text: 'Please enter a rejection reason before rejecting.' });
      return;
    }

    setReviewing(true);
    try {
      const targetId = selectedReq.id || selectedReq.user_id;
      const { data } = await client.post(`/admin/kyc/${targetId}/review`, {
        status: decision,
        rejection_reason: decision === 'rejected' ? rejectionReason.trim() : null,
      });
      onBanner?.({
        type: 'success',
        text:
          data.message ||
          (decision === 'approved'
            ? `Approved KYC for ${selectedReq.business_name}`
            : `Rejected KYC for ${selectedReq.business_name}`),
      });
      closeReviewModal();
      await loadKycRequests(statusFilter, true);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update KYC decision') });
    } finally {
      setReviewing(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Partner KYC Requests</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Review submitted Aadhaar, PAN, GST, and business documents for Partner accounts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[
              {
                id: 'all',
                label: 'All',
                count: counts.submitted + counts.approved + counts.rejected,
              },
              { id: 'submitted', label: 'Submitted', count: counts.submitted },
              { id: 'approved', label: 'Approved', count: counts.approved },
              { id: 'rejected', label: 'Rejected', count: counts.rejected },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    statusFilter === tab.id
                      ? 'bg-blue-500/40 text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => loadKycRequests(statusFilter, false)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Partner</th>
                <th className="px-4 py-3 text-left font-semibold">Business / Entity</th>
                <th className="px-4 py-3 text-left font-semibold">Aadhaar / PAN / GST</th>
                <th className="px-4 py-3 text-left font-semibold">Submitted At</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Loading Partner KYC requests...
                  </td>
                </tr>
              ) : requests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No KYC submissions found for filter "{statusFilter}".
                  </td>
                </tr>
              ) : (
                requests.map((row) => {
                  const st = String(row.status || 'pending').toLowerCase();
                  return (
                    <tr key={`${row.user_id}-${row.id || 'p'}`} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{row.user_name}</div>
                        <div className="text-slate-500">{row.user_email}</div>
                        {row.user_phone && (
                          <div className="text-slate-400">{row.user_phone}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">
                          {row.business_name || '-'}
                        </div>
                        <div className="text-slate-500">{row.entity_type || '-'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-700 space-y-0.5">
                        <div>Aadhaar: {row.aadhaar_number || '-'}</div>
                        <div>PAN: {row.pan_number || '-'}</div>
                        <div>GST: {row.gst_number || 'N/A'}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {formatDateTime(row.submitted_at)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                            STATUS_BADGE[st] || STATUS_BADGE.pending
                          }`}
                        >
                          {st}
                        </span>
                        {st === 'rejected' && row.rejection_reason && (
                          <p className="mt-1 max-w-xs text-[11px] text-rose-700 truncate">
                            {row.rejection_reason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openReviewModal(row)}
                          className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                        >
                          Review Docs
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-4 py-6 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl bg-white p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  KYC Verification Review — {selectedReq.business_name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Partner: {selectedReq.user_name} ({selectedReq.user_email}) · Submitted{' '}
                  {formatDateTime(selectedReq.submitted_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={closeReviewModal}
                className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <p className="font-semibold text-slate-400 uppercase text-[10px]">Entity Type</p>
                <p className="mt-1 font-semibold text-slate-900">{selectedReq.entity_type || '-'}</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <p className="font-semibold text-slate-400 uppercase text-[10px]">Aadhaar Number</p>
                <p className="mt-1 font-mono font-semibold text-slate-900">
                  {selectedReq.aadhaar_number || '-'}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <p className="font-semibold text-slate-400 uppercase text-[10px]">PAN / GST</p>
                <p className="mt-1 font-mono font-semibold text-slate-900">
                  {selectedReq.pan_number || '-'}
                  {selectedReq.gst_number ? ` · ${selectedReq.gst_number}` : ''}
                </p>
              </div>
            </div>

            {String(selectedReq.status || '').toLowerCase() === 'rejected' &&
              selectedReq.rejection_reason && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                <span className="font-bold">Last Rejection Reason:</span>{' '}
                {selectedReq.rejection_reason}
              </div>
            )}

            <div className="mt-5">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 mb-2.5">
                Submitted Documents
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {Object.entries(selectedReq.documents || {}).map(([field, url]) => {
                  const available = Boolean(url);
                  return (
                    <div
                      key={field}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-semibold text-slate-700">
                        {DOC_LABELS[field] || field}
                      </span>
                      {available ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={loadingDocField === field}
                            onClick={() => handlePreviewDocument(selectedReq.user_id, field, false)}
                            className="rounded bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                          >
                            {loadingDocField === field ? '...' : 'Preview'}
                          </button>
                          <button
                            type="button"
                            disabled={loadingDocField === field}
                            onClick={() => handlePreviewDocument(selectedReq.user_id, field, true)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            Download
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">Not uploaded</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {docPreview && (
              <div className="mt-4 rounded-xl border border-slate-300 bg-slate-100 p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">
                    Preview: {docPreview.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(docPreview.objectUrl);
                      setDocPreview(null);
                    }}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    Hide Preview
                  </button>
                </div>
                <div className="flex justify-center">
                  {docPreview.mimeType.includes('pdf') ? (
                    <iframe
                      title={docPreview.label}
                      src={docPreview.objectUrl}
                      className="w-full h-80 rounded-lg border border-slate-200 bg-white"
                    />
                  ) : (
                    <img
                      src={docPreview.objectUrl}
                      alt={docPreview.label}
                      className="max-h-80 w-auto rounded-lg object-contain bg-white border border-slate-200"
                    />
                  )}
                </div>
              </div>
            )}

            {showRejectBox && (
              <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-4">
                <label className="block text-xs font-bold text-rose-900 mb-1.5">
                  Rejection Reason (Required)
                </label>
                <textarea
                  rows={3}
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="Explain clearly what is wrong (e.g., PAN image blurry or Aadhaar number mismatch)..."
                  className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-rose-500 focus:outline-none"
                />
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRejectBox(false)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={reviewing || !rejectionReason.trim()}
                    onClick={() => handleDecision('rejected')}
                    className="rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {reviewing ? 'Saving...' : 'Confirm Reject KYC'}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
              {!showRejectBox && (
                <button
                  type="button"
                  disabled={reviewing}
                  onClick={() => setShowRejectBox(true)}
                  className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  Reject
                </button>
              )}
              <button
                type="button"
                disabled={reviewing}
                onClick={() => handleDecision('approved')}
                className="rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {reviewing ? 'Saving...' : 'Approve KYC'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
