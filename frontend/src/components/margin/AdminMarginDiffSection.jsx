import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { getApiErrorMessage } from '../../utils/formatters';

export default function AdminMarginDiffSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [diffs, setDiffs] = useState([]);
  const [alertCount, setAlertCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const loadDiffs = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/analytics/margin-diff');
        setDiffs(data.diffs || []);
        setAlertCount(Number(data.alert_count || 0));
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load margin diff') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadDiffs(false);
  }, [loadDiffs]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      loadDiffs(!refreshEvent.manual);
    }
  }, [refreshEvent, loadDiffs]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Margin Diff (Vendor Margin % vs User Margin %)
          </h2>
          <p className="text-xs text-slate-500">
            Rows with <code className="font-mono">Diff % &lt;= 0</code> indicate zero-profit or
            loss routes where user commission equals or exceeds vendor commission.
          </p>
        </div>
        <AutoRefreshControl refreshing={loading} />
      </div>

      {!loading && alertCount > 0 && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
          Warning: {alertCount} vendor-operator route(s) have zero or negative margin spread (Diff
          % &lt;= 0). Increase Vendor Margin % or lower User Margin %.
        </div>
      )}

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading margin comparison...</div>
        ) : diffs.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No vendor-operator margin pairs found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor Name</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Vendor Margin %
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    User Margin %
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Diff % (Vendor - User)
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Margin Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {diffs.map((d) => {
                  const isAlert = d.diff_percent <= 0;
                  return (
                    <tr
                      key={d.id}
                      className={
                        isAlert
                          ? 'bg-rose-50/90 hover:bg-rose-100/80'
                          : 'bg-emerald-50/40 hover:bg-emerald-50'
                      }
                    >
                      <td className="px-4 py-3 font-bold text-slate-900">{d.operator_code}</td>
                      <td className="px-4 py-3 text-slate-800">
                        #{d.vendor_id} {d.vendor_name}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-indigo-700">
                        {d.vendor_margin_percent.toFixed(2)}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800">
                        {d.user_margin_percent.toFixed(2)}%
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-bold ${
                          isAlert ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {d.diff_percent > 0 ? `+${d.diff_percent.toFixed(2)}%` : `${d.diff_percent.toFixed(2)}%`}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                            isAlert
                              ? 'border-rose-300 bg-rose-100 text-rose-800'
                              : 'border-emerald-300 bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {isAlert ? 'LOSS / ZERO MARGIN' : 'POSITIVE SPREAD'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
