import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getSocket } from '../../socket';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

function CardIcon({ variant }) {
  if (variant === 'pending') {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-blue-700">
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 17l5-5 4 4 7-8m0 0h-4m4 0v4" />
        </svg>
      </div>
    );
  }
  if (variant === 'totals') {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
      </div>
    );
  }
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="4" />
      </svg>
    </div>
  );
}

function OperatorBadge({ operator }) {
  const op = String(operator || '').toUpperCase();
  const cls =
    op === 'JIO'
      ? 'bg-sky-100 text-sky-800 border-sky-200'
      : op === 'AIRTEL'
        ? 'bg-rose-100 text-rose-800 border-rose-200'
        : op === 'VI'
          ? 'bg-amber-100 text-amber-800 border-amber-200'
          : op === 'BSNL'
            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
            : 'bg-indigo-100 text-indigo-800 border-indigo-200';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-bold ${cls}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {op || 'OTHER'}
    </span>
  );
}

const DEFAULT_STOCK_OPERATORS = [
  { key: 'D2H', operator: 'Videocon d2h', code: 'D2H', short: 'd2h', bg: 'bg-purple-600 text-white' },
  { key: 'VI', operator: 'Vi', code: 'VI', short: 'Vi', bg: 'bg-rose-600 text-white' },
  { key: 'DISHTV', operator: 'DishTV', code: 'DISHTV', short: 'dish', bg: 'bg-orange-500 text-white' },
  { key: 'BSNL_TT', operator: 'BSNL Talktime', code: 'BSNL_TT', short: 'BSNL', bg: 'bg-sky-600 text-white' },
  { key: 'AIRTEL', operator: 'Airtel', code: 'AIRTEL', short: 'airtel', bg: 'bg-red-600 text-white' },
  { key: 'JIO', operator: 'Jio', code: 'JIO', short: 'Jio', bg: 'bg-blue-700 text-white' },
  { key: 'TATASKY', operator: 'Tata Sky', code: 'TATASKY', short: 'TATA', bg: 'bg-fuchsia-700 text-white' },
  { key: 'BSNL_STV', operator: 'BSNL Special', code: 'BSNL_STV', short: 'STV', bg: 'bg-teal-600 text-white' },
  { key: 'SUN_DIRECT', operator: 'Sun Direct', code: 'SUN_DIRECT', short: 'SUN', bg: 'bg-amber-400 text-slate-950' },
  { key: 'AIRTEL_DTH', operator: 'Airtel Digital TV', code: 'AIRTEL_DTH', short: 'DTH', bg: 'bg-red-700 text-white' },
];

const STOCK_LOGO_BY_KEY = Object.fromEntries(DEFAULT_STOCK_OPERATORS.map((item) => [item.key, item]));

function StockOperatorBadge({ row }) {
  const meta =
    STOCK_LOGO_BY_KEY[row.key] ||
    DEFAULT_STOCK_OPERATORS.find(
      (item) => item.operator.toLowerCase() === String(row.operator || '').toLowerCase()
    ) || {
      short: String(row.operator || 'OP').slice(0, 3).toUpperCase(),
      bg: 'bg-indigo-600 text-white',
      code: row.code || row.key || row.operator,
    };

  return (
    <div className="flex items-center gap-2.5" title={`${row.operator} (${row.code || meta.code})`}>
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[9px] font-extrabold tracking-tight shadow-sm ring-1 ring-black/10 ${meta.bg}`}
      >
        {meta.short}
      </span>
      <span className="font-semibold text-slate-800 whitespace-nowrap">{row.operator}</span>
    </div>
  );
}

export default function PartnerHomeDashboard({
  refreshKey = 0,
  summary: externalSummary = null,
  canUseNewRecharge = true,
  onNavigate,
  onBanner,
}) {
  const { refreshEvent } = useAutoRefresh();
  const [summary, setSummary] = useState(externalSummary);
  const [loading, setLoading] = useState(!externalSummary);

  useEffect(() => {
    if (externalSummary) {
      setSummary(externalSummary);
      setLoading(false);
    }
  }, [externalSummary]);

  const loadSummary = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/retailer/dashboard-summary', {
          params: { range: 'today' },
        });
        setSummary(data);
      } catch (err) {
        if (!silent) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load dashboard summary') });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadSummary(Boolean(externalSummary));
  }, [loadSummary, externalSummary]);

  useEffect(() => {
    if (refreshEvent.tick > 0 || refreshKey > 0) {
      loadSummary(!refreshEvent.manual);
    }
  }, [refreshEvent, refreshKey, loadSummary]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleLiveUpdate = () => {
      loadSummary(true);
    };

    sock.on('stock:updated', handleLiveUpdate);
    sock.on('margin:updated', handleLiveUpdate);
    return () => {
      sock.off('stock:updated', handleLiveUpdate);
      sock.off('margin:updated', handleLiveUpdate);
    };
  }, [loadSummary]);

  const d = summary || {};

  // 12 KPI Cards across 3 rows mirroring AdminHomeDashboard (strictly scoped to logged-in partner)
  const cards = [
    // Row 1: Activity & Pending Counts
    {
      label: 'My Pending Recharges',
      value: `${Number(d.pendingRecharges ?? d.pendingCount ?? 0)} Txns`,
      variant: 'pending',
      target: 'report-recharges',
    },
    {
      label: "Today's Success Recharges",
      value: `${Number(d.todaySuccessCount ?? d.successCount ?? 0)} Txns`,
      variant: 'pending',
      target: 'report-recharges',
    },
    {
      label: 'My Open Complaints',
      value: `${Number(d.openComplaints || 0)} Open`,
      variant: 'pending',
      target: 'complaints',
    },
    {
      label: 'Pending Fund Requests',
      value: `${Number(d.pendingFundRequests || 0)} Pending`,
      variant: 'pending',
      target: 'funds',
    },
    // Row 2: Today's Partner Totals
    {
      label: "Today's Wallet Top-ups",
      value: formatINR(d.todayWalletLoaded ?? d.totalWalletLoaded ?? 0),
      variant: 'totals',
      target: 'funds',
    },
    {
      label: "Today's Recharge Sales",
      value: formatINR(d.todaySalesTotal ?? d.totalRechargeSales ?? 0),
      variant: 'totals',
      target: 'report-recharges',
    },
    {
      label: "Today's Earned Commission",
      value: formatINR(d.todayCommissionEarned ?? d.totalCommissionEarned ?? 0),
      variant: 'totals',
      target: 'report-commission',
    },
    {
      label: 'Live Wallet Balance',
      value: formatINR(d.currentWalletBalance || 0),
      variant: 'totals',
      target: 'report-ledger',
    },
    // Row 3: Lock, Refunds & Balance Snapshot
    {
      label: 'Pending Lock Amount',
      value: formatINR(d.lockAmount ?? d.totalPendingAmount ?? 0),
      variant: 'alert',
      target: 'report-recharges',
    },
    {
      label: "Today's Failed & Refunded",
      value: `${formatINR(d.todayFailedRefunded ?? d.totalFailedRefunded ?? 0)}`,
      variant: 'alert',
      target: 'report-recharges',
    },
    {
      label: "Today's Opening Balance",
      value: formatINR(d.todayOpeningBalance ?? d.openingBalance ?? 0),
      variant: 'alert',
      target: 'report-daybook',
    },
    {
      label: 'Credit / Negative Dues',
      value: formatINR(d.creditDues || 0),
      variant: 'alert',
      target: 'funds',
    },
  ];

  const salesRows = d.todaySalesByOp || [];
  const salesTotals = d.todaySalesTotals || { amount: 0, count: 0, commission: 0, avgPercent: 0 };
  const daybookRows = d.personalDaybookRows || [];
  const daybookTotals = d.personalDaybookTotals || {
    loads: 0,
    sales: 0,
    salesCount: 0,
    commission: 0,
    refunds: 0,
  };
  const stockRows =
    Array.isArray(d.partnerStockByOp) && d.partnerStockByOp.length > 0
      ? d.partnerStockByOp
      : DEFAULT_STOCK_OPERATORS.map((item) => ({
          ...item,
          myCommissionPercent: 0,
          availableAmount: 0,
        }));
  const stockTotal =
    d.partnerStockTotal !== undefined
      ? Number(d.partnerStockTotal || 0)
      : stockRows.reduce((sum, r) => sum + Number(r.availableAmount || 0), 0);

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-5 py-3.5 border border-slate-200 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Account Overview</h2>
          <p className="text-xs text-slate-500">
            Live wallet balance, today&apos;s recharges, earned commission, and quick actions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate?.('funds')}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            + Add Money
          </button>
          {canUseNewRecharge && (
            <button
              type="button"
              onClick={() => onNavigate?.('new-recharge')}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-800"
            >
              + New Recharge
            </button>
          )}
        </div>
      </div>

      {/* 12 KPI Cards across 3 Rows */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 w-full">
        {cards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm flex flex-col justify-between gap-3 hover:border-blue-300 transition-colors"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-500">{card.label}</div>
                <div className="mt-1.5 text-xl font-extrabold font-mono text-slate-900">
                  {loading && !summary ? '...' : card.value}
                </div>
              </div>
              <CardIcon variant={card.variant} />
            </div>
            <div>
              <button
                type="button"
                onClick={() => onNavigate?.(card.target)}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900 hover:underline"
              >
                View More →
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Bottom Row: 3 Side-by-Side Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 w-full mt-5">
        {/* 1. Today's Sales (Partner's own recharges) */}
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
            <h2 className="text-sm font-bold text-slate-900">Today&apos;s Sales (My Recharges)</h2>
            <button
              type="button"
              onClick={() => onNavigate?.('report-recharges')}
              className="text-[11px] font-semibold text-blue-700 hover:underline"
            >
              Report →
            </button>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">Amt (Cnt)</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">Comm</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">Avg %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {salesRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                      No sales recharges today.
                    </td>
                  </tr>
                ) : (
                  salesRows.map((row) => (
                    <tr key={row.operator} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5">
                        <OperatorBadge operator={row.operator} />
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(row.amount)} ({row.count})
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-emerald-700 whitespace-nowrap">
                        {formatINR(row.commission)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 whitespace-nowrap">
                        {Number(row.avgPercent || 0).toFixed(2)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-100 border-t border-slate-200 font-bold text-slate-900">
                <tr>
                  <td className="px-3 py-2.5">Total</td>
                  <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                    {formatINR(salesTotals.amount)} ({salesTotals.count})
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-emerald-700 whitespace-nowrap">
                    {formatINR(salesTotals.commission)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                    {Number(salesTotals.avgPercent || 0).toFixed(2)}%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* 2. My Personal DayBook (Last 7 Days) */}
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
            <h2 className="text-sm font-bold text-slate-900">My Personal DayBook</h2>
            <button
              type="button"
              onClick={() => onNavigate?.('report-daybook')}
              className="text-[11px] font-semibold text-blue-700 hover:underline"
            >
              DayBook →
            </button>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">Top-ups</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">Sales</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">Comm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {daybookRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                      No personal daybook activity in the last 7 days.
                    </td>
                  </tr>
                ) : (
                  daybookRows.map((row) => (
                    <tr key={row.date} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {row.date}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-sky-700 whitespace-nowrap">
                        {formatINR(row.loads)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(row.sales)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-emerald-700 whitespace-nowrap">
                        {formatINR(row.commission)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-100 border-t border-slate-200 font-bold text-slate-900">
                <tr>
                  <td className="px-3 py-2.5">Total</td>
                  <td className="px-3 py-2.5 text-right font-mono text-sky-700 whitespace-nowrap">
                    {formatINR(daybookTotals.loads)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                    {formatINR(daybookTotals.sales)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-emerald-700 whitespace-nowrap">
                    {formatINR(daybookTotals.commission)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* 3. Commission & Available Stock */}
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
            <h2 className="text-sm font-bold text-slate-900">My Commission &amp; Stock</h2>
            <button
              type="button"
              onClick={() => onNavigate?.('stocks-live')}
              className="text-[11px] font-semibold text-blue-700 hover:underline"
            >
              Stock List →
            </button>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">
                    Operator Stock
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">My Comm</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-600">Available</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {stockRows.map((row) => (
                  <tr key={row.key || row.operator} className="hover:bg-slate-50">
                    <td className="px-3 py-2">
                      <StockOperatorBadge row={row} />
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-indigo-700 whitespace-nowrap">
                      {Number(row.myCommissionPercent || 0).toFixed(2)}%
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                      {formatINR(row.availableAmount || 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-200 font-bold text-slate-900">
                <tr>
                  <td colSpan={2} className="px-3 py-2.5 text-left">
                    Total
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                    {formatINR(stockTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="bg-gray-100 border-t border-gray-200 py-2 px-4 text-center">
            <span className="text-sm font-medium text-violet-600">
              Above Margins are Max Margin &amp; Total Stocks
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
