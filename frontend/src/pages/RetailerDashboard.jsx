import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import AutoRefreshControl from '../components/AutoRefreshControl';
import DashboardLayout from '../components/DashboardLayout';
import TransactionsTable from '../components/TransactionsTable';
import StatusBadge from '../components/StatusBadge';
import RetailerFundsSection from '../components/RetailerFundsSection';
import RetailerApiDocsSection from '../components/RetailerApiDocsSection';
import RetailerWhatsAppSection from '../components/RetailerWhatsAppSection';
import TwoFactorSettingsSection from '../components/TwoFactorSettingsSection';
import RetailerRechargeReportSection from '../components/retailer/RetailerRechargeReportSection';
import RetailerCommissionReportSection from '../components/retailer/RetailerCommissionReportSection';
import RetailerWalletLedgerSection from '../components/retailer/RetailerWalletLedgerSection';
import RetailerDayBookSection from '../components/retailer/RetailerDayBookSection';
import RetailerInvoicesReceiptsSection from '../components/retailer/RetailerInvoicesReceiptsSection';
import {
  RetailerQuickPanels,
  RetailerSummaryCards,
} from '../components/retailer/RetailerDashboardSummary';
import { CIRCLES, OPERATORS } from '../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const RETAILER_PATH_BY_TAB = {
  recharge: '/retailer',
  'report-recharges': '/retailer/reports/recharges',
  'report-commission': '/retailer/reports/commission',
  'report-ledger': '/retailer/reports/ledger',
  'report-daybook': '/retailer/reports/daybook',
  invoices: '/retailer/reports/invoices',
  'api-settings': '/retailer/api-settings',
};

const RETAILER_TAB_BY_PATH = Object.fromEntries(
  Object.entries(RETAILER_PATH_BY_TAB).map(([tab, route]) => [route, tab])
);

export default function RetailerDashboard() {
  const { user, refreshUser, logout } = useAuth();
  const { refreshEvent } = useAutoRefresh();
  const location = useLocation();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState(
    () => RETAILER_TAB_BY_PATH[location.pathname] || 'recharge'
  );
  const [transactions, setTransactions] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [walletRefreshKey, setWalletRefreshKey] = useState(0);

  useEffect(() => {
    const matchedTab = RETAILER_TAB_BY_PATH[location.pathname];
    if (matchedTab) {
      setActiveTab(matchedTab);
    }
  }, [location.pathname]);

  function handleTabChange(nextTab) {
    setActiveTab(nextTab);
    const targetPath = RETAILER_PATH_BY_TAB[nextTab];
    if (targetPath && location.pathname !== targetPath) {
      navigate(targetPath);
    } else if (!targetPath && location.pathname !== '/retailer') {
      navigate('/retailer');
    }
  }

  // Recharge form state
  const [mobile, setMobile] = useState('');
  const [operator, setOperator] = useState('JIO');
  const [circle, setCircle] = useState('MP & CG');
  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState({ type: '', text: '' });

  // Raise complaint modal state
  const [complaintTxn, setComplaintTxn] = useState(null);
  const [complaintReason, setComplaintReason] = useState('');
  const [raisingComplaint, setRaisingComplaint] = useState(false);

  // Dashboard summary state
  const [summaryRange, setSummaryRange] = useState('today');
  const [summaryData, setSummaryData] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);

  const loadSummary = useCallback(
    async (targetRange = summaryRange, silent = false) => {
      if (!silent) setSummaryLoading(true);
      try {
        const { data } = await client.get('/retailer/dashboard-summary', {
          params: { range: targetRange },
        });
        setSummaryData(data);
      } catch {
        // Keep existing summary if silent poll fails
      } finally {
        if (!silent) setSummaryLoading(false);
      }
    },
    [summaryRange]
  );

  const loadData = useCallback(
    async (isRefresh = false, bumpWallet = true) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const [, txnsRes, complaintsRes] = await Promise.all([
          refreshUser(),
          client.get('/transactions', { params: { limit: 100 } }),
          client.get('/complaints'),
          loadSummary(summaryRange, isRefresh),
        ]);
        setTransactions(txnsRes.data.transactions || []);
        setComplaints(complaintsRes.data.complaints || []);
        if (bumpWallet) {
          setWalletRefreshKey((k) => k + 1);
        }
      } catch (err) {
        setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to load dashboard data') });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [refreshUser, loadSummary, summaryRange]
  );

  useEffect(() => {
    loadSummary(summaryRange, false);
  }, [summaryRange, loadSummary]);

  useEffect(() => {
    loadData(false, false);
  }, [loadData]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (
        !refreshEvent.manual &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      loadData(true, refreshEvent.manual);
    }
  }, [refreshEvent, loadData]);

  useEffect(() => {
    if (activeTab === 'complaints') {
      loadData(true, false);
    }
  }, [activeTab, loadData]);

  const pendingComplaintsCount = useMemo(
    () => complaints.filter((c) => c.status === 'PENDING').length,
    [complaints]
  );

  const retailerNavGroups = useMemo(
    () => [
      { id: 'recharge', label: 'Recharge & Transactions' },
      { id: 'funds', label: 'Add Money / Auto Load' },
      { id: 'complaints', label: 'Disputes', badge: pendingComplaintsCount },
      {
        id: 'account',
        label: 'Account',
        items: [
          { id: 'report-recharges', label: 'Recharge Report' },
          { id: 'report-commission', label: 'Commission Report' },
          { id: 'report-ledger', label: 'Wallet Ledger' },
          { id: 'report-daybook', label: 'DayBook / Daily Summary' },
          { id: 'invoices', label: 'GST Invoices & Receipts' },
          { id: 'acc-div', divider: true },
          { id: 'api-settings', label: 'API & Webhook Settings' },
        ],
      },
      {
        id: 'profile',
        label: 'Profile',
        items: [
          { id: 'alerts', label: 'Profile / Alerts' },
          { id: 'api-settings', label: 'API Settings / Developer API' },
          { id: 'security', label: 'Security / 2FA' },
          { id: 'ret-div', divider: true },
          { id: 'logout', label: 'Logout', danger: true, onClick: logout },
        ],
      },
    ],
    [pendingComplaintsCount, logout]
  );

  async function handleRecharge(e) {
    e.preventDefault();
    setSubmitting(true);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.post('/recharge', {
        mobile,
        operator,
        circle,
        amount: Number(amount),
      });
      setBanner({
        type: 'success',
        text: `Recharge ${data.status}: ${data.txn_id} (${data.operator} ${data.mobile} - ${formatINR(
          data.amount
        )})`,
      });
      setMobile('');
      setAmount('');
      await loadData(true);
      setTimeout(() => {
        loadData(true);
      }, 2500);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Recharge request failed') });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRaiseComplaint(e) {
    e.preventDefault();
    if (!complaintTxn) return;
    setRaisingComplaint(true);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.post('/complaints', {
        txn_id: complaintTxn.txn_id,
        reason: complaintReason,
      });
      if (data.complaint?.id) {
        setComplaints((prev) => {
          const filtered = prev.filter((item) => item.id !== data.complaint.id);
          return [data.complaint, ...filtered];
        });
      }
      setBanner({
        type: 'success',
        text: `Complaint #${data.complaint.id} raised for ${complaintTxn.txn_id}.`,
      });
      setComplaintTxn(null);
      setComplaintReason('');
      await loadData(true, true);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to raise complaint') });
    } finally {
      setRaisingComplaint(false);
    }
  }

  return (
    <DashboardLayout
      title="Retailer Portal"
      subtitle="Submit instant recharges, raise disputes, and download GST invoices"
      navGroups={retailerNavGroups}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      onBrandClick={() => handleTabChange('recharge')}
      onWalletClick={() => handleTabChange('funds')}
      onCreditClick={() => handleTabChange('funds')}
      walletRefreshKey={walletRefreshKey}
      onRefresh={() => loadData(true)}
      refreshing={refreshing}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Live Wallet Balance</div>
          <div className="mt-2 text-3xl font-bold text-indigo-700">
            {formatINR(user?.wallet_balance)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Account: {user?.email || user?.name}</div>
        </div>

        <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold uppercase text-slate-500">
              Account Reports & Developer API
            </div>
            <div className="mt-1.5 text-sm font-semibold text-slate-800">
              {user?.company_name || user?.name || 'Retailer Account'}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleTabChange('report-recharges')}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Recharge Report
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('report-ledger')}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Wallet Ledger
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('api-settings')}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              API & Webhook Settings
            </button>
          </div>
        </div>
      </div>

      {banner.text && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            banner.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {banner.text}
        </div>
      )}

      {activeTab === 'recharge' && (
        <div className="space-y-6">
          <RetailerSummaryCards
            summary={summaryData}
            range={summaryRange}
            onRangeChange={(nextRange) => setSummaryRange(nextRange)}
            loading={summaryLoading}
            onNavigateTab={handleTabChange}
          />

          <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900 mb-4">New Mobile Recharge</h2>
            <form
              onSubmit={handleRecharge}
              className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-end"
            >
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
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Amount (₹)
                </label>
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

          <RetailerQuickPanels summary={summaryData} onNavigateTab={handleTabChange} />

          <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">My Transactions</h2>
              <AutoRefreshControl refreshing={refreshing} />
            </div>
            <TransactionsTable
              transactions={transactions}
              loading={loading}
              renderAction={(txn) => {
                const activeComp = complaints.find(
                  (c) =>
                    c.txn_id === txn.txn_id &&
                    ['PENDING', 'OPEN', 'IN_PROGRESS'].includes(c.status)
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
                    txn.status === 'FAILED'
                      ? 'No Complaint (Already Refunded)'
                      : 'No Complaint (Use Auto-Check)';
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
                    onClick={() => {
                      setComplaintTxn(txn);
                      setComplaintReason('');
                    }}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    Raise Complaint
                  </button>
                );
              }}
            />
          </div>
        </div>
      )}

      {activeTab === 'complaints' && (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">My Complaints</h2>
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

      {activeTab === 'funds' && <RetailerFundsSection onBanner={setBanner} />}

      {activeTab === 'report-recharges' && (
        <RetailerRechargeReportSection onBanner={setBanner} />
      )}

      {activeTab === 'report-commission' && (
        <RetailerCommissionReportSection onBanner={setBanner} />
      )}

      {activeTab === 'report-ledger' && <RetailerWalletLedgerSection onBanner={setBanner} />}

      {activeTab === 'report-daybook' && <RetailerDayBookSection onBanner={setBanner} />}

      {activeTab === 'invoices' && <RetailerInvoicesReceiptsSection onBanner={setBanner} />}

      {(activeTab === 'docs' || activeTab === 'api-settings') && (
        <RetailerApiDocsSection apiKey={user?.api_key} onBanner={setBanner} />
      )}

      {activeTab === 'alerts' && <RetailerWhatsAppSection onBanner={setBanner} />}

      {activeTab === 'security' && <TwoFactorSettingsSection onBanner={setBanner} />}

      {complaintTxn && (() => {
        const activeModalComp = complaints.find(
          (c) =>
            c.txn_id === complaintTxn.txn_id &&
            ['PENDING', 'OPEN', 'IN_PROGRESS'].includes(c.status)
        );
        const resolvedModalComp = !activeModalComp
          ? complaints.find(
              (c) =>
                c.txn_id === complaintTxn.txn_id &&
                ['RESOLVED', 'CLOSED', 'REJECTED'].includes(c.status)
            )
          : null;

        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-900">Raise Recharge Complaint</h3>
            <p className="mt-1 text-xs text-slate-500">
              {complaintTxn.txn_id} · {complaintTxn.operator} {complaintTxn.mobile} (
              {formatINR(complaintTxn.amount)})
            </p>
            {activeModalComp && (
              <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                Complaint already pending (#{activeModalComp.id} — {activeModalComp.status}). Wait
                until it is resolved to raise another.
              </div>
            )}
            {resolvedModalComp && (
              <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                Previous complaint resolved (#{resolvedModalComp.id} — {resolvedModalComp.status}) —
                you may re-raise if needed.
              </div>
            )}
            <form onSubmit={handleRaiseComplaint} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Reason / Issue Details
                </label>
                <textarea
                  rows={3}
                  disabled={Boolean(activeModalComp)}
                  value={complaintReason}
                  onChange={(e) => setComplaintReason(e.target.value)}
                  placeholder="e.g., Customer did not receive recharge benefit"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setComplaintTxn(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={raisingComplaint || Boolean(activeModalComp)}
                  className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {raisingComplaint ? 'Submitting...' : 'Submit Complaint'}
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}
    </DashboardLayout>
  );
}
