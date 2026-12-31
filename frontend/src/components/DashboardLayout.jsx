import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import { getSocket } from '../socket';
import AutoRefreshControl from './AutoRefreshControl';
import AppFooter from './AppFooter';
import { formatINR } from '../utils/formatters';

function NavIcon({ name }) {
  const cls = 'h-5 w-5 text-white';
  switch (name) {
    case 'home':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6h-6v6H4a1 1 0 01-1-1v-9.5z"
          />
        </svg>
      );
    case 'users':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M17 20h5v-2a4 4 0 00-4-4h-1m-4 6H2v-2a4 4 0 014-4h6a4 4 0 014 4v2zM13 7a4 4 0 11-8 0 4 4 0 018 0zm6 2a3 3 0 11-6 0 3 3 0 016 0z"
          />
        </svg>
      );
    case 'vendors':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3 7l1.5-3h15L21 7m-18 0v11a2 2 0 002 2h14a2 2 0 002-2V7M3 7h18m-9 4v5m-3-2.5h6"
          />
        </svg>
      );
    case 'reports':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M9 17v-6m4 6V7m4 10v-3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
          />
        </svg>
      );
    case 'switch':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8 7h12m0 0l-3-3m3 3l-3 3M16 17H4m0 0l3-3m-3 3l3 3"
          />
        </svg>
      );
    case 'setting':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M10.325 4.317a1 1 0 011.35-.936 1.724 1.724 0 002.573 1.066 1 1 0 011.49.86 1.724 1.724 0 002.075 1.98 1 1 0 01.76 1.547 1.724 1.724 0 001.066 2.573 1 1 0 01-.936 1.35 1.724 1.724 0 00-1.066 2.573 1 1 0 01-1.547.76 1.724 1.724 0 00-2.573 1.066 1 1 0 01-1.35.936 1.724 1.724 0 00-2.573-1.066 1 1 0 01-1.49-.86 1.724 1.724 0 00-2.075-1.98 1 1 0 01-.76-1.547 1.724 1.724 0 00-1.066-2.573 1 1 0 01.936-1.35 1.724 1.724 0 001.066-2.573 1 1 0 011.547-.76 1.724 1.724 0 002.573-1.066z"
          />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case 'daybook':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
          />
        </svg>
      );
    case 'bank':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3 10h18M4 10V7l8-4 8 4v3M6 10v8m4-8v8m4-8v8m4-8v8M3 20h18"
          />
        </svg>
      );
    case 'data':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <ellipse cx="12" cy="6" rx="7" ry="3" />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M5 6v6c0 1.657 3.134 3 7 3s7-1.343 7-3V6m-14 6v6c0 1.657 3.134 3 7 3s7-1.343 7-3v-6"
          />
        </svg>
      );
    case 'margin':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M9 14l6-6m-5.5.5h.01M14.5 14.5h.01M4 6a2 2 0 012-2h12a2 2 0 012 2v12a2 2 0 01-2 2H6a2 2 0 01-2-2V6z"
          />
        </svg>
      );
    case 'docs':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M7 4h7l5 5v11a1 1 0 01-1 1H7a1 1 0 01-1-1V5a1 1 0 011-1zm7 0v5h5M9 13h6m-6 4h4"
          />
        </svg>
      );
    case 'ai':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 3l7 4v5c0 4.5-3 8.4-7 9.5-4-1.1-7-5-7-9.5V7l7-4zm0 6v4m0 4h.01"
          />
        </svg>
      );
    case 'search':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z"
          />
        </svg>
      );
    case 'recharge':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M13 10V3L4 14h7v7l9-11h-7z"
          />
        </svg>
      );
    default:
      return null;
  }
}

export default function DashboardLayout({
  title,
  subtitle,
  tabs = [],
  navGroups = null,
  activeTab,
  onTabChange,
  onBrandClick,
  onWalletClick,
  onCreditClick,
  onOpenSecurity,
  walletRefreshKey = 0,
  refreshing = false,
  layoutMode = 'standard',
  children,
}) {
  const { user, logout, logoutAllDevices, refreshUser } = useAuth();
  const { refreshEvent, triggerManualRefresh } = useAutoRefresh();
  const navigate = useNavigate();

  const [openMenuId, setOpenMenuId] = useState(null);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [walletSummary, setWalletSummary] = useState(null);
  const [walletRefreshing, setWalletRefreshing] = useState(false);
  const navRef = useRef(null);
  const profileRef = useRef(null);

  const isAdmin = user?.role === 'ADMIN';
  const isB2bHeader = layoutMode === 'b2b';

  const handleLogoutClick = useCallback(() => {
    setOpenMenuId(null);
    setProfileMenuOpen(false);
    logout();
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  const handleLogoutAllClick = useCallback(async () => {
    setOpenMenuId(null);
    setProfileMenuOpen(false);
    await logoutAllDevices();
    navigate('/login', { replace: true });
  }, [logoutAllDevices, navigate]);

  const fetchWalletSummary = useCallback(
    async (manual = false) => {
      if (!user) return;
      if (manual) setWalletRefreshing(true);
      try {
        if (isAdmin) {
          const { data } = await client.get('/admin/wallet-summary');
          setWalletSummary({
            wallet: Number(data.total_retailer_wallet || 0),
            credit: Number(data.total_credit_dues || 0),
            adminOwn: Number(data.admin_wallet_balance || 0),
          });
        } else {
          const { data } = await client.get('/retailer/wallet-summary');
          const bal = Number(data.wallet_balance || 0);
          const creditOrDues =
            Number(data.credit_dues || 0) > 0
              ? Number(data.credit_dues || 0)
              : Number(data.credit_limit || 0);
          setWalletSummary({
            wallet: bal,
            credit: creditOrDues,
            dues: Number(data.credit_dues || 0),
          });
          if (manual) {
            refreshUser?.().catch(() => {});
          }
        }
      } catch {
        // Keep last known balance on transient fetch error
      } finally {
        if (manual) setWalletRefreshing(false);
      }
    },
    [user, isAdmin, refreshUser]
  );

  useEffect(() => {
    fetchWalletSummary(false);
  }, [fetchWalletSummary, walletRefreshKey]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      fetchWalletSummary(refreshEvent.manual);
    }
  }, [refreshEvent, fetchWalletSummary]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock || !user) return undefined;

    const handleWalletEvent = (payload) => {
      if (!isAdmin && payload?.wallet_balance !== undefined && payload?.wallet_balance !== null) {
        setWalletSummary((prev) => ({
          ...(prev || { credit: 0 }),
          wallet: Number(payload.wallet_balance),
        }));
      } else {
        fetchWalletSummary(false);
      }
    };

    sock.on('wallet:updated', handleWalletEvent);
    sock.on('recharge:updated', handleWalletEvent);

    return () => {
      sock.off('wallet:updated', handleWalletEvent);
      sock.off('recharge:updated', handleWalletEvent);
    };
  }, [user, isAdmin, fetchWalletSummary]);

  useEffect(() => {
    function handleOutsideClick(e) {
      if (navRef.current && !navRef.current.contains(e.target)) {
        setOpenMenuId(null);
      }
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setProfileMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const topItems =
    navGroups && navGroups.length > 0
      ? navGroups
      : tabs.map((t) => ({ id: t.id, label: t.label, badge: t.badge }));

  function findActivePageTitle() {
    for (const group of topItems) {
      if (group.id === activeTab && !group.items) {
        return group.label;
      }
      if (group.items) {
        const match = group.items.find((sub) => sub.id === activeTab);
        if (match) return `${group.label} · ${match.label}`;
      }
    }
    const flatMatch = tabs.find((t) => t.id === activeTab);
    return flatMatch?.label || title || 'Dashboard';
  }

  const walletDisplayValue =
    walletSummary !== null ? walletSummary.wallet : Number(user?.wallet_balance ?? 0);
  const creditDisplayValue = walletSummary !== null ? walletSummary.credit : 0;
  const walletIsNegative = walletDisplayValue < 0;
  const hasCreditOrDues = creditDisplayValue > 0;

  function openAnchoredMenu(groupId, targetEl) {
    if (!targetEl) return;
    const rect = targetEl.getBoundingClientRect();
    const dropdownWidth = 240;
    const clampedLeft = Math.max(8, Math.min(rect.left, window.innerWidth - dropdownWidth - 8));
    setMenuPosition({
      top: rect.bottom + 4,
      left: clampedLeft,
    });
    setOpenMenuId(groupId);
    setProfileMenuOpen(false);
  }

  const activeDropdownGroup =
    isB2bHeader && openMenuId ? topItems.find((g) => g.id === openMenuId && g.items?.length) : null;

  function renderWalletBadges(compact = false) {
    const showCreditPill = isAdmin || hasCreditOrDues;
    return (
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            setOpenMenuId(null);
            onWalletClick?.();
          }}
          title={
            isAdmin
              ? `Total Partner Wallet${
                  walletSummary?.adminOwn !== undefined
                    ? ` (Admin Own: ${formatINR(walletSummary.adminOwn)})`
                    : ''
                } — Click to open Users & Wallet`
              : 'Live Wallet Balance — Click to open Add Money / Fund Request'
          }
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
            walletIsNegative
              ? 'border-rose-500/60 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
              : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
          }`}
        >
          <span className="text-[11px] font-medium opacity-90">
            {compact ? 'Bal:' : 'Wallet:'}
          </span>
          <span className="font-mono font-bold">{formatINR(walletDisplayValue)}</span>
        </button>

        {showCreditPill && (
          <button
            type="button"
            onClick={() => {
              setOpenMenuId(null);
              onCreditClick?.();
            }}
            title={
              isAdmin
                ? 'Total Partner Credit / Negative Dues — Click to inspect Dues'
                : 'Credit / Negative Dues — Click to open Add Money'
            }
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
              hasCreditOrDues
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <span className="text-[10px] uppercase tracking-wide opacity-85">
              {compact ? 'Dues:' : 'Dues:'}
            </span>
            <span className="font-mono font-bold">{formatINR(creditDisplayValue)}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            triggerManualRefresh();
          }}
          disabled={walletRefreshing || refreshing}
          aria-label="Refresh wallet balance"
          title="Refresh balance and live data"
          className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <svg
            className={`h-3.5 w-3.5 ${walletRefreshing || refreshing ? 'animate-spin' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
            />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      {isB2bHeader ? (
        <div ref={navRef} className="sticky top-0 z-40 shadow-md">
          {/* Row 1: Top Utility Strip (White / Light Background) */}
          <div className="bg-white border-b border-slate-200 text-slate-900">
            <div className="w-full px-4 sm:px-6 min-h-[64px] py-2.5 flex flex-wrap items-center justify-between gap-3">
              {/* Brand */}
              <button
                type="button"
                onClick={() => {
                  setOpenMenuId(null);
                  setProfileMenuOpen(false);
                  onBrandClick?.();
                }}
                className="flex items-center gap-2.5 text-left shrink-0 group focus:outline-none"
              >
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#1d4ed8] text-white font-black text-sm shadow-sm group-hover:bg-[#1e40af]">
                  RS
                </span>
                <div>
                  <div className="text-base font-extrabold tracking-tight text-slate-900 group-hover:text-[#1d4ed8]">
                    Recharge Station
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 leading-none">
                    {title}
                  </div>
                </div>
              </button>

              {/* Right Utilities */}
              <div className="flex items-center gap-3 sm:gap-5 flex-wrap justify-end">
                <AutoRefreshControl
                  variant="light"
                  compact
                  showManualButton
                  refreshing={refreshing || walletRefreshing}
                />

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuId(null);
                    onWalletClick?.();
                  }}
                  title={
                    isAdmin
                      ? 'Total Partner Wallet — Click to open Users & Wallet'
                      : 'My Live Wallet Balance — Click to open Add Money'
                  }
                  className="text-right px-2 py-0.5 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <div className="text-[10px] italic font-semibold text-slate-500 leading-tight">
                    Wallet
                  </div>
                  <div
                    className={`font-mono text-sm font-extrabold leading-tight ${
                      walletIsNegative ? 'text-rose-600' : 'text-emerald-600'
                    }`}
                  >
                    {formatINR(walletDisplayValue)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuId(null);
                    onCreditClick?.();
                  }}
                  title={
                    isAdmin
                      ? 'Total Partner Credit / Dues — Click to inspect Dues'
                      : 'My Credit / Negative Dues — Click to open Add Money'
                  }
                  className="text-right px-2 py-0.5 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <div className="text-[10px] italic font-semibold text-slate-500 leading-tight">
                    Credits
                  </div>
                  <div
                    className={`font-mono text-sm font-extrabold leading-tight ${
                      hasCreditOrDues ? 'text-amber-600' : 'text-emerald-600'
                    }`}
                  >
                    {formatINR(creditDisplayValue)}
                  </div>
                </button>

                {/* Profile Dropdown */}
                <div ref={profileRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId(null);
                      setProfileMenuOpen((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap"
                  >
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-white uppercase">
                      {(user?.name || (isAdmin ? 'A' : 'P')).slice(0, 1)}
                    </span>
                    <span className="max-w-[160px] truncate">
                      {user?.company_name || user?.name || (isAdmin ? 'Admin' : 'Partner')}
                    </span>
                    <span className="text-[10px] text-slate-500">▾</span>
                  </button>

                  {profileMenuOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-56 rounded-xl bg-white py-1.5 shadow-xl border border-slate-200 text-slate-800 z-50">
                      <div className="px-4 py-2 border-b border-slate-100">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {user?.name || (isAdmin ? 'Admin' : 'Partner')}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {user?.email || (isAdmin ? 'Administrator' : 'Partner Account')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          if (onOpenSecurity) {
                            onOpenSecurity();
                          } else {
                            onTabChange('security');
                          }
                        }}
                        className="w-full px-4 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                      >
                        Profile / Security (2FA)
                      </button>
                      <button
                        type="button"
                        onClick={handleLogoutAllClick}
                        className="w-full px-4 py-2 text-left text-xs font-semibold text-amber-700 hover:bg-amber-50"
                      >
                        Logout All Devices
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        onClick={handleLogoutClick}
                        className="w-full px-4 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-2"
                      >
                        <svg
                          className="h-3.5 w-3.5 text-rose-600 shrink-0"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                          />
                        </svg>
                        <span>Logout</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Solid Blue Bar (#1d4ed8) with Centered White Icons & Floating Yellow Badges */}
          <nav className="bg-[#1d4ed8] text-white border-b border-[#1e40af]">
            <div className="w-full px-4 sm:px-6 overflow-x-auto no-scrollbar">
              <div className="flex items-stretch justify-between min-w-max gap-0.5 sm:gap-1 py-1">
                {topItems.map((group) => {
                  const hasDropdown = Array.isArray(group.items) && group.items.length > 0;
                  const isGroupActive = hasDropdown
                    ? group.items.some((sub) => sub.id === activeTab)
                    : group.id === activeTab;
                  const isOpen = openMenuId === group.id;

                  const groupBadges = Array.isArray(group.badges)
                    ? group.badges
                    : group.alwaysShowBadge || Number(group.badge) > 0
                    ? [Number(group.badge || 0)]
                    : [];

                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={(e) => {
                        if (hasDropdown) {
                          if (isOpen) {
                            setOpenMenuId(null);
                          } else {
                            openAnchoredMenu(group.id, e.currentTarget);
                          }
                        } else if (group.onClick) {
                          setOpenMenuId(null);
                          group.onClick();
                        } else {
                          setOpenMenuId(null);
                          onTabChange(group.id);
                        }
                      }}
                      className={`group relative flex flex-col items-center justify-center rounded-lg px-3 sm:px-3.5 py-2 transition-colors whitespace-nowrap shrink-0 ${
                        isGroupActive || isOpen
                          ? 'bg-white/20 text-white shadow-inner'
                          : 'text-white hover:bg-white/10'
                      }`}
                    >
                      <div className="relative flex items-center justify-center h-6 w-8">
                        <NavIcon name={group.icon} />
                        {groupBadges.length > 0 && (
                          <div className="absolute -top-2 -right-3 flex items-center gap-0.5">
                            {groupBadges.map((countVal, idx) => {
                              const numVal = Number(countVal || 0);
                              return (
                                <span
                                  key={`${group.id}-b-${idx}`}
                                  className={`inline-flex min-w-[17px] h-[17px] items-center justify-center rounded-full px-1 text-[10px] font-extrabold leading-none shadow-sm border ${
                                    group.badgeColor === 'red'
                                      ? numVal > 0
                                        ? 'bg-rose-600 text-white border-rose-800 animate-pulse'
                                        : 'bg-rose-600 text-white border-rose-800'
                                      : numVal > 0
                                      ? 'bg-[#facc15] text-slate-950 border-amber-600 ring-2 ring-yellow-200/70 animate-pulse'
                                      : 'bg-[#facc15]/90 text-slate-900 border-[#1e40af]'
                                  }`}
                                >
                                  {numVal}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="mt-1 flex items-center gap-1 text-[11px] font-bold tracking-wide leading-none">
                        <span>{group.label}</span>
                        {hasDropdown && (
                          <span
                            className={`text-[9px] leading-none transition-transform ${
                              isOpen ? 'rotate-180' : ''
                            }`}
                          >
                            ▾
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </nav>

          {/* Anchored Dropdown Menu (Fixed position avoids horizontal-scroll clipping on tablets/mobile) */}
          {activeDropdownGroup && (
            <div
              style={{ top: `${menuPosition.top}px`, left: `${menuPosition.left}px` }}
              className="fixed w-60 z-50 rounded-xl bg-white py-1.5 shadow-xl border border-slate-200 text-slate-800 max-h-[75vh] overflow-y-auto"
            >
              {activeDropdownGroup.items.map((item) => {
                if (item.divider) {
                  return <div key={item.id} className="my-1 border-t border-slate-100" />;
                }
                const isSubActive = item.id === activeTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setOpenMenuId(null);
                      if (item.danger || item.id === 'logout') {
                        handleLogoutClick();
                      } else if (item.onClick) {
                        item.onClick();
                      } else {
                        onTabChange(item.id);
                      }
                    }}
                    className={`w-full px-4 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                      item.danger
                        ? 'text-rose-600 hover:bg-rose-50'
                        : isSubActive
                        ? 'bg-blue-50 text-blue-800'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span>{item.label}</span>
                    {(item.alwaysShowBadge || Number(item.badge) > 0) && (
                      <span
                        className={`inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          item.badgeColor === 'purple'
                            ? 'bg-purple-600 text-white'
                            : 'bg-[#facc15] text-slate-950'
                        }`}
                      >
                        {Number(item.badge || 0)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <nav
          ref={navRef}
          className="sticky top-0 z-40 bg-slate-900 text-slate-100 border-b border-slate-800 shadow-md"
        >
          <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setOpenMenuId(null);
                  onBrandClick?.();
                }}
                className="text-left shrink-0 group focus:outline-none"
              >
                <div
                  className={
                    title
                      ? 'text-[10px] font-bold uppercase tracking-wider text-indigo-400 group-hover:text-indigo-300'
                      : 'text-sm font-extrabold tracking-tight text-white group-hover:text-indigo-200 whitespace-nowrap'
                  }
                >
                  Recharge Station
                </div>
                {title && <div className="text-sm font-bold text-white leading-tight">{title}</div>}
              </button>

              <div className="hidden md:flex items-center gap-1">
                {topItems.map((group) => {
                  const hasDropdown = Array.isArray(group.items) && group.items.length > 0;
                  const isGroupActive = hasDropdown
                    ? group.items.some((sub) => sub.id === activeTab)
                    : group.id === activeTab;
                  const isOpen = openMenuId === group.id;

                  return (
                    <div
                      key={group.id}
                      className="relative"
                      onMouseEnter={() => {
                        if (hasDropdown) setOpenMenuId(group.id);
                      }}
                      onMouseLeave={() => {
                        if (hasDropdown) setOpenMenuId((prev) => (prev === group.id ? null : prev));
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (hasDropdown) {
                            setOpenMenuId((prev) => (prev === group.id ? null : group.id));
                          } else if (group.onClick) {
                            setOpenMenuId(null);
                            group.onClick();
                          } else {
                            setOpenMenuId(null);
                            onTabChange(group.id);
                          }
                        }}
                        className={`inline-flex items-center gap-1 px-2 xl:px-2.5 py-1.5 rounded-lg text-[11px] xl:text-xs font-semibold transition-colors whitespace-nowrap ${
                          isGroupActive || isOpen
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-200 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <span>{group.label}</span>
                        {(group.alwaysShowBadge || Number(group.badge) > 0) && (
                          <span className="inline-flex items-center justify-center rounded-full bg-amber-400 px-1.5 py-0.2 text-[10px] font-bold text-slate-950">
                            {Number(group.badge || 0)}
                          </span>
                        )}
                        {hasDropdown && (
                          <svg
                            className={`h-3.5 w-3.5 transition-transform ${
                              isOpen ? 'rotate-180' : ''
                            }`}
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M19 9l-7 7-7-7"
                            />
                          </svg>
                        )}
                      </button>

                      {hasDropdown && isOpen && (
                        <div className="absolute left-0 top-full pt-1 w-60 z-50">
                          <div className="rounded-xl bg-white py-1.5 shadow-xl border border-slate-200 text-slate-800">
                            {group.items.map((item) => {
                              if (item.divider) {
                                return <div key={item.id} className="my-1 border-t border-slate-100" />;
                              }
                              const isSubActive = item.id === activeTab;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    if (item.danger || item.id === 'logout') {
                                      handleLogoutClick();
                                    } else if (item.onClick) {
                                      item.onClick();
                                    } else {
                                      onTabChange(item.id);
                                    }
                                  }}
                                  className={`w-full px-4 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                                    item.danger
                                      ? 'text-rose-600 hover:bg-rose-50'
                                      : isSubActive
                                      ? 'bg-indigo-50 text-indigo-700'
                                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-2">
                                    {(item.danger || item.id === 'logout') && (
                                      <svg
                                        className="h-3.5 w-3.5 text-rose-600 shrink-0"
                                        fill="none"
                                        viewBox="0 0 24 24"
                                        stroke="currentColor"
                                      >
                                        <path
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                          strokeWidth={2}
                                          d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                                        />
                                      </svg>
                                    )}
                                    <span>{item.label}</span>
                                  </span>
                                  {(item.alwaysShowBadge || Number(item.badge) > 0) && (
                                    <span className="inline-flex items-center justify-center rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                                      {Number(item.badge || 0)}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className="hidden lg:flex items-center">
                <AutoRefreshControl variant="dark" compact showManualButton={false} />
              </div>
              <div className="hidden sm:flex items-center">{renderWalletBadges(false)}</div>
              <button
                type="button"
                onClick={handleLogoutClick}
                className="md:hidden rounded-lg border border-rose-500/40 bg-rose-600/20 px-2.5 py-1.5 text-xs font-semibold text-rose-200"
              >
                Logout
              </button>
            </div>
          </div>

          <div className="lg:hidden border-t border-slate-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2 bg-slate-950/40">
            <AutoRefreshControl variant="dark" compact showManualButton={false} />
            <div className="sm:hidden">{renderWalletBadges(true)}</div>
          </div>

          <div className="md:hidden border-t border-slate-800 px-4 py-2 flex items-center gap-1.5 overflow-x-auto">
            {topItems.map((group) => {
              const hasDropdown = Array.isArray(group.items) && group.items.length > 0;
              if (!hasDropdown) {
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => onTabChange(group.id)}
                    className={`whitespace-nowrap px-2.5 py-1 rounded text-xs font-semibold ${
                      group.id === activeTab
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {group.label}
                  </button>
                );
              }
              return group.items
                .filter((item) => !item.divider && !item.danger)
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => (item.onClick ? item.onClick() : onTabChange(item.id))}
                    className={`whitespace-nowrap px-2.5 py-1 rounded text-xs font-semibold ${
                      item.id === activeTab
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ));
            })}
          </div>
        </nav>
      )}

      <header className="bg-white border-b border-slate-200 w-full px-4 sm:px-6 py-3.5">
        <div
          className={`${
            isB2bHeader ? 'w-full' : 'max-w-7xl mx-auto'
          } flex flex-wrap items-center justify-between gap-2`}
        >
          <div>
            <h1 className="text-lg font-bold text-slate-900">{findActivePageTitle()}</h1>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full">
        <div
          className={`${
            isB2bHeader ? 'w-full px-4 sm:px-6 py-5' : 'p-6 max-w-7xl mx-auto'
          } space-y-6`}
        >
          {children}
        </div>
      </main>
      <AppFooter />
    </div>
  );
}
