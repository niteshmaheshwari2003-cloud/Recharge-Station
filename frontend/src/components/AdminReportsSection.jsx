import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import AutoRefreshControl from './AutoRefreshControl';
import StatusBadge from './StatusBadge';
import AdminRechargeReportSection from './AdminRechargeReportSection';
import AdminReDebitLogsSection from './AdminReDebitLogsSection';
import ManualActionModal from './ManualActionModal';
import ManualComplaintModal from './ManualComplaintModal';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminReportsSection({
  users = [],
  vendors = [],
  pendingComplaintCount = 0,
  disputeOnly = false,
  refreshKey = 0,
  onPendingCountChange,
  onDataUpdated,
  onBanner,
}) {
  const { refreshEvent } = useAutoRefresh();
  const [subTab, setSubTab] = useState(disputeOnly ? 'complaints' : 'recharge');

  // Complaint Report state
  const [complaints, setComplaints] = useState([]);
  const [loadingComplaints, setLoadingComplaints] = useState(true);
  const [showFilters, setShowFilters] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [checkingId, setCheckingId] = useState(null);
  const [manualTarget, setManualTarget] = useState(null);
  const [manualComplaintOpen, setManualComplaintOpen] = useState(false);

  const fetchComplaints = useCallback(
    async (overrides = null, silent = false) => {
      if (!silent) setLoadingComplaints(true);
      const effectiveStatus = overrides?.status ?? statusFilter;
      const effectiveSource = overrides?.source ?? sourceFilter;
      const effectiveSearch = overrides?.search ?? searchQuery;
      const effectiveFrom = overrides?.date_from ?? dateFrom;
      const effectiveTo = overrides?.date_to ?? dateTo;
      try {
        const params = {};
        if (effectiveStatus && effectiveStatus !== 'ALL') params.status = effectiveStatus;
        if (effectiveSource && effectiveSource !== 'ALL') params.source = effectiveSource;
        if (effectiveSearch.trim()) params.search = effectiveSearch.trim();
        if (effectiveFrom) params.date_from = effectiveFrom;
        if (effectiveTo) params.date_to = effectiveTo;

        const [listRes, countRes] = await Promise.all([
          client.get('/admin/complaints', { params }),
          client.get('/admin/complaints/pending-count'),
        ]);
        setComplaints(listRes.data.complaints || []);
        if (onPendingCountChange) {
          onPendingCountChange(Number(countRes.data.pending_count || 0));
        }
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load complaints') });
      } finally {
        if (!silent) setLoadingComplaints(false);
      }
    },
    [statusFilter, sourceFilter, searchQuery, dateFrom, dateTo, onPendingCountChange, onBanner]
  );

  useEffect(() => {
    fetchComplaints();
  }, [fetchComplaints]);

  async function handleAutoCheck(complaint) {
    setCheckingId(complaint.id);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post(`/admin/complaints/${complaint.id}/auto-check`);
      const outcomeStatus = data.outcome?.status || data.complaint?.status;
      onBanner?.({
        type: outcomeStatus === 'PENDING' ? 'error' : 'success',
        text:
          outcomeStatus === 'PENDING'
            ? `Auto-Check for #${complaint.id} (${complaint.txn_id}): vendor still PENDING.`
            : `Auto-Check for #${complaint.id} (${complaint.txn_id}): ${outcomeStatus} — complaint ${data.complaint?.status}.`,
      });
      await fetchComplaints(null, true);
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Auto-check failed') });
    } finally {
      setCheckingId(null);
    }
  }

  function handleSearchSubmit(e) {
    e.preventDefault();
    fetchComplaints();
  }

  function handleResetFilters() {
    setStatusFilter('ALL');
    setSourceFilter('ALL');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    fetchComplaints({ status: 'ALL', source: 'ALL', search: '', date_from: '', date_to: '' });
  }

  const activeSubTab = disputeOnly ? 'complaints' : subTab;

  useEffect(() => {
    if ((refreshEvent.tick > 0 || refreshKey > 0) && activeSubTab === 'complaints') {
      if (
        !refreshEvent.manual &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      fetchComplaints(null, !refreshEvent.manual);
    }
  }, [refreshEvent, refreshKey, activeSubTab, fetchComplaints]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!disputeOnly ? (
          <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-sm">
            <button
              type="button"
              onClick={() => setSubTab('recharge')}
              className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
                activeSubTab === 'recharge'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Recharge Report
            </button>
            <button
              type="button"
              onClick={() => setSubTab('complaints')}
              className={`rounded-lg px-4 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                activeSubTab === 'complaints'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Dispute Report</span>
              {pendingComplaintCount > 0 && (
                <span className="rounded-full bg-amber-400 px-1.5 py-0.2 text-[10px] font-bold text-slate-950">
                  {pendingComplaintCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('redebit')}
              className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
                activeSubTab === 'redebit'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Re-Debit Logs
            </button>
          </div>
        ) : (
          <div className="text-xs text-slate-500">
            Consolidated dispute queue with instant vendor Auto-Check, Manual Action, and manual
            complaint creation.
          </div>
        )}

        {activeSubTab === 'complaints' && (
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {showFilters ? 'Hide Search Panel' : 'Show Search Panel'}
          </button>
        )}
      </div>

      {activeSubTab === 'complaints' && (
        <>
          {showFilters && (
            <form
              onSubmit={handleSearchSubmit}
              className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Complaint Status
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">ALL</option>
                  <option value="PENDING">PENDING</option>
                  <option value="RESOLVED">RESOLVED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Source
                </label>
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">ALL</option>
                  <option value="MANUAL">MANUAL</option>
                  <option value="AUTO">AUTO</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  From Date (IST)
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  To Date (IST)
                </label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Search (RecId / No / User)
                </label>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="TXN... or 9876543210"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Reset
                </button>
              </div>
            </form>
          )}

          <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-bold text-slate-900">Complaint Report</h2>
                <span className="text-xs text-slate-500">{complaints.length} record(s)</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AutoRefreshControl refreshing={loadingComplaints} />
                <button
                  type="button"
                  onClick={() => setManualComplaintOpen(true)}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  + Add Manual Complaint
                </button>
              </div>
            </div>

            {loadingComplaints ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Loading complaints...
              </div>
            ) : complaints.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No complaints matching filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">Source</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">
                        ComplainDate
                      </th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">
                        ComplainStatus
                      </th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">RecId</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">RcDate</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">RcStatus</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">
                        CustomerNo
                      </th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-600">
                        Vendor Forward
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {complaints.map((c) => {
                      const complaintSource =
                        c.source || (c.raised_by === 'ADMIN' ? 'MANUAL' : 'AUTO');
                      const isManualSource = complaintSource === 'MANUAL';
                      return (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                            <span>{c.user_name || `User #${c.user_id}`}</span>
                            {c.raised_by === 'ADMIN' && (
                              <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                                ADMIN
                              </span>
                            )}
                          </div>
                          {c.reason && (
                            <div className="text-xs text-slate-500 max-w-xs truncate" title={c.reason}>
                              {c.reason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                              isManualSource
                                ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                                : 'border-slate-200 bg-slate-100 text-slate-700'
                            }`}
                          >
                            {complaintSource}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {formatDateTime(c.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={c.status} />
                            {c.status === 'PENDING' && (
                              <>
                                <button
                                  type="button"
                                  disabled={checkingId === c.id}
                                  onClick={() => handleAutoCheck(c)}
                                  className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                                >
                                  {checkingId === c.id ? 'Checking...' : 'Auto-Check'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setManualTarget({
                                      complaint_id: c.id,
                                      txn_id: c.txn_id,
                                      mobile: c.customer_no,
                                      operator: c.operator,
                                      amount: c.amount,
                                      status: c.rc_status,
                                      reason: c.reason,
                                    })
                                  }
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                  Manual Action
                                </button>
                              </>
                            )}
                          </div>
                          {c.status !== 'PENDING' && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              Resolved: {formatDateTime(c.updated_at)}
                            </div>
                          )}
                          {c.admin_remark && (
                            <div className="mt-0.5 text-xs text-slate-500">
                              Remark: {c.admin_remark}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-800">
                          <div>{c.txn_id}</div>
                          <div className="text-[11px] text-slate-500">
                            {c.operator} · {formatINR(c.amount)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {formatDateTime(c.rc_date)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={c.rc_status} />
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800">{c.customer_no}</td>
                        <td className="px-4 py-3 text-xs">
                          <div className="font-medium text-slate-700">
                            {c.vendor_name || (c.vendor_id ? `Vendor #${c.vendor_id}` : '-')}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              title={c.vendor_complaint_response || ''}
                              className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                c.vendor_complaint_status === 'SENT'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : c.vendor_complaint_status === 'FAILED'
                                    ? 'bg-rose-100 text-rose-700'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {c.vendor_complaint_status || 'MANUAL_PENDING'}
                            </span>
                            {c.vendor_complaint_ref && (
                              <span className="font-mono text-[11px] text-slate-500">
                                {c.vendor_complaint_ref}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {activeSubTab === 'recharge' && (
        <AdminRechargeReportSection
          users={users}
          vendors={vendors}
          onDataUpdated={() => {
            fetchComplaints();
            onDataUpdated?.();
          }}
          onBanner={onBanner}
        />
      )}

      {activeSubTab === 'redebit' && <AdminReDebitLogsSection onBanner={onBanner} />}

      <ManualActionModal
        target={manualTarget}
        onClose={() => setManualTarget(null)}
        onSuccess={async (msg) => {
          onBanner?.({ type: 'success', text: msg });
          await fetchComplaints(null, true);
          await onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />

      <ManualComplaintModal
        isOpen={manualComplaintOpen}
        onClose={() => setManualComplaintOpen(false)}
        onSuccess={async (msg, createdComplaint) => {
          onBanner?.({ type: 'success', text: msg });
          if (createdComplaint?.id) {
            setComplaints((prev) => {
              const filtered = prev.filter((item) => item.id !== createdComplaint.id);
              return [createdComplaint, ...filtered];
            });
          }
          await fetchComplaints(null, true);
          await onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />
    </div>
  );
}
