import StatusBadge from '../StatusBadge';
import { formatDateTime, formatINR } from '../../utils/formatters';

const RANGE_OPTIONS = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
  { id: 'all', label: 'All Time' },
];

export function RetailerSummaryCards({
  summary,
  range,
  onRangeChange,
  loading = false,
  onNavigateTab,
}) {
  const availableBal = Number(summary?.currentWalletBalance || 0);
  const creditDues = Number(summary?.creditDues || 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 border border-slate-200 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Balance, Purchase & Commission Summary
          </h2>
          <p className="text-[11px] text-slate-500">
            Opening Bal: <span className="font-semibold">{formatINR(summary?.openingBalance)}</span>
            {' · '}
            Closing Bal: <span className="font-semibold">{formatINR(summary?.closingBalance)}</span>
            {creditDues > 0 && (
              <>
                {' · '}
                <span className="font-bold text-rose-700">
                  Credit Dues: {formatINR(creditDues)}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={loading}
              onClick={() => onRangeChange(opt.id)}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                range === opt.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => onNavigateTab?.('funds')}
          className="min-w-0 text-left rounded-xl bg-white p-4 border border-slate-200 shadow-sm hover:border-indigo-300 transition-colors"
        >
          <div className="text-[11px] font-bold uppercase text-slate-500">
            Available Balance (₹)
          </div>
          <div
            className={`mt-1 text-lg font-bold ${
              availableBal < 0 ? 'text-rose-700' : 'text-indigo-700'
            }`}
          >
            {formatINR(availableBal)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Live wallet balance</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('report-ledger')}
          className="text-left rounded-xl bg-white p-4 border border-slate-200 shadow-sm hover:border-sky-300 transition-colors"
        >
          <div className="text-[11px] font-bold uppercase text-sky-700">
            Balance Purchased / Loaded (₹)
          </div>
          <div className="mt-1 text-lg font-bold text-sky-700">
            {formatINR(summary?.totalWalletLoaded)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Approved wallet loads</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('report-recharges')}
          className="text-left rounded-xl bg-white p-4 border border-slate-200 shadow-sm hover:border-emerald-300 transition-colors"
        >
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Success Recharge Sales (₹)
          </div>
          <div className="mt-1 text-lg font-bold text-emerald-700">
            {formatINR(summary?.totalRechargeSales)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {Number(summary?.successCount || 0)} txn(s)
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('report-commission')}
          className="text-left rounded-xl bg-white p-4 border border-slate-200 shadow-sm hover:border-emerald-300 transition-colors"
        >
          <div className="text-[11px] font-bold uppercase text-emerald-700">
            Commission Earned (₹)
          </div>
          <div className="mt-1 text-lg font-bold text-emerald-700">
            {formatINR(summary?.totalCommissionEarned)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Your margin earned</div>
        </button>

        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-amber-700">
            Pending Recharges (₹)
          </div>
          <div className="mt-1 text-lg font-bold text-amber-700">
            {formatINR(summary?.totalPendingAmount)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {Number(summary?.pendingCount || 0)} txn(s)
          </div>
        </div>

        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-bold uppercase text-rose-700">
            Failed / Refunded (₹)
          </div>
          <div className="mt-1 text-lg font-bold text-rose-700">
            {formatINR(summary?.totalFailedRefunded)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {Number(summary?.failedCount || 0)} txn(s)
          </div>
        </div>
      </div>
    </div>
  );
}

export function RetailerQuickPanels({ summary, onNavigateTab }) {
  const recentLoads = summary?.recentWalletLoads || [];
  const slabs = summary?.myCommissionSlabs || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Recent Balance Purchases (Wallet Loads)
            </h3>
            <p className="text-[11px] text-slate-500">Last 5 wallet load / fund requests</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('report-ledger')}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
          >
            View Full Ledger →
          </button>
        </div>

        {recentLoads.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No wallet loads recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Mode</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">UTR / Ref</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {recentLoads.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                      {formatDateTime(item.date)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(item.amount)}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-sky-700 whitespace-nowrap">
                      {item.mode || '-'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                      {item.utr_ref || '-'}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusBadge status={item.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">My Commission Rates</h3>
            <p className="text-[11px] text-slate-500">Assigned margin % per operator</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('report-commission')}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
          >
            View Commission Report →
          </button>
        </div>

        {slabs.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No commission slabs assigned yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Slab Type</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">
                    Margin Rate
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {slabs.map((slab) => (
                  <tr key={slab.operator_code} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-bold text-slate-900">{slab.operator_code}</td>
                    <td className="px-4 py-2.5 text-slate-500">Percentage (%)</td>
                    <td className="px-4 py-2.5 text-right font-bold text-emerald-700">
                      {Number(slab.commission_percent || 0).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
