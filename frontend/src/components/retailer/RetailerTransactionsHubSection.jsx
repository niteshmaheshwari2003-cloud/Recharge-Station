import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../../socket';
import AutoRefreshControl from '../AutoRefreshControl';
import StatusBadge from '../StatusBadge';
import TransactionsTable from '../TransactionsTable';
import RetailerRechargeReportSection from './RetailerRechargeReportSection';
import PlanSelectorModal from './PlanSelectorModal';
import { CIRCLES, OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function RetailerTransactionsHubSection({
  subTab = 'pending',
  hideHubTabs = false,
  hideRechargeForm = false,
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
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [matchedStock, setMatchedStock] = useState(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [planModalState, setPlanModalState] = useState({ open: false, mode: 'browse' });

  const [searchTerm, setSearchTerm] = useState('');
  const [searchStatus, setSearchStatus] = useState('ALL');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const pendingTransactions = useMemo(
    () => transactions.filter((t) => t.status === 'PENDING' || t.status === 'ACCEPTED'),
    [transactions]
  );

  const loadMatchedStock = useCallback(async (op, circ) => {
    setStockLoading(true);
    try {
      const { data } = await client.get('/retailer/stocks/match', {
        params: { operator: op, circle: circ },
      });
      setMatchedStock(data.match || null);
    } catch {
      setMatchedStock(null);
    } finally {
      setStockLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMatchedStock(operator, circle);
  }, [operator, circle, loadMatchedStock]);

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

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleRechargeUpdated = (payload) => {
      if (!payload?.txn_id) return;
      setSearchResults((prev) => mergeTransactionSocketUpdate(prev, payload));
    };

    sock.on('recharge:updated', handleRechargeUpdated);
    return () => {
      sock.off('recharge:updated', handleRechargeUpdated);
    };
  }, []);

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
      const displayStatus =
        !data.status || String(data.status).toUpperCase() === 'ACCEPTED' ? 'PENDING' : data.status;
      onBanner?.({
        type: 'success',
        text: `Recharge ${displayStatus}: ${data.txn_id} (${data.operator} ${data.mobile} - ${formatINR(
          data.amount
        )})`,
      });
      setMobile('');
      setAmount('');
      setSelectedPlan(null);
      await Promise.all([onRechargeSuccess?.(), loadMatchedStock(operator, circle)]);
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
      {!hideRechargeForm && (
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
              onChange={(e) => {
                setOperator(e.target.value);
                setSelectedPlan(null);
              }}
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
            <div className="flex items-center justify-between gap-1 mb-1">
              <label className="block text-xs font-semibold text-slate-600">Amount (₹)</label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPlanModalState({ open: true, mode: 'browse' })}
                  className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-100"
                >
                  Browse Plans
                </button>
                <button
                  type="button"
                  onClick={() => setPlanModalState({ open: true, mode: 'roffer' })}
                  className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100"
                >
                  R-Offer
                </button>
              </div>
            </div>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setSelectedPlan(null);
              }}
              placeholder="199"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            {selectedPlan && (
              <p className="mt-1 text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-2 py-1">
                <strong>₹{selectedPlan.price ?? selectedPlan.amount ?? selectedPlan.rs}</strong>
                {selectedPlan.validity ? ` · ${selectedPlan.validity}` : ''}
                {selectedPlan.description ? ` — ${selectedPlan.description}` : ''}
              </p>
            )}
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

        {/* Live Available Stock & Allowed Amount Range Indicator */}
        <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          {stockLoading ? (
            <span className="text-slate-400">Checking live operator/circle stock...</span>
          ) : matchedStock ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                Available Stock ({matchedStock.operator} · {matchedStock.circle}):
                <strong
                  className={
                    Number(matchedStock.highest_slot_stock ?? matchedStock.available_stock) < 5000
                      ? 'text-rose-600'
                      : 'text-emerald-700'
                  }
                >
                  {formatINR(matchedStock.highest_slot_stock ?? matchedStock.available_stock)}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                Allowed Amount Range:
                <strong className="font-mono text-slate-900">
                  ₹{matchedStock.combined_min_amount ?? matchedStock.min_amount} – ₹
                  {matchedStock.combined_max_amount ?? matchedStock.max_amount}
                </strong>
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                  matchedStock.gst_mode === 'P2P'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-blue-50 text-blue-700 border-blue-200'
                }`}
              >
                {matchedStock.gst_mode} · {matchedStock.type} ({matchedStock.margin_percent}%)
              </span>
            </div>
          ) : (
            <span className="font-semibold text-rose-600">
              No active stock slot configured for {operator} ({circle}). Recharge may be rejected.
            </span>
          )}

          {matchedStock &&
            amount !== '' &&
            Number.isFinite(Number(amount)) &&
            Number(amount) > 0 &&
            (Number(amount) < Number(matchedStock.combined_min_amount ?? matchedStock.min_amount) ||
              Number(amount) > Number(matchedStock.combined_max_amount ?? matchedStock.max_amount) ? (
              <span className="font-semibold text-rose-600">
                Amount must be between ₹{matchedStock.combined_min_amount ?? matchedStock.min_amount} and ₹
                {matchedStock.combined_max_amount ?? matchedStock.max_amount}
              </span>
            ) : Number(amount) >
              Number(matchedStock.highest_slot_stock ?? matchedStock.available_stock) ? (
              <span className="font-semibold text-rose-600">
                Insufficient stock available
              </span>
            ) : null)}
        </div>
      </div>
      )}

      {!hideHubTabs && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap rounded-xl bg-white p-1 border border-slate-200 shadow-sm gap-1">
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
      )}

      {subTab === 'pending' && (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Processing / Pending Recharges ({pendingTransactions.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live list of all PENDING recharges awaiting operator confirmation.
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

      <PlanSelectorModal
        open={planModalState.open}
        initialMode={planModalState.mode}
        operator={operator}
        circle={circle}
        mobile={mobile}
        onSelectPlan={(plan) => {
          const resolved =
            plan && typeof plan === 'object'
              ? plan.price ?? plan.amount ?? plan.rs ?? ''
              : plan;
          if (resolved !== '' && resolved !== null && resolved !== undefined) {
            setAmount(String(resolved));
          }
          setSelectedPlan(plan && typeof plan === 'object' ? plan : null);
          setPlanModalState({ open: false, mode: 'browse' });
        }}
        onClose={() => setPlanModalState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
