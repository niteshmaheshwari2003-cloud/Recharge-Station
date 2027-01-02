import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import StatusBadge from './StatusBadge';
import AdminCompanyBanksSection from './AdminCompanyBanksSection';
import AdminVanLogsSection from './AdminVanLogsSection';
import AdminBankLedgerSection from './AdminBankLedgerSection';
import AdminAutoWalletToggleCard from './AdminAutoWalletToggleCard';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminFundsSection({
  forcedSubTab = null,
  onPendingCountChange,
  onWalletUpdated,
  onBanner,
}) {
  const [subTab, setSubTab] = useState(forcedSubTab || 'requests');
  const activeSubTab = forcedSubTab || subTab;
  const [banks, setBanks] = useState([]);
  const [requests, setRequests] = useState([]);
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [searchQuery, setSearchQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);

  const [decisionModal, setDecisionModal] = useState(null);
  const [adminRemark, setAdminRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const reqParams = {};
      if (searchQuery.trim()) reqParams.search = searchQuery.trim();
      if (fromDate) reqParams.from = fromDate;
      if (toDate) reqParams.to = toDate;

      const [banksRes, reqsRes] = await Promise.all([
        client.get('/admin/banks'),
        client.get('/admin/fund-requests', { params: reqParams }),
      ]);
      const list = reqsRes.data.fund_requests || [];
      setBanks(banksRes.data.banks || []);
      setRequests(list);
      onPendingCountChange?.(list.filter((r) => r.status === 'PENDING').length);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load bank & fund data') });
    } finally {
      setLoading(false);
    }
  }, [searchQuery, fromDate, toDate, onPendingCountChange, onBanner]);

  function handleExportFundCsv() {
    const esc = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = ['ID', 'User', 'Bank', 'Amount', 'Mode', 'UTR / Ref', 'Status', 'Created At (IST)', 'Admin Remark'];
    const lines = [headers.map(esc).join(',')];
    for (const r of filteredRequests) {
      lines.push(
        [
          r.id,
          r.user_name || `User #${r.user_id}`,
          r.bank_name || '',
          Number(r.amount || 0).toFixed(2),
          r.payment_mode,
          r.utr_number,
          r.status,
          formatDateTime(r.created_at),
          r.admin_remark || '',
        ]
          .map(esc)
          .join(',')
      );
    }
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `wallet-requests-${fromDate || 'all'}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredRequests =
    statusFilter === 'ALL' ? requests : requests.filter((r) => r.status === statusFilter);

  async function handleConfirmDecision(e) {
    e.preventDefault();
    if (!decisionModal) return;
    setSubmitting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { request, decision } = decisionModal;
      const endpoint =
        decision === 'APPROVED'
          ? `/admin/fund-requests/${request.id}/approve`
          : `/admin/fund-requests/${request.id}/reject`;
      const { data } = await client.post(endpoint, {
        admin_remark: adminRemark.trim(),
      });
      onBanner?.({
        type: 'success',
        text:
          decision === 'APPROVED'
            ? `Approved #${request.id} (${formatINR(request.amount)}) for ${
                request.user_name
              }. New balance: ${formatINR(data.closing_balance)}`
            : `Rejected fund request #${request.id} for ${request.user_name}.`,
      });
      setDecisionModal(null);
      setAdminRemark('');
      await loadData();
      if (decision === 'APPROVED') {
        onWalletUpdated?.();
      }
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to process fund request') });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <AdminAutoWalletToggleCard onBanner={onBanner} compact />
      {!forcedSubTab && (
        <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-sm">
          <button
            type="button"
            onClick={() => setSubTab('requests')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              activeSubTab === 'requests'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Fund Requests ({requests.filter((r) => r.status === 'PENDING').length} Pending)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('banks')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              activeSubTab === 'banks'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Bank Details ({banks.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('van')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              activeSubTab === 'van'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            VAN Auto-Load Logs
          </button>
          <button
            type="button"
            onClick={() => setSubTab('ledger')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              activeSubTab === 'ledger'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Bank Settlement / Ledger
          </button>
        </div>
      )}

      {activeSubTab === 'banks' && (
        <AdminCompanyBanksSection
          banks={banks}
          loading={loading}
          onChanged={loadData}
          onBanner={onBanner}
        />
      )}

      {activeSubTab === 'van' && (
        <AdminVanLogsSection onWalletUpdated={onWalletUpdated} onBanner={onBanner} />
      )}

      {activeSubTab === 'ledger' && <AdminBankLedgerSection onBanner={onBanner} />}

      {activeSubTab === 'requests' && (
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">Wallet Requests & Bank Transfers</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="From Date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            />
            <input
              type="date"
              aria-label="To Date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
            />
            {(fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                }}
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                All Dates
              </button>
            )}
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search UTR or User..."
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              {['PENDING', 'APPROVED', 'REJECTED', 'ALL'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    statusFilter === st
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleExportFundCsv}
              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              Export CSV / Excel
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading fund requests...</div>
        ) : filteredRequests.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No fund requests found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Mode</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">UTR</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Created</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredRequests.map((req) => (
                  <tr key={req.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {req.user_name || `User #${req.user_id}`}
                      </div>
                      {req.bank_name && (
                        <div className="text-xs text-slate-500">{req.bank_name}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900">
                      {formatINR(req.amount)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{req.payment_mode}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800">
                      <div>{req.utr_number}</div>
                      {req.user_remark && (
                        <div className="font-sans text-[11px] text-slate-500">
                          Note: {req.user_remark}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={req.status} />
                      {req.admin_remark && (
                        <div className="mt-1 text-xs text-slate-500">{req.admin_remark}</div>
                      )}
                      {req.approved_by && (
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          By: {req.approved_by}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(req.created_at)}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {req.status === 'PENDING' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionModal({ request: req, decision: 'APPROVED' });
                              setAdminRemark('');
                            }}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionModal({ request: req, decision: 'REJECTED' });
                              setAdminRemark('');
                            }}
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            Reject
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400">Processed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {decisionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-900">
              {decisionModal.decision === 'APPROVED' ? 'Approve' : 'Reject'} Fund Request #
              {decisionModal.request.id}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {decisionModal.request.user_name} · {formatINR(decisionModal.request.amount)} · UTR:{' '}
              {decisionModal.request.utr_number}
            </p>
            <form onSubmit={handleConfirmDecision} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Admin Remark{' '}
                  {decisionModal.decision === 'REJECTED' ? '*' : '(optional)'}
                </label>
                <input
                  type="text"
                  required={decisionModal.decision === 'REJECTED'}
                  value={adminRemark}
                  onChange={(e) => setAdminRemark(e.target.value)}
                  placeholder={
                    decisionModal.decision === 'REJECTED'
                      ? 'Reason for rejecting request'
                      : 'Verified against bank statement'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDecisionModal(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                    decisionModal.decision === 'APPROVED'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {submitting ? 'Processing...' : `Confirm ${decisionModal.decision}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
