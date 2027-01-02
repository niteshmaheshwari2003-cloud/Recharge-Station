import { useCallback, useEffect, useState } from 'react';
import client, { downloadRetailerRechargesCsv } from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { OPERATORS } from '../../utils/constants';
import { formatINR, formatReportShortDate, getApiErrorMessage } from '../../utils/formatters';

const INITIAL_FILTERS = {
  date_from: '',
  date_to: '',
  operator: 'ALL',
  status: 'ALL',
  mobile: '',
  txn_id: '',
};

const COMPLAINT_PRESETS = [
  'Recharge not received',
  'Wrong plan credited',
  'Other',
];

function formatChargedAmount(val) {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0.00';
  const fixed4 = num.toFixed(4);
  if (fixed4.endsWith('00')) {
    return num.toFixed(2);
  }
  return fixed4.replace(/0+$/, '');
}

function getCommissionAmountInr(row) {
  const saved = Number(row?.commission_amt ?? row?.commission ?? 0);
  if (Number.isFinite(saved) && saved > 0) return saved;
  const amt = Number(row?.amount ?? 0);
  const charged = Number(row?.charged_amt ?? row?.charged_amount ?? row?.net_debit ?? 0);
  if (Number.isFinite(amt) && Number.isFinite(charged) && charged > 0) {
    return Math.max(0, amt - charged);
  }
  return 0;
}

function getStatusLabel(rawStatus) {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (s === 'SUCCESS') return 'Success';
  if (s === 'FAILED') return 'Failed';
  return 'Pending';
}

export default function RetailerRechargeReportSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [draftFilters, setDraftFilters] = useState(INITIAL_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [total, setTotal] = useState(0);
  const [transactions, setTransactions] = useState([]);
  const [summary, setSummary] = useState({
    total_count: 0,
    success_count: 0,
    pending_count: 0,
    failed_count: 0,
    total_success_amount: 0,
    total_pending_amount: 0,
    total_failed_amount: 0,
    total_commission_earned: 0,
  });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Receipt / details modal
  const [receiptTxn, setReceiptTxn] = useState(null);

  // Raise Complaint modal
  const [complaintTxn, setComplaintTxn] = useState(null);
  const [complaintPreset, setComplaintPreset] = useState('Recharge not received');
  const [complaintReason, setComplaintReason] = useState('Recharge not received');
  const [complaintSubmitting, setComplaintSubmitting] = useState(false);
  const [complaintError, setComplaintError] = useState('');

  const buildParams = useCallback((filters, p, l) => {
    const params = { page: p, limit: l };
    if (filters.date_from) params.date_from = filters.date_from;
    if (filters.date_to) params.date_to = filters.date_to;
    if (filters.operator && filters.operator !== 'ALL') params.operator = filters.operator;
    if (filters.status && filters.status !== 'ALL') params.status = filters.status;
    if (filters.mobile.trim()) params.mobile = filters.mobile.trim();
    if (filters.txn_id.trim()) params.txn_id = filters.txn_id.trim();
    return params;
  }, []);

  const fetchReport = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = buildParams(appliedFilters, page, limit);
        const { data } = await client.get('/retailer/reports/recharges', { params });
        setTransactions(data.transactions || []);
        setTotal(Number(data.total || 0));
        if (data.summary) setSummary(data.summary);
      } catch (err) {
        if (!silent) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load recharge report') });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [appliedFilters, page, limit, buildParams, onBanner]
  );

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (!refreshEvent.manual && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      fetchReport(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchReport]);

  function handleSearch(e) {
    e.preventDefault();
    setPage(1);
    setAppliedFilters({ ...draftFilters });
  }

  function handleReset() {
    setDraftFilters(INITIAL_FILTERS);
    setAppliedFilters(INITIAL_FILTERS);
    setPage(1);
  }

  async function handleExport() {
    setExporting(true);
    try {
      const params = buildParams(appliedFilters, 1, limit);
      delete params.page;
      delete params.limit;
      await downloadRetailerRechargesCsv(params);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export CSV') });
    } finally {
      setExporting(false);
    }
  }

  function openComplaintModal(txn) {
    if (String(txn?.status || '').toUpperCase() !== 'SUCCESS' || txn?.active_complaint_id) {
      return;
    }
    setComplaintTxn(txn);
    setComplaintPreset('Recharge not received');
    setComplaintReason('Recharge not received');
    setComplaintError('');
  }

  async function handleComplaintSubmit(e) {
    e.preventDefault();
    if (!complaintTxn || complaintTxn.active_complaint_id) return;

    const finalReason = complaintReason.trim() || complaintPreset;
    if (!finalReason) {
      setComplaintError('Please enter a complaint remark / reason.');
      return;
    }

    setComplaintSubmitting(true);
    setComplaintError('');
    try {
      const { data } = await client.post('/complaints', {
        txn_id: complaintTxn.txn_id || complaintTxn.our_txn_id,
        our_txn_id: complaintTxn.our_txn_id,
        recharge_id: complaintTxn.id,
        reason: finalReason,
      });

      const createdId = data?.complaint?.id || 'OPEN';
      const createdStatus = data?.complaint?.status || 'PENDING';
      const targetTxnId = complaintTxn.txn_id;

      setTransactions((prev) =>
        prev.map((row) =>
          row.txn_id === targetTxnId
            ? {
                ...row,
                active_complaint_id: createdId,
                active_complaint_status: createdStatus,
              }
            : row
        )
      );

      if (receiptTxn && receiptTxn.txn_id === targetTxnId) {
        setReceiptTxn((prev) =>
          prev
            ? {
                ...prev,
                active_complaint_id: createdId,
                active_complaint_status: createdStatus,
              }
            : null
        );
      }

      onBanner?.({
        type: 'success',
        text: `Complaint #${createdId} raised for ${complaintTxn.our_txn_id || complaintTxn.txn_id}.`,
      });
      setComplaintTxn(null);
      await fetchReport(true);
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Failed to raise complaint');
      setComplaintError(msg);
      if (err?.response?.status === 409 && err?.response?.data?.active_complaint) {
        const active = err.response.data.active_complaint;
        const targetTxnId = complaintTxn.txn_id;
        setTransactions((prev) =>
          prev.map((row) =>
            row.txn_id === targetTxnId
              ? {
                  ...row,
                  active_complaint_id: active.id,
                  active_complaint_status: active.status,
                }
              : row
          )
        );
      }
    } finally {
      setComplaintSubmitting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Total Success Amount
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_success_amount)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">{summary.success_count} txn(s)</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-700">Total Pending</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_pending_amount)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">{summary.pending_count} txn(s)</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-rose-700">Total Failed</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {formatINR(summary.total_failed_amount)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">{summary.failed_count} txn(s)</div>
        </div>
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-indigo-700">
            Total Commission Earned
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatINR(summary.total_commission_earned)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Across {summary.total_count} filtered</div>
        </div>
      </div>

      <form
        onSubmit={handleSearch}
        className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            value={draftFilters.date_from}
            onChange={(e) => setDraftFilters((f) => ({ ...f, date_from: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            value={draftFilters.date_to}
            onChange={(e) => setDraftFilters((f) => ({ ...f, date_to: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Service / Operator</label>
          <select
            value={draftFilters.operator}
            onChange={(e) => setDraftFilters((f) => ({ ...f, operator: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="ALL">All Operators</option>
            {OPERATORS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
          <select
            value={draftFilters.status}
            onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="ALL">All Statuses</option>
            <option value="SUCCESS">Success</option>
            <option value="PENDING">Pending</option>
            <option value="FAILED">Failed</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Account / Number</label>
          <input
            type="text"
            value={draftFilters.mobile}
            onChange={(e) => setDraftFilters((f) => ({ ...f, mobile: e.target.value }))}
            placeholder="9876543210"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">TransId / Client TransId</label>
          <input
            type="text"
            value={draftFilters.txn_id}
            onChange={(e) => setDraftFilters((f) => ({ ...f, txn_id: e.target.value }))}
            placeholder="TransId / Client TransId / OPID"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
          />
        </div>
        <div className="sm:col-span-6 flex flex-wrap items-center justify-end gap-2">
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Search
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Reset
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExport}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {exporting ? 'Exporting...' : 'Export to CSV'}
          </button>
        </div>
      </form>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-bold text-slate-900">Recharge Report</h2>
            <span className="text-xs text-slate-500">{total} total record(s)</span>
            <span className="text-[11px] text-slate-400">
              Tip: Click a green <strong className="text-emerald-700">Success</strong> badge to raise a complaint
            </span>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            >
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n} / page
                </option>
              ))}
            </select>
            <AutoRefreshControl refreshing={loading} />
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading recharge report...</div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No transactions matching your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Date</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">TransId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Client TransId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Service</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Account</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600 whitespace-nowrap">Amount</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600 whitespace-nowrap">Charged Amt</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600 whitespace-nowrap">Commission (₹)</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">State</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Gst</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Category</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Status</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600 whitespace-nowrap">Remarks / OPID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {transactions.map((txn) => {
                  const statusLabel = getStatusLabel(txn.status);
                  const isSuccess = statusLabel === 'Success';
                  const hasActiveComplaint = Boolean(txn.active_complaint_id);

                  return (
                    <tr key={txn.txn_id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatReportShortDate(txn.date || txn.req_time || txn.created_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setReceiptTxn(txn)}
                          title="View receipt / transaction details"
                          className="font-mono font-semibold text-indigo-700 hover:text-indigo-900 hover:underline text-left"
                        >
                          {txn.our_txn_id || txn.txn_id}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {txn.client_txn_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">
                        {txn.service || txn.operator}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                        {txn.account || txn.mobile}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                        {Number(txn.amount || 0).toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-800 whitespace-nowrap">
                        {formatChargedAmount(txn.charged_amount ?? txn.net_debit)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-emerald-700 whitespace-nowrap">
                        ₹{getCommissionAmountInr(txn).toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {txn.state || txn.circle || '-'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-[10px] font-bold border ${
                            String(txn.gst || '').toUpperCase().includes('WITHOUT')
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-sky-50 text-sky-700 border-sky-200'
                          }`}
                        >
                          {txn.gst || 'WITH GST'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {txn.category || 'Non Roffer'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {isSuccess ? (
                            hasActiveComplaint ? (
                              <span
                                title={`Complaint #${txn.active_complaint_id} (${txn.active_complaint_status || 'OPEN'}) already active`}
                                className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 opacity-85 cursor-not-allowed"
                              >
                                Success
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openComplaintModal(txn)}
                                title="Click to raise complaint"
                                className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-200 cursor-pointer transition-colors"
                              >
                                Success
                              </button>
                            )
                          ) : statusLabel === 'Failed' ? (
                            <span className="inline-flex items-center rounded-full border border-rose-300 bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                              Failed
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                              Pending
                            </span>
                          )}

                          {hasActiveComplaint && (
                            <span
                              title={`Complaint #${txn.active_complaint_id} is ${txn.active_complaint_status || 'OPEN'}`}
                              className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800"
                            >
                              Complaint Open
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {txn.remarks_opid || txn.op_ref_id || '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Receipt / Transaction Details Modal */}
      {receiptTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Transaction Receipt</h3>
                <p className="text-xs font-mono text-slate-500">
                  {receiptTxn.our_txn_id || receiptTxn.txn_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptTxn(null)}
                className="rounded px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <dl className="mt-4 divide-y divide-slate-100 text-xs">
              {[
                ['Date', formatReportShortDate(receiptTxn.date || receiptTxn.req_time)],
                ['TransId', receiptTxn.our_txn_id || receiptTxn.txn_id],
                ['Client TransId', receiptTxn.client_txn_id || '-'],
                ['Service', receiptTxn.service || receiptTxn.operator],
                ['Account', receiptTxn.account || receiptTxn.mobile],
                ['Amount', formatINR(receiptTxn.amount)],
                ['Charged Amt', `₹${formatChargedAmount(receiptTxn.charged_amount ?? receiptTxn.net_debit)}`],
                ['Commission (₹)', `₹${getCommissionAmountInr(receiptTxn).toFixed(2)}`],
                ['State', receiptTxn.state || receiptTxn.circle || '-'],
                ['Gst', receiptTxn.gst || 'WITH GST'],
                ['Category', receiptTxn.category || 'Non Roffer'],
                ['Status', getStatusLabel(receiptTxn.status)],
                ['Remarks / OPID', receiptTxn.remarks_opid || receiptTxn.op_ref_id || '-'],
              ].map(([label, val]) => (
                <div key={label} className="py-2 flex items-center justify-between gap-4">
                  <dt className="font-semibold text-slate-500">{label}</dt>
                  <dd className="font-mono font-semibold text-slate-900 text-right">{val}</dd>
                </div>
              ))}
            </dl>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              {getStatusLabel(receiptTxn.status) === 'Success' && !receiptTxn.active_complaint_id && (
                <button
                  type="button"
                  onClick={() => {
                    const target = receiptTxn;
                    setReceiptTxn(null);
                    openComplaintModal(target);
                  }}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100"
                >
                  Raise Complaint
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Print
              </button>
              <button
                type="button"
                onClick={() => setReceiptTxn(null)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Raise Complaint Modal */}
      {complaintTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">Raise Complaint</h3>
              <button
                type="button"
                onClick={() => setComplaintTxn(null)}
                className="rounded px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500 font-semibold">TransId:</span>
                <span className="font-mono font-bold text-slate-900">
                  {complaintTxn.our_txn_id || complaintTxn.txn_id}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-semibold">Account:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {complaintTxn.account || complaintTxn.mobile}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-semibold">Service:</span>
                <span className="font-semibold text-slate-900">
                  {complaintTxn.service || complaintTxn.operator}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-semibold">Amount:</span>
                <span className="font-bold text-slate-900">{formatINR(complaintTxn.amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-semibold">OPID:</span>
                <span className="font-mono text-slate-800">
                  {complaintTxn.remarks_opid || complaintTxn.op_ref_id || '-'}
                </span>
              </div>
            </div>

            <form onSubmit={handleComplaintSubmit} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Quick Reason
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {COMPLAINT_PRESETS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setComplaintPreset(opt);
                        if (opt !== 'Other') {
                          setComplaintReason(opt);
                        } else {
                          setComplaintReason('');
                        }
                      }}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition-colors ${
                        complaintPreset === opt
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Remark / Reason <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={complaintReason}
                  onChange={(e) => setComplaintReason(e.target.value)}
                  placeholder="Describe your issue (e.g., Recharge not received)..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              {complaintError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {complaintError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setComplaintTxn(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={complaintSubmitting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {complaintSubmitting ? 'Submitting...' : 'Submit Complaint'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
