import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import StatusBadge from '../StatusBadge';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function AdminMarginCompanyBalanceSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [summary, setSummary] = useState({});
  const [vendors, setVendors] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);

  const loadSnapshot = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/analytics/company-balance');
        setSummary(data.summary || {});
        const list = data.vendors || [];
        setVendors(list);
        const nextDrafts = {};
        for (const v of list) {
          nextDrafts[v.id] = String(v.vendor_balance ?? 0);
        }
        setDrafts(nextDrafts);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load company balance') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadSnapshot(false);
  }, [loadSnapshot]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      loadSnapshot(!refreshEvent.manual);
    }
  }, [refreshEvent, loadSnapshot]);

  async function handleSaveVendorBalance(vendor) {
    setSavingId(vendor.id);
    onBanner?.({ type: '', text: '' });
    try {
      await client.put(`/admin/analytics/vendor-balance/${vendor.id}`, {
        vendor_balance: Number(drafts[vendor.id] || 0),
      });
      onBanner?.({
        type: 'success',
        text: `Updated deposit balance for ${vendor.name}.`,
      });
      await loadSnapshot(true);
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to update vendor balance'),
      });
    } finally {
      setSavingId(null);
    }
  }

  const floatPositive = Number(summary.net_company_float || 0) >= 0;

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Company Balance &amp; Float Snapshot</h2>
          <p className="text-xs text-slate-500">
            Live summary of Retailer Wallet liabilities, Credit/Dues receivables, and Vendor API
            balances.
          </p>
        </div>
        <AutoRefreshControl refreshing={loading} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">
            Total Retailer Wallet ({summary.retailer_count ?? 0})
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {formatINR(summary.total_retailer_wallet)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Positive Liability: {formatINR(summary.positive_retailer_wallet)}
          </div>
        </div>

        <div className="rounded-xl bg-white p-5 border border-amber-200 shadow-sm bg-amber-50/40">
          <div className="text-xs font-semibold uppercase text-amber-800">Total Credit / Dues</div>
          <div className="mt-2 text-2xl font-bold text-amber-700">
            {formatINR(summary.total_credit_dues)}
          </div>
          <div className="mt-1 text-[11px] text-amber-700">Negative retailer balances</div>
        </div>

        <div className="rounded-xl bg-white p-5 border border-indigo-200 shadow-sm bg-indigo-50/30">
          <div className="text-xs font-semibold uppercase text-indigo-700">
            Active Vendor Balances
          </div>
          <div className="mt-2 text-2xl font-bold text-indigo-700">
            {formatINR(summary.total_active_vendor_balance)}
          </div>
          <div className="mt-1 text-[11px] text-indigo-600">Sum of active upstream API floats</div>
        </div>

        <div
          className={`rounded-xl p-5 border shadow-sm ${
            floatPositive
              ? 'border-emerald-300 bg-emerald-50/60'
              : 'border-rose-300 bg-rose-50/60'
          }`}
        >
          <div className="text-xs font-semibold uppercase text-slate-600">Net Company Float</div>
          <div
            className={`mt-2 text-2xl font-bold ${
              floatPositive ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatINR(summary.net_company_float)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            (Vendor Balances + Dues - Retailer Positive)
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900">Vendor Balances Breakdown</h3>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading vendor balances...</div>
        ) : vendors.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No vendors configured.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Priority</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor Name</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Settled Turnover
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Margin Earned
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Vendor Balance (₹)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {vendors.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">P{v.priority}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{v.name}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={v.is_active ? 'ACTIVE' : 'INACTIVE'} />
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700">
                      {formatINR(v.total_turnover)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-indigo-700">
                      {formatINR(v.total_vendor_margin)}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="number"
                        step="0.01"
                        value={drafts[v.id] ?? ''}
                        onChange={(e) =>
                          setDrafts((prev) => ({ ...prev, [v.id]: e.target.value }))
                        }
                        className="w-36 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                      />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={savingId === v.id}
                        onClick={() => handleSaveVendorBalance(v)}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {savingId === v.id ? 'Saving...' : 'Save'}
                      </button>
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
