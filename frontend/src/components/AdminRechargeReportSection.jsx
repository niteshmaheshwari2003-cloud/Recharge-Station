import { useCallback, useEffect, useMemo, useState } from 'react';
import client, { downloadTransactionsCsv } from '../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../socket';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import AutoRefreshControl from './AutoRefreshControl';
import LivePollToggle from './LivePollToggle';
import StatusBadge from './StatusBadge';
import ManualActionModal from './ManualActionModal';
import TransactionTraceModal from './TransactionTraceModal';
import AdminBulkActionBar from './AdminBulkActionBar';
import { useSilentTransactionPolling } from '../hooks/useSilentTransactionPolling';
import { CIRCLES, OPERATORS } from '../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const INITIAL_FILTERS = {
  mobile: '',
  date_from: '',
  date_to: '',
  operator: 'ALL',
  circle: 'ALL',
  txn_id: '',
  client_txn_id: '',
  op_ref_id: '',
  status: 'ALL',
  user_id: '',
  vendor_id: '',
  unhit_only: false,
};

export default function AdminRechargeReportSection({
  users = [],
  vendors = [],
  presetStatus = null,
  presetToday = false,
  title = null,
  onDataUpdated,
  onBanner,
}) {
  const { refreshEvent } = useAutoRefresh();

  // 1. All useState declarations at top
  const [showFilters, setShowFilters] = useState(true);
  const [draftFilters, setDraftFilters] = useState(() => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      ...INITIAL_FILTERS,
      status: presetStatus || 'ALL',
      date_from: presetToday ? today : '',
      date_to: presetToday ? today : '',
    };
  });
  const [appliedFilters, setAppliedFilters] = useState(() => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      ...INITIAL_FILTERS,
      status: presetStatus || 'ALL',
      date_from: presetToday ? today : '',
      date_to: presetToday ? today : '',
    };
  });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [transactions, setTransactions] = useState([]);
  const [total, setTotal] = useState(0);
  const [unhitPendingCount, setUnhitPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [resendingTxnId, setResendingTxnId] = useState('');
  const [simulatingKey, setSimulatingKey] = useState('');
  const [testCallbacksEnabled, setTestCallbacksEnabled] = useState(false);
  const [selectedIds, setSelectedIds] = useState({});
  const [expandedMsgIds, setExpandedMsgIds] = useState({});
  const [manualTarget, setManualTarget] = useState(null);
  const [traceTarget, setTraceTarget] = useState(null);
  const [quickResolveTarget, setQuickResolveTarget] = useState(null);
  const [quickOpRef, setQuickOpRef] = useState('');
  const [quickRemark, setQuickRemark] = useState('');
  const [quickSubmitting, setQuickSubmitting] = useState(false);

  // 2. Helper constants and derived variables
  const todayStr = new Date().toISOString().slice(0, 10);
  const isLiveReportTab =
    title === 'Live RechargeReport' ||
    presetStatus === 'PROCESSING' ||
    presetStatus === 'PENDING' ||
    presetStatus === 'ACCEPTED';
  const allSelected =
    transactions.length > 0 && transactions.every((txn) => Boolean(selectedIds[txn.txn_id]));
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const startEntry = total === 0 ? 0 : (page - 1) * limit + 1;
  const endEntry = Math.min(total, page * limit);

  function buildQueryParams(filters, currentPage, currentLimit) {
    const params = { page: currentPage, limit: currentLimit };
    if (filters.mobile.trim()) params.mobile = filters.mobile.trim();
    if (filters.date_from) params.date_from = filters.date_from;
    if (filters.date_to) params.date_to = filters.date_to;
    if (filters.operator && filters.operator !== 'ALL') params.operator = filters.operator;
    if (filters.circle && filters.circle !== 'ALL') params.circle = filters.circle;
    if (filters.txn_id.trim()) params.txn_id = filters.txn_id.trim();
    if (filters.client_txn_id.trim()) params.client_txn_id = filters.client_txn_id.trim();
    if (filters.op_ref_id.trim()) params.op_ref_id = filters.op_ref_id.trim();
    if (filters.status && filters.status !== 'ALL') params.status = filters.status;
    if (filters.user_id) params.user_id = filters.user_id;
    if (filters.vendor_id) params.vendor_id = filters.vendor_id;
    if (filters.unhit_only) params.unhit_only = '1';
    return params;
  }

  // 3. useMemo & useCallback hooks below the declarations they reference
  const resolvedInitial = useMemo(
    () => ({
      ...INITIAL_FILTERS,
      status: presetStatus || 'ALL',
      date_from: presetToday ? todayStr : '',
      date_to: presetToday ? todayStr : '',
    }),
    [presetStatus, presetToday, todayStr]
  );

  const selectedTxns = useMemo(
    () => transactions.filter((txn) => Boolean(selectedIds[txn.txn_id])),
    [transactions, selectedIds]
  );

  const isBulkActionView =
    presetStatus === 'PROCESSING' ||
    presetStatus === 'PENDING' ||
    presetStatus === 'ACCEPTED' ||
    selectedTxns.length > 0;

  const visibleUnhitTxns = useMemo(
    () =>
      transactions.filter(
        (t) =>
          (t.status === 'PROCESSING' || t.status === 'PENDING' || t.status === 'ACCEPTED') &&
          !t.api_sent_at
      ),
    [transactions]
  );

  const hasPendingRows = useMemo(
    () =>
      transactions.some(
        (t) => t.status === 'PROCESSING' || t.status === 'PENDING' || t.status === 'ACCEPTED'
      ),
    [transactions]
  );

  const pageNumbers = useMemo(() => {
    const pages = [];
    for (let i = 1; i <= totalPages; i += 1) {
      pages.push(i);
    }
    return pages;
  }, [totalPages]);

  const fetchReport = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = buildQueryParams(appliedFilters, page, limit);
        const { data } = await client.get('/admin/transactions', { params });
        setTransactions(data.transactions || []);
        setTotal(Number(data.total || 0));
        if (data.unhit_pending_count !== undefined) {
          setUnhitPendingCount(Number(data.unhit_pending_count || 0));
        }
      } catch (err) {
        if (!silent) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load recharge report') });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [appliedFilters, page, limit, onBanner]
  );

  const fetchSilent = useCallback(() => fetchReport(true), [fetchReport]);

  const {
    livePollingEnabled,
    setLivePollingEnabled,
    isActivelyPolling,
  } = useSilentTransactionPolling({
    fetchSilent,
    hasPendingRows,
    alwaysPoll: isLiveReportTab,
    intervalMs: 10000,
  });

  // 4. All useEffect hooks below declarations & callbacks
  useEffect(() => {
    setDraftFilters(resolvedInitial);
    setAppliedFilters(resolvedInitial);
    setPage(1);
  }, [resolvedInitial]);

  useEffect(() => {
    let active = true;
    client
      .get('/admin/sandbox-config')
      .then(({ data }) => {
        if (active) setTestCallbacksEnabled(Boolean(data?.enableTestCallbacks));
      })
      .catch(() => {
        if (active) setTestCallbacksEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      fetchReport(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchReport]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleRechargeUpdated = (payload) => {
      if (!payload?.txn_id) return;
      setTransactions((prev) => mergeTransactionSocketUpdate(prev, payload));
    };

    sock.on('recharge:updated', handleRechargeUpdated);
    return () => {
      sock.off('recharge:updated', handleRechargeUpdated);
    };
  }, []);

  function handleSearch(e) {
    e.preventDefault();
    setPage(1);
    setAppliedFilters({ ...draftFilters });
  }

  function handleReset() {
    setDraftFilters(resolvedInitial);
    setAppliedFilters(resolvedInitial);
    setPage(1);
  }

  async function handleExportCsv() {
    setExporting(true);
    try {
      const params = buildQueryParams(appliedFilters, 1, limit);
      delete params.page;
      delete params.limit;
      await downloadTransactionsCsv(params);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to export CSV') });
    } finally {
      setExporting(false);
    }
  }

  async function handleResend(txn) {
    const identifier = txn.id || txn.txn_id;
    setResendingTxnId(txn.txn_id);
    onBanner?.({ type: '', text: '' });
    try {
      await client.post(`/admin/transactions/${identifier}/resend`);
      onBanner?.({
        type: 'success',
        text: `Re-queued transaction ${txn.txn_id} (RecId #${txn.id}).`,
      });
      await fetchReport();
      setTimeout(() => {
        fetchReport();
      }, 2000);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to resend transaction') });
    } finally {
      setResendingTxnId('');
    }
  }

  async function handleSimulateCallback(txn, targetStatus) {
    const identifier = txn.txn_id || txn.id;
    const opKey = `${txn.txn_id}:${targetStatus}`;
    setSimulatingKey(opKey);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post(
        `/admin/transactions/${encodeURIComponent(identifier)}/simulate-callback`,
        { status: targetStatus }
      );
      onBanner?.({
        type: 'success',
        text:
          targetStatus === 'FAILED'
            ? `Simulated FAILED callback for ${txn.txn_id} and refunded ${formatINR(txn.amount)} to ${txn.user_name || 'partner'}.`
            : `Simulated SUCCESS callback for ${txn.txn_id} (OP Ref: ${data.op_ref_id || '-'}).`,
      });
      await fetchReport();
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, `Failed to simulate ${targetStatus} callback`),
      });
      await fetchReport();
    } finally {
      setSimulatingKey('');
    }
  }

  function openQuickResolve(txn, mode) {
    setQuickResolveTarget({ txn, mode });
    setQuickOpRef(txn.op_txn_id || txn.op_ref_id || '');
    setQuickRemark('');
  }

  async function handleQuickResolveSubmit(e) {
    e.preventDefault();
    if (!quickResolveTarget) return;
    const { txn, mode } = quickResolveTarget;
    const identifier = txn.id || txn.txn_id;
    setQuickSubmitting(true);
    onBanner?.({ type: '', text: '' });
    try {
      if (mode === 'SUCCESS') {
        const { data } = await client.post(`/admin/transactions/${identifier}/mark-success`, {
          op_ref_id: quickOpRef.trim() || undefined,
          remark: quickRemark.trim() || undefined,
        });
        onBanner?.({
          type: 'success',
          text: `Marked ${txn.txn_id} as SUCCESS${
            quickOpRef.trim() ? ` (OP Ref: ${quickOpRef.trim()})` : ''
          }.${data.commission_credited ? ` Commission locked.` : ''}`,
        });
      } else {
        await client.post(`/admin/transactions/${identifier}/refund`, {
          remark: quickRemark.trim() || undefined,
        });
        onBanner?.({
          type: 'success',
          text: `Refunded ${formatINR(txn.amount)} to ${txn.user_name || 'partner'} and marked ${
            txn.txn_id
          } as FAILED.`,
        });
      }
      setQuickResolveTarget(null);
      await fetchReport();
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, `Failed to ${mode === 'SUCCESS' ? 'mark SUCCESS' : 'refund'} transaction`),
      });
      await fetchReport();
    } finally {
      setQuickSubmitting(false);
    }
  }

  function handleSelectAllUnhit() {
    if (visibleUnhitTxns.length === 0) return;
    const next = { ...selectedIds };
    for (const txn of visibleUnhitTxns) {
      next[txn.txn_id] = true;
    }
    setSelectedIds(next);
  }

  function handleToggleUnhitOnly() {
    const nextVal = !appliedFilters.unhit_only;
    setDraftFilters((prev) => ({ ...prev, unhit_only: nextVal }));
    setAppliedFilters((prev) => ({ ...prev, unhit_only: nextVal }));
    setPage(1);
  }

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds({});
      return;
    }
    const next = {};
    for (const txn of transactions) {
      next[txn.txn_id] = true;
    }
    setSelectedIds(next);
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white px-5 py-3.5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="text-sm font-bold text-slate-900">{title || 'Recharge Report'}</div>
          {(presetStatus === 'PROCESSING' || presetStatus === 'PENDING' || unhitPendingCount > 0) && (
            <button
              type="button"
              onClick={handleToggleUnhitOnly}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold transition-colors ${
                appliedFilters.unhit_only
                  ? 'bg-rose-600 text-white border-rose-700'
                  : unhitPendingCount > 0
                  ? 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
                  : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
              }`}
            >
              <span>NOT SENT TO VENDOR: {unhitPendingCount}</span>
            </button>
          )}
          {visibleUnhitTxns.length > 0 && (
            <button
              type="button"
              onClick={handleSelectAllUnhit}
              className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
            >
              Select All Unhit ({visibleUnhitTxns.length})
            </button>
          )}
          {isBulkActionView && selectedTxns.length > 0 && (
            <span className="inline-flex items-center rounded-full bg-indigo-100 border border-indigo-200 px-2.5 py-0.5 text-xs font-bold text-indigo-800">
              {selectedTxns.length} selected
            </span>
          )}
        </div>
        <AutoRefreshControl refreshing={loading} />
      </div>
      {isBulkActionView && (
        <AdminBulkActionBar
          selectedTxns={selectedTxns}
          vendors={vendors}
          onClearSelection={() => setSelectedIds({})}
          onCompleted={async () => {
            await fetchReport();
            onDataUpdated?.();
          }}
          onBanner={onBanner}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-500">
          Full B2B Recharge Processing & Report with Circle tracking, vendor traces, and resend controls.
        </div>
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          {showFilters ? 'Hide Search Panel' : 'Show Search Panel'}
        </button>
      </div>

      {showFilters && (
        <form
          onSubmit={handleSearch}
          className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Customer No
              </label>
              <input
                type="text"
                value={draftFilters.mobile}
                onChange={(e) => setDraftFilters((f) => ({ ...f, mobile: e.target.value }))}
                placeholder="9876543210"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">From-Date</label>
              <input
                type="date"
                value={draftFilters.date_from}
                onChange={(e) => setDraftFilters((f) => ({ ...f, date_from: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">To-Date</label>
              <input
                type="date"
                value={draftFilters.date_to}
                onChange={(e) => setDraftFilters((f) => ({ ...f, date_to: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
              <select
                value={draftFilters.operator}
                onChange={(e) => setDraftFilters((f) => ({ ...f, operator: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="ALL">All</option>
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
                value={draftFilters.circle}
                onChange={(e) => setDraftFilters((f) => ({ ...f, circle: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="ALL">All Circles</option>
                {CIRCLES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
              <select
                value={draftFilters.status}
                onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="ALL">All</option>
                <option value="PROCESSING">PROCESSING</option>
                <option value="SUCCESS">SUCCESS</option>
                <option value="PENDING">PENDING</option>
                <option value="FAILED">FAILED</option>
                <option value="ACCEPTED">ACCEPTED</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                RecId / TxnId
              </label>
              <input
                type="text"
                value={draftFilters.txn_id}
                onChange={(e) => setDraftFilters((f) => ({ ...f, txn_id: e.target.value }))}
                placeholder="TXN / OurTxnId / Client ID..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Client ID</label>
              <input
                type="text"
                value={draftFilters.client_txn_id}
                onChange={(e) => setDraftFilters((f) => ({ ...f, client_txn_id: e.target.value }))}
                placeholder="Partner Client / Req ID..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Op-TxnId</label>
              <input
                type="text"
                value={draftFilters.op_ref_id}
                onChange={(e) => setDraftFilters((f) => ({ ...f, op_ref_id: e.target.value }))}
                placeholder="OP..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">User</label>
              <select
                value={draftFilters.user_id}
                onChange={(e) => setDraftFilters((f) => ({ ...f, user_id: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="">All Users</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    #{u.id} - {u.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor</label>
              <select
                value={draftFilters.vendor_id}
                onChange={(e) => setDraftFilters((f) => ({ ...f, vendor_id: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="">All Vendors</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    #{v.id} - {v.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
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
              onClick={handleExportCsv}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {exporting ? 'Exporting...' : 'Export CSV'}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Show</span>
            <select
              aria-label="Show entries"
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-800"
            >
              {[10, 25, 50, 100].map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <span>entries</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <LivePollToggle
              enabled={livePollingEnabled}
              activelyPolling={isActivelyPolling}
              intervalSeconds={10}
              onToggle={() => setLivePollingEnabled((prev) => !prev)}
            />
            <div className="text-xs text-slate-500">
              Showing {startEntry} to {endEntry} of {total} entries
            </div>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Loading recharge report...
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No transactions matching your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-max w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  <th className="px-3 py-3 text-left">
                    <input
                      type="checkbox"
                      aria-label="Select all transactions"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                  </th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">RecId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">UserId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Number</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Routing / Margin</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Amt</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">User Comm</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Vendor Comm</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Profit</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">
                    Quick Actions
                  </th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">ReqTime</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">ApiSentAt</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">ResTime</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">LastError</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">StatusMsg</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Circle</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">OurTxnId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Client ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">
                    Vendor Txn ID
                  </th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">OP Txn ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">UserReqId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">TxnId</th>
                  <th className="px-3 py-3 text-center font-semibold text-slate-600">R-CNT</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">RSND-Time</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">RSND-By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {transactions.map((txn) => {
                  const canResolve =
                    txn.status === 'PROCESSING' ||
                    txn.status === 'PENDING' ||
                    txn.status === 'ACCEPTED';
                  const canResend = canResolve;
                  const isUnhitPending = canResolve && !txn.api_sent_at;
                  const msgExpanded = Boolean(expandedMsgIds[txn.txn_id]);
                  return (
                    <tr
                      key={txn.txn_id}
                      className={
                        isUnhitPending
                          ? 'bg-rose-50/75 hover:bg-rose-100/70'
                          : 'hover:bg-slate-50'
                      }
                    >
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedIds[txn.txn_id])}
                          onChange={() =>
                            setSelectedIds((prev) => ({
                              ...prev,
                              [txn.txn_id]: !prev[txn.txn_id],
                            }))
                          }
                          className="rounded border-slate-300 text-indigo-600"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-700">
                        {txn.id ?? '-'}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                        {txn.user_name || `User #${txn.user_id}`}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                        {txn.mobile}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {txn.operator}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setTraceTarget(txn)}
                          title="Click to inspect vendor failover trace"
                          className="inline-flex items-center gap-1.5 text-left font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                        >
                          <span>
                            {txn.vendor_name || (txn.vendor_id ? `Vendor #${txn.vendor_id}` : 'Trace')}
                          </span>
                          {Number(txn.attempts_count || 0) > 1 && (
                            <span className="rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              {txn.attempts_count} Tries
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div
                          title={txn.routing_decision || ''}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-700"
                        >
                          <span>
                            V:{Number.parseFloat(txn.vendor_margin ?? txn.vendor_margin_percent ?? 0).toFixed(2)}%
                          </span>
                          <span className="text-slate-400">|</span>
                          <span className="text-amber-700">Sp:1%</span>
                          <span className="text-slate-400">|</span>
                          <span className="font-bold text-emerald-700">
                            U:{Number.parseFloat(txn.user_margin ?? txn.retailer_comm_percent ?? 0).toFixed(2)}%
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(txn.amount)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-indigo-700 whitespace-nowrap">
                        {formatINR(txn.user_comm ?? txn.retailer_comm_amount ?? 0)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                        {formatINR(txn.vendor_comm ?? txn.vendor_margin_amount ?? 0)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap ${
                          Number(txn.admin_profit ?? txn.net_profit_amount ?? 0) > 0
                            ? 'text-emerald-700'
                            : Number(txn.admin_profit ?? txn.net_profit_amount ?? 0) < 0
                            ? 'text-rose-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {formatINR(txn.admin_profit ?? txn.net_profit_amount ?? 0)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {txn.status === 'SUCCESS' ? (
                          <StatusBadge
                            status={txn.status}
                            title="Click to open Complaint & Action modal"
                            onClick={() =>
                              setManualTarget({
                                rec_id: txn.id,
                                txn_id: txn.txn_id,
                                mobile: txn.mobile,
                                operator: txn.operator,
                                amount: txn.amount,
                                status: txn.status,
                                op_txn_id: txn.op_txn_id || txn.op_ref_id || '',
                                initialAction: 'RAISE_COMPLAINT',
                              })
                            }
                          />
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <StatusBadge status={txn.status} />
                            {isUnhitPending && (
                              <span
                                title={txn.last_error || 'Vendor HTTP request has not been sent yet'}
                                className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-sm"
                              >
                                NOT SENT TO VENDOR
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {canResolve && (
                            <>
                              <button
                                type="button"
                                disabled={quickSubmitting}
                                onClick={() => openQuickResolve(txn, 'SUCCESS')}
                                title="Mark SUCCESS (optional OP Ref ID) and lock commission/profit"
                                className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                              >
                                Success
                              </button>
                              <button
                                type="button"
                                disabled={quickSubmitting}
                                onClick={() => openQuickResolve(txn, 'REFUND')}
                                title="Mark FAILED and atomically refund exact amount to user wallet"
                                className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
                              >
                                Refund
                              </button>
                            </>
                          )}
                          {testCallbacksEnabled && txn.status === 'PENDING' && (
                            <>
                              <button
                                type="button"
                                disabled={Boolean(simulatingKey)}
                                onClick={() => handleSimulateCallback(txn, 'SUCCESS')}
                                title="Sandbox: Simulate SUCCESS callback"
                                className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
                              >
                                {simulatingKey === `${txn.txn_id}:SUCCESS`
                                  ? '...'
                                  : 'Sim OK'}
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(simulatingKey)}
                                onClick={() => handleSimulateCallback(txn, 'FAILED')}
                                title="Sandbox: Simulate FAILED callback & refund wallet"
                                className="rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                              >
                                {simulatingKey === `${txn.txn_id}:FAILED`
                                  ? '...'
                                  : 'Sim Fail'}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={!canResend || resendingTxnId === txn.txn_id}
                            onClick={() => handleResend(txn)}
                            title={
                              canResend
                                ? 'Resend to vendor queue'
                                : 'Only PROCESSING, PENDING, or ACCEPTED transactions can be resent'
                            }
                            className="rounded border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          >
                            {resendingTxnId === txn.txn_id ? '...' : 'Resend'}
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatDateTime(txn.req_time || txn.created_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {txn.api_sent_at ? (
                          <span className="text-slate-600">{formatDateTime(txn.api_sent_at)}</span>
                        ) : (
                          <span className="font-bold text-rose-600">NOT SENT</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatDateTime(txn.res_time)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-rose-700">
                        {txn.last_error ? (
                          <span title={txn.last_error} className="block max-w-[180px] truncate">
                            {txn.last_error}
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                        {txn.status_msg ? (
                          <button
                            type="button"
                            title={txn.status_msg}
                            onClick={() =>
                              setExpandedMsgIds((prev) => ({
                                ...prev,
                                [txn.txn_id]: !prev[txn.txn_id],
                              }))
                            }
                            className={`text-left hover:text-indigo-700 ${
                              msgExpanded
                                ? 'whitespace-normal max-w-xs break-all'
                                : 'block max-w-[200px] truncate'
                            }`}
                          >
                            {txn.status_msg}
                          </button>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {txn.circle || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {txn.our_txn_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {txn.client_txn_id || txn.user_req_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {txn.vendor_txn_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {txn.op_txn_id || txn.op_ref_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {txn.user_req_id || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                        {txn.txn_id}
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-700">
                        {txn.resend_count ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatDateTime(txn.resend_time)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {txn.resend_by || '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs">
          <div className="text-slate-500">
            Page {page} of {totalPages}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-slate-300 px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Previous
            </button>
            {pageNumbers.map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => setPage(num)}
                className={`rounded-lg px-2.5 py-1 font-semibold ${
                  num === page
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {num}
              </button>
            ))}
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-slate-300 px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      <ManualActionModal
        target={manualTarget}
        onClose={() => setManualTarget(null)}
        onSuccess={async (msg) => {
          onBanner?.({ type: 'success', text: msg });
          await fetchReport();
          onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />

      <TransactionTraceModal target={traceTarget} onClose={() => setTraceTarget(null)} />

      {quickResolveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {quickResolveTarget.mode === 'SUCCESS'
                    ? 'Mark Transaction SUCCESS'
                    : 'Refund & Mark FAILED'}
                </h3>
                <p className="mt-0.5 text-xs font-mono text-slate-500">
                  {quickResolveTarget.txn.txn_id} · {quickResolveTarget.txn.mobile} ·{' '}
                  {quickResolveTarget.txn.operator} · {formatINR(quickResolveTarget.txn.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickResolveTarget(null)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleQuickResolveSubmit} className="mt-4 space-y-3">
              {quickResolveTarget.mode === 'SUCCESS' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    OP Ref ID (Optional)
                  </label>
                  <input
                    type="text"
                    value={quickOpRef}
                    onChange={(e) => setQuickOpRef(e.target.value)}
                    placeholder="e.g., OP123456789 (optional)"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              ) : (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  This will mark the transaction <strong>FAILED</strong> and atomically refund{' '}
                  <strong>{formatINR(quickResolveTarget.txn.amount)}</strong> back to{' '}
                  <strong>{quickResolveTarget.txn.user_name || 'the user'}</strong>&apos;s wallet
                  with a ledger entry.
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Remark (Optional)
                </label>
                <input
                  type="text"
                  value={quickRemark}
                  onChange={(e) => setQuickRemark(e.target.value)}
                  placeholder={
                    quickResolveTarget.mode === 'SUCCESS'
                      ? 'Optional confirmation note'
                      : 'Optional refund reason'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickResolveTarget(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={quickSubmitting}
                  className={`rounded-lg px-4 py-2 text-xs font-bold text-white disabled:opacity-50 ${
                    quickResolveTarget.mode === 'SUCCESS'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {quickSubmitting
                    ? 'Processing...'
                    : quickResolveTarget.mode === 'SUCCESS'
                    ? 'Confirm Success'
                    : 'Confirm Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
