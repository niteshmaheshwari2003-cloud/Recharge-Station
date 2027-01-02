import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import client from '../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../socket';
import { useAuth } from '../context/AuthContext';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import DashboardLayout from '../components/DashboardLayout';
import RetailerFundsSection from '../components/RetailerFundsSection';
import RetailerApiDocsSection from '../components/RetailerApiDocsSection';
import RetailerWhatsAppSection from '../components/RetailerWhatsAppSection';
import TwoFactorSettingsSection from '../components/TwoFactorSettingsSection';
import PartnerHomeDashboard from '../components/retailer/PartnerHomeDashboard';
import RetailerTransactionsHubSection from '../components/retailer/RetailerTransactionsHubSection';
import RetailerRechargeReportSection from '../components/retailer/RetailerRechargeReportSection';
import RetailerCommissionReportSection from '../components/retailer/RetailerCommissionReportSection';
import RetailerWalletLedgerSection from '../components/retailer/RetailerWalletLedgerSection';
import RetailerDayBookSection from '../components/retailer/RetailerDayBookSection';
import RetailerInvoicesReceiptsSection from '../components/retailer/RetailerInvoicesReceiptsSection';
import LiveStockSection from '../components/LiveStockSection';
import PartnerKycPage from '../components/retailer/PartnerKycPage';
import PartnerSearchTransactionSection from '../components/retailer/PartnerSearchTransactionSection';
import PartnerNewRechargeSection from '../components/retailer/PartnerNewRechargeSection';
import MarginSettingsSection from '../components/retailer/MarginSettingsSection';
import { formatINR, getApiErrorMessage } from '../utils/formatters';

const RETAILER_PATH_BY_TAB = {
  recharge: '/user',
  'new-recharge': '/user/new-recharge',
  'search-transaction': '/partner/search-transaction',
  'report-recharges': '/user/reports/recharges',
  complaints: '/user/disputes',
  'report-commission': '/user/reports/commission',
  'report-ledger': '/user/reports/ledger',
  'report-daybook': '/user/reports/daybook',
  funds: '/user/funds',
  invoices: '/user/invoice',
  'stocks-live': '/user/stocks',
  'margin-settings': '/user/margin-settings',
  'api-settings': '/user/api-settings',
  alerts: '/user/alerts',
  security: '/user/security',
};

const RETAILER_TAB_BY_PATH = {
  ...Object.fromEntries(
    Object.entries(RETAILER_PATH_BY_TAB).map(([tab, route]) => [route, tab])
  ),
  '/user/invoices': 'invoices',
  '/user/reports/invoices': 'invoices',
  '/user/gst-invoice': 'invoices',
  '/user/without-gst-invoice': 'invoices',
  '/partner/invoice': 'invoices',
  '/partner/invoices': 'invoices',
  '/partner/reports/invoices': 'invoices',
};

export default function RetailerDashboard() {
  const { user, refreshUser, logout } = useAuth();
  const { refreshEvent } = useAutoRefresh();
  const location = useLocation();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState(() => {
    const cleanPath = location.pathname.replace(/\/+$/, '') || '/user';
    return RETAILER_TAB_BY_PATH[cleanPath] || 'recharge';
  });
  const [transactions, setTransactions] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [walletRefreshKey, setWalletRefreshKey] = useState(0);
  const isKycApproved =
    !user ||
    user.role !== 'RETAILER' ||
    String(user.kyc_status || '').toUpperCase() === 'APPROVED';

  useEffect(() => {
    if (!isKycApproved) {
      if (location.pathname !== '/user/kyc') {
        navigate('/user/kyc', { replace: true });
      }
      return;
    }
    if (
      location.pathname === '/user/kyc' ||
      location.pathname === '/retailer/kyc'
    ) {
      setActiveTab('recharge');
      navigate('/user', { replace: true });
      return;
    }
    if (location.pathname === '/retailer/new-recharge') {
      setActiveTab('new-recharge');
      navigate('/user/new-recharge', { replace: true });
      return;
    }
    const cleanPath = location.pathname.replace(/\/+$/, '') || '/user';
    const matchedTab = RETAILER_TAB_BY_PATH[cleanPath];
    if (matchedTab) {
      setActiveTab(matchedTab);
    }
  }, [isKycApproved, location.pathname, navigate]);

  function handleTabChange(nextTab) {
    setActiveTab(nextTab);
    const targetPath = RETAILER_PATH_BY_TAB[nextTab];
    if (targetPath && location.pathname !== targetPath) {
      navigate(targetPath);
    } else if (!targetPath && location.pathname !== '/user') {
      navigate('/user');
    }
  }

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
      if (!isKycApproved) {
        setSummaryLoading(false);
        return;
      }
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
    [summaryRange, isKycApproved]
  );

  const loadData = useCallback(
    async (isRefresh = false, bumpWallet = true) => {
      if (!isKycApproved) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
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
    if (!isKycApproved) return;
    loadSummary(summaryRange, false);
  }, [summaryRange, loadSummary, isKycApproved]);

  useEffect(() => {
    if (!isKycApproved) return;
    loadData(false, false);
  }, [loadData, isKycApproved]);

  useEffect(() => {
    if (!isKycApproved) return;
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
  }, [refreshEvent, loadData, isKycApproved]);

  useEffect(() => {
    if (!isKycApproved) return;
    if (activeTab === 'complaints') {
      loadData(true, false);
    }
  }, [activeTab, loadData, isKycApproved]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleRechargeUpdated = (payload) => {
      if (!payload?.txn_id) return;
      setTransactions((prev) => {
        const exists = prev.some((row) => row.txn_id === payload.txn_id);
        if (exists) {
          return mergeTransactionSocketUpdate(prev, payload);
        }
        return prev;
      });
      if (payload.wallet_balance !== undefined && payload.wallet_balance !== null) {
        const nextBal = Number(payload.wallet_balance);
        setSummaryData((prev) => (prev ? { ...prev, currentWalletBalance: nextBal } : prev));
        setWalletRefreshKey((k) => k + 1);
      }
      if (payload.status === 'SUCCESS' || payload.status === 'FAILED') {
        loadSummary(summaryRange, true);
      }
    };

    const handleWalletUpdated = (payload) => {
      if (payload?.wallet_balance !== undefined && payload?.wallet_balance !== null) {
        const nextBal = Number(payload.wallet_balance);
        setSummaryData((prev) => (prev ? { ...prev, currentWalletBalance: nextBal } : prev));
        setWalletRefreshKey((k) => k + 1);
      }
      loadSummary(summaryRange, true);
    };

    sock.on('recharge:updated', handleRechargeUpdated);
    sock.on('wallet:updated', handleWalletUpdated);

    return () => {
      sock.off('recharge:updated', handleRechargeUpdated);
      sock.off('wallet:updated', handleWalletUpdated);
    };
  }, [loadSummary, summaryRange]);

  const pendingComplaintsCount = useMemo(
    () => complaints.filter((c) => c.status === 'PENDING').length,
    [complaints]
  );

  const pendingTransactionsCount = useMemo(
    () => transactions.filter((t) => t.status === 'PENDING' || t.status === 'ACCEPTED').length,
    [transactions]
  );

  const pendingFundRequestsCount = Number(summaryData?.pendingFundRequests || 0);
  const canUseNewRecharge =
    user?.can_use_new_recharge !== undefined ? Boolean(user.can_use_new_recharge) : true;

  const partnerNavGroups = useMemo(
    () => [
      { id: 'recharge', label: 'Home', icon: 'home' },
      ...(canUseNewRecharge
        ? [{ id: 'new-recharge', label: 'New Recharge', icon: 'recharge' }]
        : []),
      { id: 'search-transaction', label: 'Search Transaction', icon: 'search' },
      {
        id: 'reports-menu',
        label: 'Reports',
        icon: 'reports',
        badges: [pendingTransactionsCount, pendingComplaintsCount],
        items: [
          { id: 'report-recharges', label: 'Recharge Report' },
          { id: 'report-commission', label: 'Commission Report' },
          { id: 'report-ledger', label: 'Wallet Ledger' },
          {
            id: 'complaints',
            label: 'Disputes / Complaints',
            badge: pendingComplaintsCount,
            alwaysShowBadge: true,
          },
        ],
      },
      { id: 'report-daybook', label: 'DayBook', icon: 'daybook' },
      {
        id: 'funds',
        label: 'Bank',
        icon: 'bank',
        badge: pendingFundRequestsCount,
      },
      { id: 'stocks-live', label: 'Live Stock', icon: 'data' },
      { id: 'margin-settings', label: 'Margin Settings', icon: 'setting' },
      {
        id: 'setting-menu',
        label: 'Setting',
        icon: 'setting',
        items: [
          { id: 'margin-settings', label: 'Margin Settings' },
          { id: 'invoices', label: 'GST / Without GST Invoice' },
          { id: 'alerts', label: 'Profile / WhatsApp Alerts' },
          { id: 'security', label: 'Security / 2FA' },
          { id: 'ret-div', divider: true },
          { id: 'logout', label: 'Logout', danger: true, onClick: logout },
        ],
      },
      { id: 'api-settings', label: 'Docs', icon: 'docs' },
    ],
    [pendingComplaintsCount, pendingTransactionsCount, pendingFundRequestsCount, canUseNewRecharge, logout]
  );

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

  if (!isKycApproved) {
    return <PartnerKycPage />;
  }

  return (
    <DashboardLayout
      layoutMode="b2b"
      title=""
      subtitle={
        activeTab === 'recharge'
          ? 'Live Partner Dashboard — your balance, recharges, earned commission, and personal daybook'
          : 'Check your reports, raise disputes, and manage your account'
      }
      navGroups={partnerNavGroups}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      onBrandClick={() => handleTabChange('recharge')}
      onWalletClick={() => handleTabChange('funds')}
      onCreditClick={() => handleTabChange('funds')}
      onOpenSecurity={() => handleTabChange('security')}
      walletRefreshKey={walletRefreshKey}
      onRefresh={() => loadData(true)}
      refreshing={refreshing}
    >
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
        <PartnerHomeDashboard
          refreshKey={walletRefreshKey}
          summary={summaryData}
          canUseNewRecharge={canUseNewRecharge}
          onNavigate={handleTabChange}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'new-recharge' &&
        (canUseNewRecharge ? (
          <PartnerNewRechargeSection
            transactions={transactions}
            onRechargeSuccess={async () => {
              await loadData(true);
              setTimeout(() => {
                loadData(true);
              }, 2500);
            }}
            onNavigate={handleTabChange}
            onBanner={setBanner}
          />
        ) : (
          <div className="rounded-2xl bg-white border border-amber-200 shadow-sm p-8 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700 font-extrabold text-lg">
              !
            </div>
            <h2 className="text-base font-bold text-slate-900">New Recharge Disabled</h2>
            <p className="text-sm text-slate-600">
              New Recharge is disabled for your account. Please contact Admin.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => handleTabChange('recharge')}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800"
              >
                Back to Dashboard
              </button>
            </div>
          </div>
        ))}

      {activeTab === 'complaints' && (
        <RetailerTransactionsHubSection
          subTab="disputes"
          hideHubTabs
          hideRechargeForm
          onSubTabChange={handleTabChange}
          transactions={transactions}
          complaints={complaints}
          loading={loading}
          refreshing={refreshing}
          onRechargeSuccess={async () => {
            await loadData(true);
            setTimeout(() => {
              loadData(true);
            }, 2500);
          }}
          onRaiseComplaint={(txn) => {
            setComplaintTxn(txn);
            setComplaintReason('');
          }}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'search-transaction' && (
        <PartnerSearchTransactionSection
          complaints={complaints}
          onRaiseComplaint={(txn) => {
            setComplaintTxn(txn);
            setComplaintReason('');
          }}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'report-recharges' && (
        <RetailerRechargeReportSection onBanner={setBanner} />
      )}

      {activeTab === 'funds' && <RetailerFundsSection onBanner={setBanner} />}

      {activeTab === 'stocks-live' && <LiveStockSection isAdmin={false} onBanner={setBanner} />}

      {activeTab === 'margin-settings' && <MarginSettingsSection onBanner={setBanner} />}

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
