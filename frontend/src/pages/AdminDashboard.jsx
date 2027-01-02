import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import client from '../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../socket';
import { useAuth } from '../context/AuthContext';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import DashboardLayout from '../components/DashboardLayout';
import AdminHomeDashboard from '../components/AdminHomeDashboard';
import InvoicesTable from '../components/InvoicesTable';
import StatusBadge from '../components/StatusBadge';
import AdminReportsSection from '../components/AdminReportsSection';
import AdminRechargeReportSection from '../components/AdminRechargeReportSection';
import AdminSearchTransactionSection from '../components/AdminSearchTransactionSection';
import AdminRefundsSection from '../components/AdminRefundsSection';
import AdminDthDisputeSection from '../components/AdminDthDisputeSection';
import AdminRequiredMarginSection from '../components/AdminRequiredMarginSection';
import AdminUserTxnReportSection from '../components/AdminUserTxnReportSection';
import AdminActivityLogSection from '../components/AdminActivityLogSection';
import AdminUserDuesSection from '../components/AdminUserDuesSection';
import AdminRechargeProcessingSection from '../components/AdminRechargeProcessingSection';
import AdminDaybookSection from '../components/AdminDaybookSection';
import AdminMarginsSection from '../components/AdminMarginsSection';
import AdminFundsSection from '../components/AdminFundsSection';
import AdminSwitchesSection from '../components/AdminSwitchesSection';
import AdminProfitRoiSection from '../components/AdminProfitRoiSection';
import AdminWhatsAppSettingsSection from '../components/AdminWhatsAppSettingsSection';
import AdminApiUsersSection from '../components/AdminApiUsersSection';
import AdminKycRequestsSection from '../components/AdminKycRequestsSection';
import TwoFactorSettingsSection from '../components/TwoFactorSettingsSection';
import AdminSettingProfileSection from '../components/settings/AdminSettingProfileSection';
import AdminSettingSmsApiSection from '../components/settings/AdminSettingSmsApiSection';
import AdminSettingEmailApiSection from '../components/settings/AdminSettingEmailApiSection';
import AdminSettingInvoicesSection from '../components/settings/AdminSettingInvoicesSection';
import AdminSettingServiceCheckSection from '../components/settings/AdminSettingServiceCheckSection';
import AdminSettingSmsLogsSection from '../components/settings/AdminSettingSmsLogsSection';
import AdminSwitchOperatorCircleSection from '../components/switches/AdminSwitchOperatorCircleSection';
import AdminSwitchCommonSection from '../components/switches/AdminSwitchCommonSection';
import AdminCommonRouteSettingSection from '../components/switches/AdminCommonRouteSettingSection';
import AdminSwitchReplaceSection from '../components/switches/AdminSwitchReplaceSection';
import AdminSwitchBlocksSection from '../components/switches/AdminSwitchBlocksSection';
import AdminSwitchStopMessagesSection from '../components/switches/AdminSwitchStopMessagesSection';
import AdminSwitchBackupRoutesSection from '../components/switches/AdminSwitchBackupRoutesSection';
import AdminMarginCompanyBalanceSection from '../components/margin/AdminMarginCompanyBalanceSection';
import AdminMarginVendorSection from '../components/margin/AdminMarginVendorSection';
import AdminProfitBreakdownSection from '../components/margin/AdminProfitBreakdownSection';
import AdminMarginDiffSection from '../components/margin/AdminMarginDiffSection';
import AdminVendorListSection from '../components/vendors/AdminVendorListSection';
import AdminVendorTransactionsSection from '../components/vendors/AdminVendorTransactionsSection';
import AdminAiChatbox from '../components/AdminAiChatbox';
import LiveStockSection from '../components/LiveStockSection';
import AdminVendorReportsSection from '../components/vendors/AdminVendorReportsSection';
import AdminVendorFormPage, {
  DEFAULT_VENDOR_URL_ROWS,
} from '../components/vendors/AdminVendorFormPage';
import AdminVendorOpcodesSection from '../components/vendors/AdminVendorOpcodesSection';
import AdminUserEditModal from '../components/AdminUserEditModal';
import AdminUserFormPage from '../components/AdminUserFormPage';
import AdminRolesSection from '../components/AdminRolesSection';
import AdminDayBookSection from '../components/daybook/AdminDayBookSection';
import AdminOperatorPnlReportSection from '../components/reports/AdminOperatorPnlReportSection';
import AdminRetailerSalesReportSection from '../components/reports/AdminRetailerSalesReportSection';
import AdminVendorSummaryReportSection from '../components/reports/AdminVendorSummaryReportSection';
import AdminMasterDayBookSection from '../components/reports/AdminMasterDayBookSection';
import AdminMasterTransactionsReportSection from '../components/reports/AdminMasterTransactionsReportSection';
import AdminAiAuditSection from '../components/AdminAiAuditSection';
import RetailerApiDocsSection from '../components/RetailerApiDocsSection';
import { formatINR, getApiErrorMessage } from '../utils/formatters';

const SETTING_PATH_BY_TAB = {
  'purchase-recharge-report': '/admin/reports/recharges',
  'common-route-setting': '/admin/common-route-setting',
  'users-kyc': '/admin/users/kyc',
  'users-roles': '/admin/roles',
  'users-add': '/admin/users/add',
  'users-edit': '/admin/users/edit',
  'purchase-complaints': '/admin/reports/complaints',
  'report-operator-pnl': '/admin/reports/operator-pnl',
  'report-retailer-sales': '/admin/reports/retailer-sales',
  'report-vendor-summary': '/admin/reports/vendor-summary',
  'report-master-daybook': '/admin/reports/daybook',
  'report-master-transactions': '/admin/reports/transactions',
  'ai-audit': '/admin/ai-audit',
  'account-banks': '/admin/bank/details',
  'account-funds': '/admin/bank/fund-requests',
  'account-van': '/admin/bank/van-logs',
  'bank-ledger': '/admin/bank/ledger',
  'admin-docs': '/admin/api-docs',
  'setting-profile': '/admin/settings/profile',
  'setting-sms-api': '/admin/settings/sms-api',
  'setting-email-api': '/admin/settings/email-api',
  'setting-invoices': '/admin/settings/invoices',
  'setting-service-check': '/admin/settings/service-check',
  'setting-sms-list': '/admin/settings/sms-list',
  'margin-user': '/admin/margin/user-margin',
  'margin-company-balance': '/admin/margin/company-balance',
  'margin-vendor': '/admin/margin/vendor-margin',
  'margin-profit-all': '/admin/margin/profit-all',
  'margin-profit-vendor': '/admin/margin/profit-vendor-wise',
  'margin-profit-operator': '/admin/margin/profit-operator-wise',
  'margin-recharge-comm-opwise': '/admin/margin/recharge-comm-opwise',
  'margin-diff': '/admin/margin/margin-diff',
  'daybook-operator': '/admin/daybook/operator',
  'daybook-circle': '/admin/daybook/circle',
  'daybook-user': '/admin/daybook/user',
  'daybook-vendor': '/admin/daybook/vendor',
  'daybook-wallet-request': '/admin/daybook/wallet-request',
  'daybook-vendor-opwise': '/admin/daybook/vendor-opwise',
  'daybook-user-opwise': '/admin/daybook/user-opwise',
  'daybook-user-datewise': '/admin/daybook/user-datewise',
  'stocks-live': '/admin/stocks',
  'vendors': '/admin/vendors',
  'vendors-add': '/admin/vendors/add',
  'vendors-edit': '/admin/vendors/edit',
  'vendors-opcodes': '/admin/vendors/opcodes',
};

const SETTING_TAB_BY_PATH = Object.fromEntries(
  Object.entries(SETTING_PATH_BY_TAB).map(([tab, route]) => [route, tab])
);

const EMPTY_VENDOR_FORM = {
  name: '',
  vendor_type: 'WebApi',
  login_id: '',
  api_password: '',
  api_token: '',
  min_amount: '0.00',
  check_count: 0,
  callback_delay: 0,
  resend_count: 0,
  req_gap: 0,
  contact_person: '',
  contact_no: '',
  email_id: '',
  full_address: '',
  request_date: '',
  api_url: '',
  recharge_method: 'POST',
  recharge_response_type: 'JSON (application/json)',
  recharge_post_params: '',
  status_check_url: '',
  status_method: 'GET',
  status_response_type: 'JSON (application/json)',
  status_post_params: '',
  balance_check_url: '',
  balance_method: 'GET',
  balance_response_type: 'JSON (application/json)',
  balance_post_params: '',
  complaint_api_url: '',
  api_key: '',
  priority: 1,
  low_bal_alert: 1000,
  remark: '',
  is_active: true,
  whatsapp_number: '',
  vendor_urls: DEFAULT_VENDOR_URL_ROWS.map((r) => ({ ...r })),
};

export default function AdminDashboard() {
  const { user } = useAuth();
  const { refreshEvent } = useAutoRefresh();
  const location = useLocation();
  const navigate = useNavigate();

  // 1. All useState declarations at top
  const [activeTab, setActiveTab] = useState(
    () => SETTING_TAB_BY_PATH[location.pathname] || 'overview'
  );
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [packages, setPackages] = useState([]);
  const [editingUserId, setEditingUserId] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [totalTransactions, setTotalTransactions] = useState(0);
  const [vendors, setVendors] = useState([]);
  const [vendorAlerts, setVendorAlerts] = useState([]);
  const [marginDropAlerts, setMarginDropAlerts] = useState([]);
  const [alertsDismissed, setAlertsDismissed] = useState(false);
  const [invoices, setInvoices] = useState([]);
  const [globalRechargeEnabled, setGlobalRechargeEnabled] = useState(true);
  const [operatorSwitches, setOperatorSwitches] = useState([]);
  const [pendingComplaintCount, setPendingComplaintCount] = useState(0);
  const [pendingRechargeCount, setPendingRechargeCount] = useState(0);
  const [processingCount, setProcessingCount] = useState(0);
  const [queueProcessingCount, setQueueProcessingCount] = useState(0);
  const [pendingFundCount, setPendingFundCount] = useState(0);
  const [pendingKycCount, setPendingKycCount] = useState(0);
  const [marginDropCount, setMarginDropCount] = useState(0);
  const [daybookPendingCount, setDaybookPendingCount] = useState(0);
  const [highRiskAuditCount, setHighRiskAuditCount] = useState(0);
  const [inspectAuditTxnId, setInspectAuditTxnId] = useState('');
  const [walletRefreshKey, setWalletRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState({ type: '', text: '' });
  const [switchSavingKey, setSwitchSavingKey] = useState('');

  // Wallet modal state
  const [walletModalUser, setWalletModalUser] = useState(null);
  const [walletType, setWalletType] = useState('CREDIT');
  const [walletAmount, setWalletAmount] = useState('');
  const [walletRemark, setWalletRemark] = useState('');
  const [walletSaving, setWalletSaving] = useState(false);
  const [usersFilterTab, setUsersFilterTab] = useState('all');
  const [rejectKycTarget, setRejectKycTarget] = useState(null);
  const [rejectKycReason, setRejectKycReason] = useState('');
  const [kycActionBusyId, setKycActionBusyId] = useState(null);
  const [editUserModalId, setEditUserModalId] = useState(null);
  const [deleteUserTarget, setDeleteUserTarget] = useState(null);
  const [deleteNonZeroConfirmed, setDeleteNonZeroConfirmed] = useState(false);
  const [deletingUser, setDeletingUser] = useState(false);

  // Vendor form state
  const [editingVendorId, setEditingVendorId] = useState(null);
  const [vendorForm, setVendorForm] = useState(EMPTY_VENDOR_FORM);
  const [vendorSaving, setVendorSaving] = useState(false);
  const [selectedOpcodeVendorId, setSelectedOpcodeVendorId] = useState(null);

  // Invoice generation form state
  const [invoiceUserId, setInvoiceUserId] = useState('');
  const [invoiceMonth, setInvoiceMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [generatingInvoice, setGeneratingInvoice] = useState(false);
  const [batchInvoiceMonth, setBatchInvoiceMonth] = useState(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  });
  const [generatingBatchInvoices, setGeneratingBatchInvoices] = useState(false);

  // Quick Add User / Partner state
  const [newRetailer, setNewRetailer] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    role_id: '',
    role_name: 'Retailer',
  });
  const [creatingRetailer, setCreatingRetailer] = useState(false);
  const [addUserModalOpen, setAddUserModalOpen] = useState(false);

  // 2. Callbacks & memoized helpers below declarations they reference
  const handleTabChange = useCallback(
    (nextTab) => {
      if (nextTab === 'vendors-add') {
        setEditingVendorId(null);
        setVendorForm({
          ...EMPTY_VENDOR_FORM,
          vendor_urls: DEFAULT_VENDOR_URL_ROWS.map((r) => ({ ...r })),
        });
      }
      setActiveTab(nextTab);
      const targetPath = SETTING_PATH_BY_TAB[nextTab];
      if (targetPath) {
        if (location.pathname !== targetPath) navigate(targetPath);
      } else if (location.pathname !== '/admin') {
        navigate('/admin');
      }
    },
    [location.pathname, navigate]
  );

  const loadAll = useCallback(async (isRefresh = false, bumpWallet = true) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const [
        usersRes,
        rolesRes,
        packagesRes,
        txnsRes,
        vendorsRes,
        alertsRes,
        invoicesRes,
        switchesRes,
        navCountsRes,
        fundsRes,
      ] = await Promise.all([
        client.get('/admin/users').catch(() => ({ data: {} })),
        client.get('/admin/roles').catch(() => ({ data: {} })),
        client.get('/admin/packages').catch(() => ({ data: {} })),
        client.get('/admin/transactions', { params: { limit: 10, page: 1 } }).catch(() => ({ data: {} })),
        client.get('/admin/vendors').catch(() => ({ data: {} })),
        client.get('/admin/vendors/failed-alerts').catch(() => ({ data: {} })),
        client.get('/invoices').catch(() => ({ data: {} })),
        client.get('/admin/switches').catch(() => ({ data: {} })),
        client.get('/admin/nav-counts').catch(() => ({ data: {} })),
        client.get('/fund-requests', { params: { status: 'PENDING' } }).catch(() => ({ data: {} })),
      ]);
      const loadedUsers = usersRes.data.users || [];
      const loadedRoles = rolesRes.data.roles || [];
      const loadedPackages = packagesRes.data.packages || [];
      setUsers(loadedUsers);
      setRoles(loadedRoles);
      setPackages(loadedPackages);
      if (loadedRoles.length > 0) {
        const defaultRole =
          loadedRoles.find((r) => String(r.name).toLowerCase() === 'retailer') || loadedRoles[0];
        setNewRetailer((prev) =>
          prev.role_id ? prev : { ...prev, role_id: String(defaultRole.id), role_name: defaultRole.name }
        );
      }
      setTransactions(txnsRes.data.transactions || []);
      setTotalTransactions(Number(txnsRes.data.total ?? (txnsRes.data.transactions || []).length));
      setVendors(vendorsRes.data.vendors || []);
      setVendorAlerts(alertsRes.data.alerts || []);
      setMarginDropAlerts(alertsRes.data.margin_drop_alerts || []);
      if (isRefresh) setAlertsDismissed(false);
      setInvoices(invoicesRes.data.invoices || []);
      setGlobalRechargeEnabled(Boolean(switchesRes.data.global_recharge_enabled));
      setOperatorSwitches(switchesRes.data.operators || []);
      const nextPendingRecharges = Number(
        navCountsRes.data.pendingRecharges ?? navCountsRes.data.pendingRechargeCount ?? 0
      );
      const nextProcessing = Number(navCountsRes.data.processingCount || 0);
      const nextComplaints = Number(
        navCountsRes.data.openComplaints ?? navCountsRes.data.pendingComplaintsCount ?? 0
      );
      const nextFundPending = Number(
        navCountsRes.data.pendingFundRequests ??
          navCountsRes.data.pendingFundRequestsCount ??
          navCountsRes.data.pendingWalletRequests ??
          (fundsRes.data.fund_requests || []).length
      );
      setPendingRechargeCount(nextPendingRecharges);
      setProcessingCount(nextProcessing);
      setPendingComplaintCount(nextComplaints);
      setQueueProcessingCount(Number(navCountsRes.data.queueProcessingCount || 0));
      setHighRiskAuditCount(Number(navCountsRes.data.highRiskAuditCount || 0));
      setPendingKycCount(Number(navCountsRes.data.pendingKycCount || 0));
      setMarginDropCount(
        Number(
          navCountsRes.data.marginDropCount ??
            (alertsRes.data.margin_drop_alerts || []).length ??
            0
        )
      );
      setPendingFundCount(nextFundPending);
      setDaybookPendingCount(
        navCountsRes.data.daybookPendingCount !== undefined
          ? Number(navCountsRes.data.daybookPendingCount || 0)
          : nextFundPending
      );
      setInvoiceUserId((prev) => prev || (loadedUsers[0]?.id ? String(loadedUsers[0].id) : ''));
      if (bumpWallet) {
        setWalletRefreshKey((k) => k + 1);
      }
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to load admin data') });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const pollNavCounts = useCallback(async () => {
    try {
      const { data } = await client.get('/admin/nav-counts');
      const nextPendingRecharges = Number(
        data.pendingRecharges ?? data.pendingRechargeCount ?? 0
      );
      const nextComplaints = Number(
        data.openComplaints ?? data.pendingComplaintsCount ?? 0
      );
      const nextFundPending = Number(
        data.pendingFundRequests ??
          data.pendingFundRequestsCount ??
          data.pendingWalletRequests ??
          0
      );
      setPendingRechargeCount(nextPendingRecharges);
      setProcessingCount(Number(data.processingCount || 0));
      setPendingComplaintCount(nextComplaints);
      setQueueProcessingCount(Number(data.queueProcessingCount || 0));
      if (data.highRiskAuditCount !== undefined) {
        setHighRiskAuditCount(Number(data.highRiskAuditCount || 0));
      }
      if (data.pendingKycCount !== undefined) {
        setPendingKycCount(Number(data.pendingKycCount || 0));
      }
      if (data.marginDropCount !== undefined) {
        setMarginDropCount(Number(data.marginDropCount || 0));
      }
      setPendingFundCount(nextFundPending);
      setDaybookPendingCount(
        data.daybookPendingCount !== undefined
          ? Number(data.daybookPendingCount || 0)
          : nextFundPending
      );
    } catch {
      // Ignore silent polling errors
    }
  }, []);

  // 3. All useEffect hooks below declarations & callbacks
  useEffect(() => {
    const matchedTab = SETTING_TAB_BY_PATH[location.pathname];
    if (matchedTab) {
      setActiveTab(matchedTab);
    }
  }, [location.pathname]);

  useEffect(() => {
    loadAll(false, false);
  }, [loadAll]);

  useEffect(() => {
    const handleRefreshCounts = () => {
      pollNavCounts();
    };
    window.addEventListener('admin:refresh-nav-counts', handleRefreshCounts);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        pollNavCounts();
      }
    }, 15000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        pollNavCounts();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('admin:refresh-nav-counts', handleRefreshCounts);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [pollNavCounts]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleNavCounts = (counts) => {
      if (!counts) return;
      if (counts.pendingRecharges !== undefined || counts.pendingRechargeCount !== undefined) {
        setPendingRechargeCount(
          Number(counts.pendingRecharges ?? counts.pendingRechargeCount ?? 0)
        );
      }
      if (counts.processingCount !== undefined) {
        setProcessingCount(Number(counts.processingCount || 0));
      }
      if (counts.openComplaints !== undefined || counts.pendingComplaintsCount !== undefined) {
        setPendingComplaintCount(
          Number(counts.openComplaints ?? counts.pendingComplaintsCount ?? 0)
        );
      }
      if (counts.pendingKycCount !== undefined) {
        setPendingKycCount(Number(counts.pendingKycCount || 0));
      }
      if (counts.marginDropCount !== undefined) {
        setMarginDropCount(Number(counts.marginDropCount || 0));
      }
      if (
        counts.pendingFundRequests !== undefined ||
        counts.pendingFundRequestsCount !== undefined ||
        counts.pendingWalletRequests !== undefined
      ) {
        const fundPending = Number(
          counts.pendingFundRequests ??
            counts.pendingFundRequestsCount ??
            counts.pendingWalletRequests ??
            0
        );
        setPendingFundCount(fundPending);
        setDaybookPendingCount(
          counts.daybookPendingCount !== undefined ? Number(counts.daybookPendingCount) : fundPending
        );
      }
    };

    const handleRechargeUpdated = (payload) => {
      if (!payload?.txn_id) return;
      setTransactions((prev) => mergeTransactionSocketUpdate(prev, payload));
    };

    const handleMarginUpdated = () => {
      pollNavCounts();
      client
        .get('/admin/vendors/failed-alerts')
        .then((res) => setMarginDropAlerts(res.data?.margin_drop_alerts || []))
        .catch(() => {});
    };

    sock.on('admin:nav-counts', handleNavCounts);
    sock.on('recharge:updated', handleRechargeUpdated);
    sock.on('kyc:updated', pollNavCounts);
    sock.on('margin:updated', handleMarginUpdated);

    return () => {
      sock.off('admin:nav-counts', handleNavCounts);
      sock.off('recharge:updated', handleRechargeUpdated);
      sock.off('kyc:updated', pollNavCounts);
      sock.off('margin:updated', handleMarginUpdated);
    };
  }, [pollNavCounts]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      if (refreshEvent.manual) {
        loadAll(true, false);
      } else {
        pollNavCounts();
      }
    }
  }, [refreshEvent, loadAll, pollNavCounts]);

  const summary = useMemo(() => {
    const totalWallet = users.reduce((sum, u) => sum + Number(u.wallet_balance || 0), 0);
    const activeVendors = vendors.filter((v) => v.is_active).length;
    return {
      totalRetailers: users.length,
      totalTransactions,
      totalWalletBalance: totalWallet,
      activeVendors,
    };
  }, [users, totalTransactions, vendors]);

  const canViewModule = useCallback(
    (modKey) => {
      if (!user) return false;
      if (user.is_super_admin || !user.permissions) return true;
      return Boolean(user.permissions?.[modKey]?.can_view);
    },
    [user]
  );

  const adminNavGroups = useMemo(() => {
    const groups = [
      {
        id: 'overview',
        label: 'Home',
        icon: 'home',
        module: 'dashboard',
      },
      {
        id: 'reseller',
        label: 'USERs',
        icon: 'users',
        badges: pendingKycCount > 0 ? [pendingKycCount] : [],
        items: [
          { id: 'users', label: 'Users & Wallet', module: 'users' },
          { id: 'users-add', label: 'Add User', module: 'users' },
          { id: 'resellers-manage', label: 'Add / Manage Partners', module: 'users' },
          { id: 'resellers-api-users', label: 'API Users', module: 'users' },
          {
            id: 'users-kyc',
            label: 'KYC Requests',
            module: 'users',
            badge: pendingKycCount,
            alwaysShowBadge: true,
          },
          { id: 'users-roles', label: 'Roles', module: 'roles' },
        ],
      },
      {
        id: 'vendors-menu',
        label: 'Vendors',
        icon: 'vendors',
        module: 'vendors',
        items: [
          { id: 'vendors', label: 'Vendor List - Add/Edit/Settings' },
          { id: 'vendors-add', label: 'Add Vendor' },
          { id: 'vendors-txn', label: 'Vendor TXN - Add/Pull' },
          { id: 'vendors-req-res', label: 'Request/Response' },
          { id: 'vendors-due', label: 'Due Amount' },
          { id: 'vendors-low-bal', label: 'Low Vendor Balance' },
          { id: 'vendors-pack-comm', label: 'PackComm-OpWise' },
          { id: 'vendors-opcodes', label: 'Vendor Opcode Mapping' },
          { id: 'stocks-live', label: 'Live Stock / Stock List' },
        ],
      },
      {
        id: 'purchase',
        label: 'Reports',
        icon: 'reports',
        badges: [pendingRechargeCount + processingCount, pendingComplaintCount],
        items: [
          { id: 'purchase-search-number', label: 'Search Number', module: 'recharges' },
          { id: 'purchase-recharge-report', label: 'Recharge Report', module: 'recharges' },
          { id: 'purchase-new-recharge', label: 'New-Recharge Report', module: 'recharges' },
          { id: 'purchase-user-txn', label: 'User Txn Report', module: 'reports' },
          { id: 'purchase-activity-log', label: 'Activity Log', module: 'reports' },
          {
            id: 'purchase-pending',
            label: 'Pending Recharge',
            module: 'recharges',
            badge: pendingRechargeCount,
            alwaysShowBadge: true,
          },
          {
            id: 'purchase-processing',
            label: 'Processing Recharge',
            module: 'recharges',
            badge: processingCount,
            alwaysShowBadge: true,
          },
          {
            id: 'purchase-complaints',
            label: 'Complaints',
            module: 'complaints',
            badge: pendingComplaintCount,
            alwaysShowBadge: true,
          },
          { id: 'purchase-commission', label: 'Package Commission', module: 'settings' },
          { id: 'purchase-dues', label: 'User Credit/Dues', module: 'wallet' },
          { id: 'purchase-live-report', label: 'Live RechargeReport', module: 'recharges' },
          {
            id: 'purchase-queue-processing',
            label: 'Recharge Processing',
            module: 'recharges',
            badge: queueProcessingCount,
            alwaysShowBadge: true,
          },
          { id: 'reports-analytics-div', divider: true },
          { id: 'report-operator-pnl', label: 'Operator P&L Report', module: 'reports' },
          { id: 'report-retailer-sales', label: 'Partner Sales Report', module: 'reports' },
          { id: 'report-vendor-summary', label: 'Vendor Usage Summary', module: 'reports' },
          { id: 'report-master-daybook', label: 'Master DayBook & Ledger', module: 'reports' },
          { id: 'report-master-transactions', label: 'All Txns & Stuck Pending', module: 'recharges' },
        ],
      },
      {
        id: 'switch-menu',
        label: 'Switch',
        icon: 'switch',
        module: 'settings',
        items: [
          { id: 'switch-operator-circle', label: 'Operator/Circle Switch' },
          { id: 'switch-common', label: 'Common Switch' },
          { id: 'common-route-setting', label: 'Common Route Setting' },
          { id: 'switch-replace', label: 'Replace Switch' },
          { id: 'switch-blocks', label: 'Block/Callback Route' },
          { id: 'switch-stop-messages', label: 'Stop Route Message' },
          { id: 'switch-backup-routes', label: 'BackUp Route' },
          { id: 'switch-div', divider: true },
          { id: 'switches', label: 'Master Switch & Vendor Margins' },
        ],
      },
      {
        id: 'setting',
        label: 'Setting',
        icon: 'setting',
        module: 'settings',
        items: [
          { id: 'setting-profile', label: 'UserProfile' },
          { id: 'setting-sms-api', label: 'SMSAPI' },
          { id: 'setting-email-api', label: 'EMAILAPI' },
          { id: 'setting-invoices', label: 'View Invoice', module: 'reports' },
          { id: 'setting-service-check', label: 'Service Check' },
          { id: 'setting-sms-list', label: 'Sms List' },
          { id: 'setting-div', divider: true },
          { id: 'whatsapp', label: 'WhatsApp Bot Settings' },
        ],
      },
      {
        id: 'daybook-menu',
        label: 'DayBook',
        icon: 'daybook',
        module: 'reports',
        badges: [daybookPendingCount],
        items: [
          { id: 'daybook-operator', label: 'Operator DayBook' },
          { id: 'daybook-circle', label: 'Circle-DayBook' },
          { id: 'daybook-user', label: 'User Daybook' },
          { id: 'daybook-vendor', label: 'Vendor DayBook' },
          {
            id: 'daybook-wallet-request',
            label: 'Wallet Request',
            module: 'wallet',
            badge: daybookPendingCount,
            alwaysShowBadge: true,
            badgeColor: 'purple',
          },
          { id: 'daybook-vendor-opwise', label: 'Vendor Daybook- OpWise' },
          { id: 'daybook-user-opwise', label: 'User Daybook- OpWise' },
          { id: 'daybook-user-datewise', label: 'User Daybook-DateWise' },
        ],
      },
      {
        id: 'bank-menu',
        label: 'Bank',
        icon: 'bank',
        module: 'wallet',
        badge: pendingFundCount,
        items: [
          { id: 'account-banks', label: 'Company Bank Details' },
          {
            id: 'account-funds',
            label: 'Fund Requests',
            badge: pendingFundCount,
            alwaysShowBadge: true,
          },
          { id: 'account-van', label: 'VAN Auto-Load Logs' },
          { id: 'bank-ledger', label: 'Bank Settlement / Ledger' },
        ],
      },
      {
        id: 'data-menu',
        label: 'Data',
        icon: 'data',
        badges: [pendingFundCount],
        items: [
          {
            id: 'account-funds',
            label: 'Pending Fund Requests',
            module: 'wallet',
            badge: pendingFundCount,
            alwaysShowBadge: true,
          },
          { id: 'purchase-dth', label: 'DTH Wrong To Right Dispute', module: 'complaints' },
          { id: 'purchase-req-margin', label: 'Required Margin Setting', module: 'settings' },
          { id: 'stocks-live', label: 'Live Stock / Stock List', module: 'vendors' },
        ],
      },
      {
        id: 'margin-menu',
        label: 'Margin',
        icon: 'margin',
        module: 'reports',
        badges: marginDropCount > 0 ? [marginDropCount] : [],
        items: [
          { id: 'margin-user', label: 'User Margin', module: 'settings' },
          { id: 'margin-company-balance', label: 'Company Balance', module: 'wallet' },
          {
            id: 'margin-vendor',
            label: 'Vendor Margin',
            module: 'vendors',
            badge: marginDropCount,
          },
          { id: 'margin-div-1', divider: true },
          { id: 'margin-profit-all', label: 'Profit- All' },
          { id: 'margin-profit-vendor', label: 'Profit- Vendor Wise' },
          { id: 'margin-profit-operator', label: 'Profit- Operator Wise' },
          { id: 'margin-recharge-comm-opwise', label: 'Recharge-Comm OpWise' },
          { id: 'margin-div-2', divider: true },
          { id: 'margin-diff', label: 'Margin Diff' },
        ],
      },
      {
        id: 'docs-menu',
        label: 'Docs',
        icon: 'docs',
        items: [
          { id: 'admin-docs', label: 'API Documentation', module: 'dashboard' },
          { id: 'resellers-api-users', label: 'API Users & Keys', module: 'users' },
        ],
      },
      {
        id: 'ai-audit',
        label: 'AI Audit & Alerts',
        icon: 'ai',
        module: 'reports',
        badge: highRiskAuditCount,
        badgeColor: 'red',
      },
    ];

    return groups
      .map((group) => {
        if (group.items) {
          const allowedItems = group.items.filter((sub) => {
            if (sub.divider) return true;
            const mod = sub.module || group.module;
            return !mod || canViewModule(mod);
          });
          if (allowedItems.every((i) => i.divider)) return null;
          return { ...group, items: allowedItems };
        }
        return !group.module || canViewModule(group.module) ? group : null;
      })
      .filter(Boolean);
  }, [
    canViewModule,
    pendingRechargeCount,
    processingCount,
    pendingComplaintCount,
    queueProcessingCount,
    pendingFundCount,
    pendingKycCount,
    marginDropCount,
    daybookPendingCount,
    highRiskAuditCount,
    handleTabChange,
  ]);

  async function handleCreateRetailer(e) {
    e.preventDefault();
    setCreatingRetailer(true);
    setBanner({ type: '', text: '' });
    try {
      const parsedRoleId = Number(newRetailer.role_id);
      const { data } = await client.post('/admin/users', {
        name: newRetailer.name.trim(),
        email: newRetailer.email.trim(),
        phone: (newRetailer.phone || '').trim() || undefined,
        password: newRetailer.password,
        role_id: Number.isInteger(parsedRoleId) && parsedRoleId > 0 ? parsedRoleId : undefined,
        role_name: newRetailer.role_name || 'Retailer',
      });
      setBanner({
        type: 'success',
        text: data?.message || `Created user "${data.user.name}" (${data.user.role_name || data.user.role}).`,
      });
      const defaultRole =
        roles.find((r) => String(r.name).toLowerCase() === 'retailer') || roles[0];
      setNewRetailer({
        name: '',
        email: '',
        phone: '',
        password: '',
        role_id: defaultRole ? String(defaultRole.id) : '',
        role_name: defaultRole?.name || 'Retailer',
      });
      setAddUserModalOpen(false);
      await loadAll(true);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to create user') });
    } finally {
      setCreatingRetailer(false);
    }
  }

  async function handleWalletSubmit(e) {
    e.preventDefault();
    if (!walletModalUser) return;
    setWalletSaving(true);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.post(`/admin/users/${walletModalUser.id}/wallet-adjust`, {
        type: walletType,
        amount: Number(walletAmount),
        remark: walletRemark.trim(),
      });
      setBanner({
        type: 'success',
        text: `Updated ${walletModalUser.name}'s wallet (${data.type} ${formatINR(
          data.amount
        )}). New balance: ${formatINR(data.closing_balance)}`,
      });
      setWalletModalUser(null);
      setWalletAmount('');
      setWalletRemark('');
      await loadAll(true);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Wallet update failed') });
    } finally {
      setWalletSaving(false);
    }
  }

  function buildVendorFormState(vendor) {
    const fallbackUrls = DEFAULT_VENDOR_URL_ROWS.map((row) => {
      if (row.url_type === 'RechargeRequest') {
        return {
          ...row,
          url: vendor.api_url || '',
          method: vendor.recharge_method || 'POST',
          response_type: vendor.recharge_response_type || 'JSON (application/json)',
          post_parameter: vendor.recharge_post_params || '',
        };
      }
      if (row.url_type === 'BalanceCheck') {
        return {
          ...row,
          url: vendor.balance_check_url || '',
          method: vendor.balance_method || 'GET',
          response_type: vendor.balance_response_type || 'JSON (application/json)',
          post_parameter: vendor.balance_post_params || '',
        };
      }
      if (row.url_type === 'StatusCheck') {
        return {
          ...row,
          url: vendor.status_check_url || '',
          method: vendor.status_method || 'GET',
          response_type: vendor.status_response_type || 'JSON (application/json)',
          post_parameter: vendor.status_post_params || '',
        };
      }
      if (row.url_type === 'CallBack') {
        return { ...row, url: `/api/webhooks/vendor/${vendor.id}` };
      }
      if (row.url_type === 'ComplainRequest') {
        return { ...row, url: vendor.complaint_api_url || '' };
      }
      if (row.url_type === 'Complaint Callback') {
        return { ...row, url: `/api/webhooks/vendor/${vendor.id}/complaint` };
      }
      return { ...row };
    });

    const resolvedUrls =
      Array.isArray(vendor.vendor_urls) && vendor.vendor_urls.length === 8
        ? vendor.vendor_urls.map((r, idx) => ({ ...DEFAULT_VENDOR_URL_ROWS[idx], ...r }))
        : fallbackUrls;

    return {
      name: vendor.name || '',
      vendor_type: vendor.vendor_type || 'WebApi',
      login_id: vendor.login_id || '',
      api_password: vendor.api_password || '',
      api_token: vendor.api_token || '',
      min_amount: Number(vendor.min_amount ?? 0).toFixed(2),
      check_count: Number(vendor.check_count ?? 0),
      callback_delay: Number(vendor.callback_delay ?? 0),
      resend_count: Number(vendor.resend_count ?? 0),
      req_gap: Number(vendor.req_gap ?? 0),
      contact_person: vendor.contact_person || '',
      contact_no: vendor.contact_no || '',
      email_id: vendor.email_id || '',
      full_address: vendor.full_address || '',
      request_date: vendor.request_date || '',
      api_url: vendor.api_url || '',
      recharge_method: vendor.recharge_method || 'POST',
      recharge_response_type: vendor.recharge_response_type || 'JSON (application/json)',
      recharge_post_params: vendor.recharge_post_params || '',
      status_check_url: vendor.status_check_url || '',
      status_method: vendor.status_method || 'GET',
      status_response_type: vendor.status_response_type || 'JSON (application/json)',
      status_post_params: vendor.status_post_params || '',
      balance_check_url: vendor.balance_check_url || '',
      balance_method: vendor.balance_method || 'GET',
      balance_response_type: vendor.balance_response_type || 'JSON (application/json)',
      balance_post_params: vendor.balance_post_params || '',
      complaint_api_url: vendor.complaint_api_url || '',
      api_key: vendor.api_key || '',
      priority: Number(vendor.priority || 1),
      low_bal_alert: Number(vendor.low_bal_alert ?? 1000),
      remark: vendor.remark || '',
      is_active: Boolean(vendor.is_active),
      whatsapp_number: vendor.whatsapp_number || '',
      vendor_urls: resolvedUrls,
    };
  }

  function openCreateVendor() {
    setEditingVendorId(null);
    setVendorForm({
      ...EMPTY_VENDOR_FORM,
      vendor_urls: DEFAULT_VENDOR_URL_ROWS.map((r) => ({ ...r })),
    });
    handleTabChange('vendors-add');
  }

  async function openEditVendor(vendor) {
    setEditingVendorId(vendor.id);
    setVendorForm(buildVendorFormState(vendor));
    handleTabChange('vendors-edit');
    try {
      const { data } = await client.get(`/admin/vendors/${vendor.id}`);
      if (data?.vendor) {
        setVendorForm(buildVendorFormState(data.vendor));
      }
    } catch {
      // Keep prefilled state if quick refresh fails
    }
  }

  async function handleVendorSubmit(e) {
    e.preventDefault();
    setVendorSaving(true);
    setBanner({ type: '', text: '' });
    const payload = {
      ...vendorForm,
      priority: Number(vendorForm.priority),
      min_amount: Number(vendorForm.min_amount || 0),
      check_count: Number(vendorForm.check_count || 0),
      callback_delay: Number(vendorForm.callback_delay || 0),
      resend_count: Number(vendorForm.resend_count || 0),
      req_gap: Number(vendorForm.req_gap || 0),
      low_bal_alert: Number(vendorForm.low_bal_alert || 0),
      is_active: vendorForm.is_active ? 1 : 0,
    };
    try {
      if (editingVendorId) {
        await client.put(`/admin/vendors/${editingVendorId}`, payload);
        setBanner({ type: 'success', text: 'Vendor updated successfully.' });
      } else {
        await client.post('/admin/vendors', payload);
        setBanner({ type: 'success', text: 'Vendor created successfully.' });
      }
      setEditingVendorId(null);
      handleTabChange('vendors');
      await loadAll(true);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to save vendor') });
    } finally {
      setVendorSaving(false);
    }
  }

  async function handleToggleVendor(vendor) {
    setBanner({ type: '', text: '' });
    try {
      await client.put(`/admin/vendors/${vendor.id}`, {
        is_active: vendor.is_active ? 0 : 1,
      });
      await loadAll(true);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to toggle vendor status') });
    }
  }

  async function handleDeleteVendor(vendor) {
    if (!window.confirm(`Delete vendor "${vendor.name}"?`)) return;
    setBanner({ type: '', text: '' });
    try {
      await client.delete(`/admin/vendors/${vendor.id}`);
      setBanner({ type: 'success', text: `Deleted vendor "${vendor.name}".` });
      await loadAll(true);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete vendor') });
    }
  }

  async function handleGenerateInvoice(e) {
    e.preventDefault();
    if (!invoiceUserId || !invoiceMonth) return;
    setGeneratingInvoice(true);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/invoices/generate', {
        user_id: Number(invoiceUserId),
        month: invoiceMonth,
      });
      setBanner({
        type: 'success',
        text: `Generated invoice ${data.invoice.invoice_number} (Total: ${formatINR(
          data.invoice.total_amount
        )}).`,
      });
      await loadAll(true);
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to generate invoice') });
    } finally {
      setGeneratingInvoice(false);
    }
  }

  async function handleGenerateMonthlyInvoicesBatch(e) {
    e.preventDefault();
    if (!batchInvoiceMonth) return;
    setGeneratingBatchInvoices(true);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/invoices/generate-monthly', {
        month: batchInvoiceMonth,
      });
      setBanner({
        type: 'success',
        text:
          data?.message ||
          `Generated ${data?.generated_count || 0} invoice(s) for ${batchInvoiceMonth}.`,
      });
      await loadAll(true);
    } catch (err) {
      setBanner({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to generate monthly invoices'),
      });
    } finally {
      setGeneratingBatchInvoices(false);
    }
  }

  async function handleToggleUserStatus(targetUser) {
    setSwitchSavingKey(`user-${targetUser.id}`);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.put(`/admin/users/${targetUser.id}/status`, {
        is_active: !targetUser.is_active,
      });
      setUsers((prev) =>
        prev.map((u) => (u.id === targetUser.id ? { ...u, is_active: data.user.is_active } : u))
      );
      setBanner({
        type: 'success',
        text: `${targetUser.name} is now ${data.user.is_active ? 'ACTIVE' : 'PAUSED'}.`,
      });
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to update user status') });
    } finally {
      setSwitchSavingKey('');
    }
  }

  async function handleToggleNewRecharge(targetUser) {
    setSwitchSavingKey(`newrec-${targetUser.id}`);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.patch(`/admin/users/${targetUser.id}/toggle-new-recharge`, {
        can_use_new_recharge: !(targetUser.can_use_new_recharge !== false),
      });
      const updatedFlag = Boolean(data.can_use_new_recharge);
      setUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id ? { ...u, can_use_new_recharge: updatedFlag } : u
        )
      );
      setBanner({
        type: 'success',
        text: data.message || `New Recharge ${updatedFlag ? 'enabled' : 'disabled'} for ${targetUser.name}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to toggle New Recharge access'),
      });
    } finally {
      setSwitchSavingKey('');
    }
  }

  async function handleResetUser2FA(targetUser) {
    if (!window.confirm(`Reset 2FA for ${targetUser.name}?`)) return;
    setSwitchSavingKey(`reset2fa-${targetUser.id}`);
    setBanner({ type: '', text: '' });
    try {
      await client.post(`/admin/users/${targetUser.id}/reset-2fa`);
      setUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id
            ? { ...u, two_factor_enabled: false, email_otp_enabled: false }
            : u
        )
      );
      setBanner({
        type: 'success',
        text: `Two-factor authentication reset for ${targetUser.name}.`,
      });
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to reset user 2FA') });
    } finally {
      setSwitchSavingKey('');
    }
  }

  function openDeleteUserModal(targetUser) {
    setDeleteUserTarget(targetUser);
    setDeleteNonZeroConfirmed(false);
  }

  async function handleApproveUserKyc(targetUser) {
    setKycActionBusyId(targetUser.id);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.post(`/admin/users/${targetUser.id}/approve-kyc`);
      if (data?.user) {
        setUsers((prev) => prev.map((u) => (u.id === targetUser.id ? data.user : u)));
      } else {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === targetUser.id
              ? { ...u, kyc_status: 'APPROVED', status: 'ACTIVE', is_active: true }
              : u
          )
        );
      }
      window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
      setBanner({
        type: 'success',
        text: data?.message || `Approved KYC for ${targetUser.name} and generated API key.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to approve user KYC'),
      });
    } finally {
      setKycActionBusyId(null);
    }
  }

  function openRejectUserKycModal(targetUser) {
    setRejectKycTarget(targetUser);
    setRejectKycReason('');
  }

  async function handleConfirmRejectUserKyc(e) {
    e?.preventDefault();
    if (!rejectKycTarget) return;
    if (!rejectKycReason.trim()) {
      setBanner({ type: 'error', text: 'Please enter a rejection reason before rejecting KYC.' });
      return;
    }
    setKycActionBusyId(rejectKycTarget.id);
    setBanner({ type: '', text: '' });
    try {
      const { data } = await client.post(`/admin/users/${rejectKycTarget.id}/reject-kyc`, {
        rejection_reason: rejectKycReason.trim(),
      });
      if (data?.user) {
        setUsers((prev) => prev.map((u) => (u.id === rejectKycTarget.id ? data.user : u)));
      } else {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === rejectKycTarget.id
              ? {
                  ...u,
                  kyc_status: 'REJECTED',
                  status: 'PENDING_KYC',
                  is_active: false,
                  kyc_rejection_reason: rejectKycReason.trim(),
                }
              : u
          )
        );
      }
      setRejectKycTarget(null);
      setRejectKycReason('');
      window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
      setBanner({
        type: 'success',
        text: data?.message || `Rejected KYC for ${rejectKycTarget.name}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to reject user KYC'),
      });
    } finally {
      setKycActionBusyId(null);
    }
  }

  async function handleConfirmDeleteUser(e) {
    e?.preventDefault();
    if (!deleteUserTarget) return;
    setDeletingUser(true);
    setBanner({ type: '', text: '' });
    try {
      const hasBalance = Math.abs(Number(deleteUserTarget.wallet_balance || 0)) >= 0.01;
      const shouldConfirmNonZero = deleteNonZeroConfirmed || !hasBalance;
      const { data } = await client.delete(`/admin/users/${deleteUserTarget.id}`, {
        params: shouldConfirmNonZero ? { confirm_non_zero: 1 } : undefined,
      });
      setUsers((prev) => prev.filter((u) => u.id !== deleteUserTarget.id));
      setDeleteUserTarget(null);
      setBanner({
        type: 'success',
        text: data?.message || `Soft-deleted user ${deleteUserTarget.name}.`,
      });
    } catch (err) {
      if (err?.response?.data?.require_confirm) {
        setDeleteNonZeroConfirmed(true);
      }
      setBanner({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to delete user'),
      });
    } finally {
      setDeletingUser(false);
    }
  }

  return (
    <DashboardLayout
      title="Admin Console"
      subtitle="Manage margins, purchase reports, resellers, bank accounts, and analytics"
      layoutMode="b2b"
      navGroups={adminNavGroups}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      onBrandClick={() => handleTabChange('overview')}
      onWalletClick={() => handleTabChange('users')}
      onCreditClick={() => handleTabChange('purchase-dues')}
      onOpenSecurity={() => handleTabChange('security')}
      walletRefreshKey={walletRefreshKey}
      onRefresh={() => loadAll(true)}
      refreshing={refreshing}
    >
      {vendorAlerts.length > 0 && !alertsDismissed && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 flex items-start justify-between gap-3">
          <div>
            <span className="font-bold">FAILED VENDORS: </span>
            {vendorAlerts.map((a) => `${a.vendor_name} (${a.reason})`).join(' · ')}
          </div>
          <button
            type="button"
            onClick={() => setAlertsDismissed(true)}
            aria-label="Dismiss failed vendor alert"
            className="rounded px-2 py-0.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
          >
            ×
          </button>
        </div>
      )}

      {(marginDropCount > 0 || marginDropAlerts.length > 0) && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="font-bold text-amber-900">MARGIN DROP WARNING: </span>
            {marginDropAlerts.length > 0
              ? marginDropAlerts
                  .slice(0, 3)
                  .map(
                    (m) =>
                      `${m.vendor_name || `Vendor #${m.vendor_id}`} ${m.operator_code}: ${Number(
                        m.old_margin
                      ).toFixed(2)}% → ${Number(m.new_margin).toFixed(2)}%`
                  )
                  .join(' · ')
              : `${marginDropCount} vendor commission drop(s) detected.`}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleTabChange('margin-vendor')}
              className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white hover:bg-amber-700"
            >
              Inspect Margin Logs
            </button>
            <button
              type="button"
              onClick={async () => {
                await client.post('/admin/vendor-margin-logs/acknowledge', {}).catch(() => {});
                setMarginDropAlerts([]);
                setMarginDropCount(0);
                pollNavCounts();
              }}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              Acknowledge
            </button>
          </div>
        </div>
      )}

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

      {activeTab === 'overview' && (
        <AdminHomeDashboard
          refreshKey={walletRefreshKey}
          onNavigate={handleTabChange}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'users' && (() => {
        const pendingKycUsersCount = users.filter((u) => {
          const ks = String(u.kyc_status || 'PENDING').toUpperCase();
          return ks === 'PENDING' || ks === 'SUBMITTED' || ks === 'REJECTED';
        }).length;
        const activeUsersCount = users.filter(
          (u) => u.is_active && String(u.status || 'ACTIVE').toUpperCase() === 'ACTIVE'
        ).length;
        const pausedUsersCount = users.filter(
          (u) => !u.is_active && String(u.status || '').toUpperCase() !== 'PENDING_KYC'
        ).length;
        const displayedUsers = users.filter((u) => {
          const ks = String(u.kyc_status || 'PENDING').toUpperCase();
          const st = String(u.status || (u.is_active ? 'ACTIVE' : 'PAUSED')).toUpperCase();
          if (usersFilterTab === 'pending_kyc') {
            return ks === 'PENDING' || ks === 'SUBMITTED' || ks === 'REJECTED';
          }
          if (usersFilterTab === 'active') {
            return u.is_active && st === 'ACTIVE';
          }
          if (usersFilterTab === 'paused') {
            return !u.is_active && st !== 'PENDING_KYC';
          }
          return true;
        });

        return (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Users, Roles &amp; Wallet Management</h2>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'all', label: 'All Users', count: users.length },
                  { id: 'pending_kyc', label: 'Pending KYC', count: pendingKycUsersCount },
                  { id: 'active', label: 'Active', count: activeUsersCount },
                  { id: 'paused', label: 'Paused', count: pausedUsersCount },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setUsersFilterTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors ${
                      usersFilterTab === tab.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        usersFilterTab === tab.id
                          ? 'bg-white/20 text-white'
                          : tab.id === 'pending_kyc' && tab.count > 0
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleTabChange('users-roles')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Manage Roles
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingUserId(null);
                  handleTabChange('users-add');
                }}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
              >
                Add User +
              </button>
            </div>
          </div>
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading partners...</div>
          ) : displayedUsers.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No users found for this filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">ID</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Name</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Email</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">API Key</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">KYC Status</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">GST Mode</th>
                    <th className="px-4 py-3 text-center font-semibold text-slate-600">New Recharge</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">
                      Wallet Balance
                    </th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {displayedUsers.map((u) => {
                    const isNegativeBalance = Number(u.wallet_balance) < 0;
                    const kycUpper = String(u.kyc_status || 'PENDING').toUpperCase();
                    const acctUpper = String(
                      u.status || (u.is_active ? 'ACTIVE' : 'PAUSED')
                    ).toUpperCase();
                    const needsKycReview =
                      kycUpper === 'PENDING' || kycUpper === 'SUBMITTED' || kycUpper === 'REJECTED';
                    const kycBadgeClass =
                      kycUpper === 'APPROVED'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : kycUpper === 'SUBMITTED'
                        ? 'border-amber-300 bg-amber-100 text-amber-800'
                        : kycUpper === 'REJECTED'
                        ? 'border-rose-200 bg-rose-50 text-rose-700'
                        : 'border-slate-200 bg-slate-100 text-slate-700';
                    const kycLabel =
                      kycUpper === 'APPROVED'
                        ? 'Approved'
                        : kycUpper === 'SUBMITTED'
                        ? 'Submitted'
                        : kycUpper === 'REJECTED'
                        ? 'Rejected'
                        : 'Pending';

                    return (
                    <tr
                      key={u.id}
                      className={isNegativeBalance ? 'bg-rose-50/60 hover:bg-rose-50' : 'hover:bg-slate-50'}
                    >
                      <td className="px-4 py-3 text-slate-600">#{u.id}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{u.name}</td>
                      <td className="px-4 py-3 text-slate-600">{u.email || '-'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500">
                        {u.api_key ? (
                          u.api_key
                        ) : (
                          <span className="italic text-slate-400">Pending KYC</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge
                            status={
                              acctUpper === 'PENDING_KYC' && !u.is_active
                                ? 'PENDING'
                                : u.is_active
                                ? 'ACTIVE'
                                : 'PAUSED'
                            }
                          />
                          {acctUpper === 'PENDING_KYC' && !u.is_active && (
                            <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              PENDING_KYC
                            </span>
                          )}
                          {u.is_locked && (
                            <span className="inline-flex items-center rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                              LOCKED
                            </span>
                          )}
                          <span className="inline-flex items-center rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            {u.role_name || u.role || 'Retailer'}
                          </span>
                          {isNegativeBalance && (
                            <span className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                              DUES / NEGATIVE
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          title={u.kyc_rejection_reason || undefined}
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${kycBadgeClass}`}
                        >
                          {kycLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {(() => {
                          const gm = String(u.gst_mode || 'P2P').toUpperCase();
                          const gmClass =
                            gm === 'P2A'
                              ? 'border-sky-200 bg-sky-50 text-sky-700'
                              : gm === 'WITHOUT_GST'
                              ? 'border-slate-200 bg-slate-100 text-slate-700'
                              : 'border-indigo-200 bg-indigo-50 text-indigo-700';
                          return (
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${gmClass}`}
                            >
                              {gm}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(u.can_use_new_recharge)}
                          disabled={switchSavingKey === `newrec-${u.id}`}
                          onClick={() => handleToggleNewRecharge(u)}
                          title="Toggle Web/Panel New Recharge access for this user"
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-colors disabled:opacity-50 ${
                            u.can_use_new_recharge
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                          }`}
                        >
                          <span className="h-2.5 w-2.5 rounded-full bg-white" />
                          <span>{u.can_use_new_recharge ? 'On' : 'Off'}</span>
                        </button>
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-bold ${
                          isNegativeBalance ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {formatINR(u.wallet_balance)}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        {needsKycReview && (
                          <>
                            <button
                              type="button"
                              disabled={kycActionBusyId === u.id}
                              onClick={() => handleApproveUserKyc(u)}
                              className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {kycActionBusyId === u.id ? '...' : 'Approve KYC'}
                            </button>
                            {(kycUpper === 'PENDING' || kycUpper === 'SUBMITTED') && (
                              <button
                                type="button"
                                disabled={kycActionBusyId === u.id}
                                onClick={() => openRejectUserKycModal(u)}
                                className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                              >
                                Reject KYC
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUserId(u.id);
                            handleTabChange('users-edit');
                          }}
                          className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          Edit
                        </button>
                        {(u.two_factor_enabled || u.email_otp_enabled) && (
                          <button
                            type="button"
                            disabled={switchSavingKey === `reset2fa-${u.id}`}
                            onClick={() => handleResetUser2FA(u)}
                            className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            Reset 2FA
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={switchSavingKey === `user-${u.id}`}
                          onClick={() => handleToggleUserStatus(u)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold border disabled:opacity-50 ${
                            u.is_active
                              ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {u.is_active ? 'Pause User' : 'Activate User'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setWalletModalUser(u);
                            setWalletType('CREDIT');
                            setWalletAmount('');
                            setWalletRemark('');
                          }}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          Add / Deduct Wallet
                        </button>
                        <button
                          type="button"
                          disabled={
                            String(u.role_name || u.role || '').toLowerCase() === 'superadmin' ||
                            (String(u.role_name || u.role || '').toLowerCase() === 'admin' &&
                              String(u.role || '').toUpperCase() === 'ADMIN')
                          }
                          onClick={() => openDeleteUserModal(u)}
                          title={
                            String(u.role_name || u.role || '').toLowerCase() === 'superadmin' ||
                            (String(u.role_name || u.role || '').toLowerCase() === 'admin' &&
                              String(u.role || '').toUpperCase() === 'ADMIN')
                              ? 'SuperAdmin / Admin accounts cannot be deleted'
                              : 'Soft-delete user (preserves recharge & ledger history)'
                          }
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        );
      })()}

      {activeTab === 'resellers-manage' && (
        <div className="space-y-6">
          <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Add New User / Partner Account</h2>
            <form
              onSubmit={handleCreateRetailer}
              className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Name *
                </label>
                <input
                  type="text"
                  required
                  value={newRetailer.name}
                  onChange={(e) => setNewRetailer((r) => ({ ...r, name: e.target.value }))}
                  placeholder="Sharma Telecom"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={newRetailer.email}
                  onChange={(e) => setNewRetailer((r) => ({ ...r, email: e.target.value }))}
                  placeholder="partner@example.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Phone</label>
                <input
                  type="text"
                  value={newRetailer.phone}
                  onChange={(e) => setNewRetailer((r) => ({ ...r, phone: e.target.value }))}
                  placeholder="9876543210"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Role *</label>
                <select
                  value={newRetailer.role_id || newRetailer.role_name}
                  onChange={(e) => {
                    const picked = roles.find((rl) => String(rl.id) === e.target.value);
                    setNewRetailer((r) => ({
                      ...r,
                      role_id: picked ? String(picked.id) : '',
                      role_name: picked ? picked.name : e.target.value,
                    }));
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {(roles.length > 0
                    ? roles
                    : [
                        { id: 'Retailer', name: 'Retailer' },
                        { id: 'ApiUser', name: 'ApiUser' },
                        { id: 'Admin', name: 'Admin' },
                        { id: 'Employee', name: 'Employee' },
                        { id: 'TEST API', name: 'TEST API' },
                        { id: 'SuperAdmin', name: 'SuperAdmin' },
                      ]
                  ).map((rl) => (
                    <option key={rl.id} value={String(rl.id)}>
                      {rl.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Password (min 6) *
                </label>
                <input
                  type="password"
                  minLength={6}
                  required
                  value={newRetailer.password}
                  onChange={(e) => setNewRetailer((r) => ({ ...r, password: e.target.value }))}
                  placeholder="Partner@123"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={creatingRetailer}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {creatingRetailer ? 'Creating...' : '+ Add User'}
              </button>
            </form>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">Manage Partners</h2>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditingUserId(null);
                    handleTabChange('users-add');
                  }}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                >
                  Open Full Onboarding Form +
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('users')}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  Open Users & Wallet →
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">ID</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Name</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Email</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Balance</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-600">#{u.id}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{u.name}</td>
                      <td className="px-4 py-3 text-slate-600">{u.email || '-'}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={u.is_active ? 'ACTIVE' : 'PAUSED'} />
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-slate-900">
                        {formatINR(u.wallet_balance)}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUserId(u.id);
                            handleTabChange('users-edit');
                          }}
                          className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleUserStatus(u)}
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {u.is_active ? 'Pause' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setWalletModalUser(u);
                            setWalletType('CREDIT');
                            setWalletAmount('');
                            setWalletRemark('');
                          }}
                          className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          Wallet
                        </button>
                        <button
                          type="button"
                          disabled={String(u.role || '').toUpperCase() === 'ADMIN'}
                          onClick={() => openDeleteUserModal(u)}
                          title={
                            String(u.role || '').toUpperCase() === 'ADMIN'
                              ? 'Admin accounts cannot be deleted'
                              : 'Soft-delete user'
                          }
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {(activeTab === 'users-add' || activeTab === 'users-edit') && (
        <AdminUserFormPage
          userId={activeTab === 'users-edit' ? editingUserId : null}
          vendors={vendors}
          roles={roles}
          packages={packages}
          onCancel={() => {
            setEditingUserId(null);
            handleTabChange('users');
          }}
          onSaved={async () => {
            setEditingUserId(null);
            handleTabChange('users');
            await loadAll(true);
          }}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'users-roles' && (
        <AdminRolesSection
          onRolesChanged={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-search-number' && (
        <AdminSearchTransactionSection onDataUpdated={() => loadAll(true)} onBanner={setBanner} />
      )}

      {activeTab === 'purchase-recharge-report' && (
        <AdminRechargeReportSection
          title="Recharge Report"
          users={users}
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-new-recharge' && (
        <AdminRechargeReportSection
          title="New-Recharge Report (Today)"
          presetToday
          users={users}
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-user-txn' && (
        <AdminUserTxnReportSection users={users} onBanner={setBanner} />
      )}

      {activeTab === 'purchase-activity-log' && <AdminActivityLogSection onBanner={setBanner} />}

      {activeTab === 'purchase-pending' && (
        <AdminRechargeReportSection
          title="Pending Recharge"
          presetStatus="PENDING"
          users={users}
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-processing' && (
        <AdminRechargeReportSection
          title="Processing Recharge (PROCESSING)"
          presetStatus="PROCESSING"
          users={users}
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-complaints' && (
        <AdminReportsSection
          disputeOnly
          users={users}
          vendors={vendors}
          pendingComplaintCount={pendingComplaintCount}
          refreshKey={walletRefreshKey}
          onPendingCountChange={setPendingComplaintCount}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-commission' && <AdminMarginsSection onBanner={setBanner} />}

      {activeTab === 'purchase-dues' && (
        <AdminUserDuesSection
          users={users}
          onWalletUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-live-report' && (
        <AdminRechargeReportSection
          title="Live RechargeReport"
          users={users}
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-queue-processing' && (
        <AdminRechargeProcessingSection
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'report-operator-pnl' && (
        <AdminOperatorPnlReportSection onBanner={setBanner} />
      )}

      {activeTab === 'report-retailer-sales' && (
        <AdminRetailerSalesReportSection onBanner={setBanner} />
      )}

      {activeTab === 'report-vendor-summary' && (
        <AdminVendorSummaryReportSection onBanner={setBanner} />
      )}

      {activeTab === 'report-master-daybook' && (
        <AdminMasterDayBookSection onBanner={setBanner} />
      )}

      {activeTab === 'report-master-transactions' && (
        <AdminMasterTransactionsReportSection
          users={users}
          vendors={vendors}
          initialTxnId={inspectAuditTxnId}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'ai-audit' && (
        <AdminAiAuditSection
          onInspectTxn={(txnId) => {
            setInspectAuditTxnId(txnId || '');
            handleTabChange('report-master-transactions');
          }}
          onHighRiskCountChange={setHighRiskAuditCount}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-refunds' && (
        <AdminRefundsSection onDataUpdated={() => loadAll(true)} onBanner={setBanner} />
      )}

      {activeTab === 'purchase-dth' && (
        <AdminDthDisputeSection
          onPendingCountChange={setPendingComplaintCount}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'purchase-req-margin' && <AdminRequiredMarginSection onBanner={setBanner} />}

      {activeTab === 'stocks-live' && <LiveStockSection isAdmin onBanner={setBanner} />}

      {activeTab === 'margins' && <AdminMarginsSection onBanner={setBanner} />}

      {activeTab === 'account-banks' && (
        <AdminFundsSection
          forcedSubTab="banks"
          onPendingCountChange={setPendingFundCount}
          onWalletUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'account-funds' && (
        <AdminFundsSection
          forcedSubTab="requests"
          onPendingCountChange={setPendingFundCount}
          onWalletUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'account-van' && (
        <AdminFundsSection
          forcedSubTab="van"
          onPendingCountChange={setPendingFundCount}
          onWalletUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'bank-ledger' && (
        <AdminFundsSection
          forcedSubTab="ledger"
          onPendingCountChange={setPendingFundCount}
          onWalletUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'daybook' && <AdminDaybookSection onBanner={setBanner} />}

      {activeTab === 'daybook-operator' && (
        <AdminDayBookSection mode="operator" users={users} vendors={vendors} onBanner={setBanner} />
      )}
      {activeTab === 'daybook-circle' && (
        <AdminDayBookSection mode="circle" users={users} vendors={vendors} onBanner={setBanner} />
      )}
      {activeTab === 'daybook-user' && (
        <AdminDayBookSection mode="user" users={users} vendors={vendors} onBanner={setBanner} />
      )}
      {activeTab === 'daybook-vendor' && (
        <AdminDayBookSection mode="vendor" users={users} vendors={vendors} onBanner={setBanner} />
      )}
      {activeTab === 'daybook-wallet-request' && (
        <AdminFundsSection
          forcedSubTab="requests"
          onPendingCountChange={(cnt) => {
            setPendingFundCount(cnt);
            setDaybookPendingCount(cnt);
          }}
          onWalletUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}
      {activeTab === 'daybook-vendor-opwise' && (
        <AdminDayBookSection
          mode="vendor-opwise"
          users={users}
          vendors={vendors}
          onBanner={setBanner}
        />
      )}
      {activeTab === 'daybook-user-opwise' && (
        <AdminDayBookSection
          mode="user-opwise"
          users={users}
          vendors={vendors}
          onBanner={setBanner}
        />
      )}
      {activeTab === 'daybook-user-datewise' && (
        <AdminDayBookSection
          mode="user-datewise"
          users={users}
          vendors={vendors}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'profit' && <AdminProfitRoiSection onBanner={setBanner} />}

      {activeTab === 'margin-user' && <AdminMarginsSection onBanner={setBanner} />}

      {activeTab === 'margin-company-balance' && (
        <AdminMarginCompanyBalanceSection onBanner={setBanner} />
      )}

      {activeTab === 'margin-vendor' && <AdminMarginVendorSection onBanner={setBanner} />}

      {activeTab === 'margin-profit-all' && <AdminProfitRoiSection onBanner={setBanner} />}

      {activeTab === 'margin-profit-vendor' && (
        <AdminProfitBreakdownSection mode="vendor" onBanner={setBanner} />
      )}

      {activeTab === 'margin-profit-operator' && (
        <AdminProfitBreakdownSection mode="operator" onBanner={setBanner} />
      )}

      {activeTab === 'margin-recharge-comm-opwise' && (
        <AdminProfitBreakdownSection mode="recharge-comm" onBanner={setBanner} />
      )}

      {activeTab === 'margin-diff' && <AdminMarginDiffSection onBanner={setBanner} />}

      {activeTab === 'whatsapp' && <AdminWhatsAppSettingsSection onBanner={setBanner} />}

      {activeTab === 'security' && <TwoFactorSettingsSection onBanner={setBanner} />}

      {activeTab === 'setting-profile' && <AdminSettingProfileSection onBanner={setBanner} />}

      {activeTab === 'setting-sms-api' && <AdminSettingSmsApiSection onBanner={setBanner} />}

      {activeTab === 'setting-email-api' && <AdminSettingEmailApiSection onBanner={setBanner} />}

      {activeTab === 'setting-invoices' && (
        <AdminSettingInvoicesSection users={users} onBanner={setBanner} />
      )}

      {activeTab === 'setting-service-check' && (
        <AdminSettingServiceCheckSection onBanner={setBanner} />
      )}

      {activeTab === 'setting-sms-list' && <AdminSettingSmsLogsSection onBanner={setBanner} />}

      {activeTab === 'switch-operator-circle' && (
        <AdminSwitchOperatorCircleSection
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'switch-common' && (
        <AdminSwitchCommonSection
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'common-route-setting' && (
        <AdminCommonRouteSettingSection
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'switch-replace' && (
        <AdminSwitchReplaceSection
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'switch-blocks' && (
        <AdminSwitchBlocksSection users={users} vendors={vendors} onBanner={setBanner} />
      )}

      {activeTab === 'switch-stop-messages' && (
        <AdminSwitchStopMessagesSection vendors={vendors} onBanner={setBanner} />
      )}

      {activeTab === 'switch-backup-routes' && (
        <AdminSwitchBackupRoutesSection vendors={vendors} onBanner={setBanner} />
      )}

      {(activeTab === 'vendors-add' || activeTab === 'vendors-edit') && (
        <AdminVendorFormPage
          editingVendorId={activeTab === 'vendors-edit' ? editingVendorId : null}
          vendorForm={vendorForm}
          setVendorForm={setVendorForm}
          saving={vendorSaving}
          onSubmit={handleVendorSubmit}
          onCancel={() => {
            setEditingVendorId(null);
            handleTabChange('vendors');
          }}
        />
      )}

      {activeTab === 'vendors' && (
        <AdminVendorListSection
          vendors={vendors}
          loading={loading}
          onAddVendor={openCreateVendor}
          onEditVendor={openEditVendor}
          onOpenVendorMargins={() => handleTabChange('vendors-pack-comm')}
          onOpenVendorOpcodes={(v) => {
            setSelectedOpcodeVendorId(v?.id || null);
            handleTabChange('vendors-opcodes');
          }}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'vendors-opcodes' && (
        <AdminVendorOpcodesSection
          vendors={vendors}
          initialVendorId={selectedOpcodeVendorId}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'vendors-txn' && (
        <AdminVendorTransactionsSection
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'vendors-req-res' && (
        <AdminVendorReportsSection
          mode="req-res"
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'vendors-due' && (
        <AdminVendorReportsSection
          mode="due"
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'vendors-low-bal' && (
        <AdminVendorReportsSection
          mode="low-bal"
          vendors={vendors}
          onDataUpdated={() => loadAll(true)}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'vendors-pack-comm' && <AdminMarginVendorSection onBanner={setBanner} />}

      {activeTab === 'resellers-api-users' && (
        <AdminApiUsersSection vendors={vendors} onBanner={setBanner} />
      )}

      {activeTab === 'users-kyc' && <AdminKycRequestsSection onBanner={setBanner} />}

      {activeTab === 'switches' && (
        <AdminSwitchesSection
          globalRechargeEnabled={globalRechargeEnabled}
          operatorSwitches={operatorSwitches}
          vendors={vendors}
          loadingSwitches={loading}
          onGlobalChanged={setGlobalRechargeEnabled}
          onOperatorChanged={(updatedOp) =>
            setOperatorSwitches((prev) =>
              prev.map((op) =>
                op.operator_code === updatedOp.operator_code ? updatedOp : op
              )
            )
          }
          onBanner={setBanner}
        />
      )}

      {activeTab === 'invoices' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900 mb-3">
                Generate Monthly Invoice (Single Partner)
              </h2>
              <form
                onSubmit={handleGenerateInvoice}
                className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Partner</label>
                  <select
                    required
                    value={invoiceUserId}
                    onChange={(e) => setInvoiceUserId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        #{u.id} - {u.name} {u.email ? `(${u.email})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Billing Month
                  </label>
                  <input
                    type="month"
                    required
                    value={invoiceMonth}
                    onChange={(e) => setInvoiceMonth(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <button
                    type="submit"
                    disabled={generatingInvoice || !invoiceUserId}
                    className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {generatingInvoice ? 'Generating...' : 'Generate Invoice'}
                  </button>
                </div>
              </form>
            </div>

            <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900 mb-1">
                Auto-Generate Monthly Invoices (All Users)
              </h2>
              <p className="text-xs text-slate-500 mb-3">
                Summarizes approved wallet/fund loads per partner and locks their GST mode (P2P / WITHOUT_GST).
              </p>
              <form
                onSubmit={handleGenerateMonthlyInvoicesBatch}
                className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Target Month
                  </label>
                  <input
                    type="month"
                    required
                    value={batchInvoiceMonth}
                    onChange={(e) => setBatchInvoiceMonth(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <button
                    type="submit"
                    disabled={generatingBatchInvoices || !batchInvoiceMonth}
                    className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {generatingBatchInvoices ? 'Generating...' : 'Generate Invoices'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">All GST Invoices</h2>
            </div>
            <div className="p-2">
              <InvoicesTable invoices={invoices} showUser loading={loading} />
            </div>
          </div>
        </div>
      )}

      {activeTab === 'admin-docs' && (
        <RetailerApiDocsSection apiKey={user?.api_key} onBanner={setBanner} />
      )}

      {walletModalUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-900">
              Update Wallet — {walletModalUser.name}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Current balance: {formatINR(walletModalUser.wallet_balance)}
            </p>
            <form onSubmit={handleWalletSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Action</label>
                <select
                  value={walletType}
                  onChange={(e) => setWalletType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="CREDIT">CREDIT (Add Funds)</option>
                  <option value="DEBIT">DEBIT (Deduct Funds)</option>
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
                  value={walletAmount}
                  onChange={(e) => setWalletAmount(e.target.value)}
                  placeholder="500"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Remark / UTR
                </label>
                <input
                  type="text"
                  value={walletRemark}
                  onChange={(e) => setWalletRemark(e.target.value)}
                  placeholder="Cash deposit / UTR / Adjustment note"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWalletModalUser(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={walletSaving}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {walletSaving ? 'Saving...' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AdminUserEditModal
        userId={editUserModalId}
        vendors={vendors}
        roles={roles}
        packages={packages}
        onClose={() => setEditUserModalId(null)}
        onSaved={() => loadAll(true)}
        onBanner={setBanner}
      />

      {addUserModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">Add New User</h3>
              <button
                type="button"
                onClick={() => setAddUserModalOpen(false)}
                className="rounded px-2 py-0.5 text-sm font-bold text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleCreateRetailer} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Name *</label>
                  <input
                    type="text"
                    required
                    value={newRetailer.name}
                    onChange={(e) => setNewRetailer((r) => ({ ...r, name: e.target.value }))}
                    placeholder="Full Name / Shop"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
                  <input
                    type="email"
                    required
                    value={newRetailer.email}
                    onChange={(e) => setNewRetailer((r) => ({ ...r, email: e.target.value }))}
                    placeholder="user@example.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={newRetailer.phone}
                    onChange={(e) => setNewRetailer((r) => ({ ...r, phone: e.target.value }))}
                    placeholder="9876543210"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role *</label>
                  <select
                    value={newRetailer.role_id || newRetailer.role_name}
                    onChange={(e) => {
                      const picked = roles.find((rl) => String(rl.id) === e.target.value);
                      setNewRetailer((r) => ({
                        ...r,
                        role_id: picked ? String(picked.id) : '',
                        role_name: picked ? picked.name : e.target.value,
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {(roles.length > 0
                      ? roles
                      : [
                          { id: 'Retailer', name: 'Retailer' },
                          { id: 'ApiUser', name: 'ApiUser' },
                          { id: 'Admin', name: 'Admin' },
                          { id: 'Employee', name: 'Employee' },
                          { id: 'TEST API', name: 'TEST API' },
                          { id: 'SuperAdmin', name: 'SuperAdmin' },
                        ]
                    ).map((rl) => (
                      <option key={rl.id} value={String(rl.id)}>
                        {rl.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password (min 6) *
                </label>
                <input
                  type="password"
                  minLength={6}
                  required
                  value={newRetailer.password}
                  onChange={(e) => setNewRetailer((r) => ({ ...r, password: e.target.value }))}
                  placeholder="StrongPass@123"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddUserModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingRetailer}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {creatingRetailer ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {rejectKycTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <form
            onSubmit={handleConfirmRejectUserKyc}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200 space-y-4"
          >
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                Reject KYC — {rejectKycTarget.name} (#{rejectKycTarget.id})
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Provide a reason so the partner can correct and re-submit their KYC documents.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Rejection Reason <span className="text-rose-600">*</span>
              </label>
              <textarea
                rows={3}
                required
                value={rejectKycReason}
                onChange={(e) => setRejectKycReason(e.target.value)}
                placeholder="e.g., PAN card image blurry or Aadhaar mismatch"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-rose-500 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectKycTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={kycActionBusyId === rejectKycTarget.id}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {kycActionBusyId === rejectKycTarget.id ? 'Rejecting...' : 'Reject KYC'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteUserTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-900">
              Confirm Delete User #{deleteUserTarget.id}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Are you sure you want to soft-delete <strong>{deleteUserTarget.name}</strong> (
              {deleteUserTarget.email || deleteUserTarget.role})?
            </p>
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1">
              <p>
                Soft-delete sets <code className="font-mono font-bold">is_deleted = 1</code> and{' '}
                <code className="font-mono font-bold">is_active = 0</code> so past recharge reports
                and wallet ledger history remain intact.
              </p>
              {Math.abs(Number(deleteUserTarget.wallet_balance || 0)) >= 0.01 && (
                <p className="font-bold text-rose-700">
                  Warning: This user currently holds a wallet balance of{' '}
                  {formatINR(deleteUserTarget.wallet_balance)}.
                </p>
              )}
            </div>
            {Math.abs(Number(deleteUserTarget.wallet_balance || 0)) >= 0.01 && (
              <label className="mt-3 flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteNonZeroConfirmed}
                  onChange={(e) => setDeleteNonZeroConfirmed(e.target.checked)}
                  className="rounded border-slate-300 text-rose-600"
                />
                <span>Confirm soft-delete despite non-zero wallet balance</span>
              </label>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteUserTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  deletingUser ||
                  (Math.abs(Number(deleteUserTarget.wallet_balance || 0)) >= 0.01 &&
                    !deleteNonZeroConfirmed)
                }
                onClick={handleConfirmDeleteUser}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deletingUser ? 'Deleting...' : 'Confirm Soft Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <AdminAiChatbox
        alertBadgeCount={
          highRiskAuditCount +
          pendingRechargeCount +
          processingCount +
          pendingComplaintCount +
          pendingFundCount
        }
      />
    </DashboardLayout>
  );
}
