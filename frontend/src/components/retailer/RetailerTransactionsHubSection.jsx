import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../../api/client';
import AutoRefreshControl from '../AutoRefreshControl';
import StatusBadge from '../StatusBadge';
import TransactionsTable from '../TransactionsTable';
import RetailerRechargeReportSection from './RetailerRechargeReportSection';
import { CIRCLES, OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function RetailerTransactionsHubSection({
  subTab = 'pending',
  onSubTabChange,
  transactions = [],
  complaints = [],
  loading = false,
  refreshing = false,
  onRechargeSuccess,
  onRaiseComplaint,
  onBanner,
}) {
  const [mobile, setMobile] = useState('');
  const [operator, setOperator] = useState('JIO');
  const [circle, setCircle] = useState('MP & CG');
  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [searchStatus, setSearchStatus] = useState('ALL');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const pendingTransactions = useMemo(
    () => transactions.filter((t) => t.status === 'PENDING' || t.status === 'ACCEPTED'),
    [transactions]
  );

  const runSearch = useCallback(
    async (termVal, statusVal) => {
      setSearching(true);
      try {
        const params = { page: 1, limit: 50 };
        if (termVal.trim()) params.search = termVal.trim();
        if (statusVal && statusVal !== 'ALL') params.status = statusVal;
        const { data } = await client.get('/retailer/reports/recharges', { params });
        setSearchResults(data.transactions || []);
        setHasSearched(true);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Search failed') });
      } finally {
        setSearching(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    if (subTab === 'search' && !hasSearched) {
      runSearch('', 'ALL');
    }
  }, [subTab, hasSearched, runSearch]);

  const pendingComplaintsCount = useMemo(
    () => complaints.filter((c) => c.status === 'PENDING').length,
    [complaints]
  );

  async function handleRecharge(e) {
    e.preventDefault();
    setSubmitting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/recharge', {
        mobile,
        operator,
        circle,
        amount: Number(amount),
      });
      onBanner?.({
        type: 'success',
        text: `Recharge ${data.status}: ${data.txn_id} (${data.operator} ${data.mobile} - ${formatINR(
          data.amount
        )})`,
      });
      setMobile('');
      setAmount('');
      await onRechargeSuccess?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Recharge request failed') });
    } finally {
      setSubmitting(false);
    }
  }

  const renderTransactionAction = (txn) => {
    const activeComp = complaints.find(
      (c) => c.txn_id === txn.txn_id && ['PENDING', 'OPEN', 'IN_PROGRESS'].includes(c.status)
    );
    if (activeComp) {
      return (
        <span
          title={`Complaint already pending (#${activeComp.id} — ${activeComp.status}). Wait until resolved.`}
          className="inline-flex items-center rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 cursor-not-allowed"
        >
          Complaint #{activeComp.id} ({activeComp.status})
        </span>
      );
    }
    if (txn.status !== 'SUCCESS') {
      const msg =
        txn.status === 'FAILED' ? 'No Complaint (Already Refunded)' : 'No Complaint (Pending)';
      return (
        <span
          title={msg}
          className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-400 cursor-not-allowed"
        >
          {msg}
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={() => onRaiseComplaint?.(txn)}
        className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
      >
        Raise Complaint
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900 mb-4">New Mobile Recharge</h2>
        <form onSubmit={handleRecharge} className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Mobile Number
            </label>
            <input
              type="text"
              required
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="9876543210"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
            <select
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              {OPERATORS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Circle</label>
            <select
              value={circle}
              onChange={(e) => setCircle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              {CIRCLES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Amount (₹)</label>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="199"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Recharge'}
            </button>
          </div>
        </form>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl bg-white p-1 border border-slate-200 shadow-sm gap-1">
          <button
            type="button"
            onClick={() => onSubTabChange?.('txn-pending')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
              subTab === 'pending'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Processing / Pending Recharges</span>
            {pendingTransactions.length > 0 && (
              <span className="rounded-full bg-amber-400 px-1.5 py-0.2 text-[10px] font-bold text-slate-950">
                {pendingTransactions.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange?.('txn-search')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
              subTab === 'search'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Search Number
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange?.('report-recharges')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
              subTab === 'report'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Recharge Report
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange?.('complaints')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
              subTab === 'disputes'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Disputes / Complaints</span>
            {pendingComplaintsCount > 0 && (
              <span className="rounded-full bg-amber-400 px-1.5 py-0.2 text-[10px] font-bold text-slate-950">
                {pendingComplaintsCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {subTab === 'pending' && (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Processing / Pending Recharges ({pendingTransactions.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live list of all PENDING / ACCEPTED recharges awaiting operator confirmation.
              </p>
            </div>
            <AutoRefreshControl refreshing={refreshing} />
          </div>
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Loading pending recharges...
            </div>
          ) : pendingTransactions.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              All caught up — no pending or processing recharges right now.
            </div>
          ) : (
            <TransactionsTable
              transactions={pendingTransactions}
              loading={loading}
              renderAction={renderTransactionAction}
            />
          )}
        </div>
      )}

      {subTab === 'search' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSearch(searchTerm, searchStatus);
            }}
            className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Mobile / DTH Number or Txn ID
              </label>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Enter 10-digit mobile, DTH ID, or Txn ID..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
              <select
                value={searchStatus}
                onChange={(e) => setSearchStatus(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="SUCCESS">SUCCESS</option>
                <option value="PENDING">PENDING</option>
                <option value="FAILED">FAILED</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={searching}
                className="flex-1 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {searching ? 'Searching...' : 'Search'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setSearchStatus('ALL');
                  runSearch('', 'ALL');
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Reset
              </button>
            </div>
          </form>

          <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Instant Lookup Results</h3>
              <span className="text-xs text-slate-500">{searchResults.length} match(es)</span>
            </div>
            {searching ? (
              <div className="py-10 text-center text-sm text-slate-500">Searching...</div>
            ) : searchResults.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No matching recharges found.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-3 py-3 text-left font-semibold text-slate-600">Txn ID</th>
                      <th className="px-3 py-3 text-left font-semibold text-slate-600">Number</th>
                      <th className="px-3 py-3 text-left font-semibold text-slate-600">Operator</th>
                      <th className="px-3 py-3 text-right font-semibold text-slate-600">Amount</th>
                      <th className="px-3 py-3 text-left font-semibold text-slate-600">Status</th>
                      <th className="px-3 py-3 text-left font-semibold text-slate-600">Op Ref ID</th>
                      <th className="px-3 py-3 text-left font-semibold text-slate-600">Date</th>
                      <th className="px-3 py-3 text-right font-semibold text-slate-600">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {searchResults.map((t) => (
                      <tr key={t.txn_id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                          {t.our_txn_id || t.txn_id}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                          {t.mobile}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                          {t.operator}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                          {formatINR(t.amount)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <StatusBadge status={t.status} />
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {t.op_ref_id || '-'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                          {formatDateTime(t.req_time || t.created_at)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {renderTransactionAction(t)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'report' && <RetailerRechargeReportSection onBanner={onBanner} />}

      {subTab === 'disputes' && (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Disputes / My Complaints</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Track complaint status and raise new complaints from Search Number or Recent
                Transactions.
              </p>
            </div>
            <AutoRefreshControl refreshing={refreshing} />
          </div>
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading complaints...</div>
          ) : complaints.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No complaints raised yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">ID</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">RecId</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">CustomerNo</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Reason</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">
                      Admin Remark
                    </th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {complaints.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-600">#{c.id}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{c.txn_id}</td>
                      <td className="px-4 py-3 font-medium text-slate-800">{c.customer_no}</td>
                      <td className="px-4 py-3 text-slate-600">{c.reason || '-'}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {c.admin_remark || '-'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {formatDateTime(c.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
