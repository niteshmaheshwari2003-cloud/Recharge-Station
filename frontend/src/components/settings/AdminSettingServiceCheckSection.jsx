import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { formatDateTime, getApiErrorMessage } from '../../utils/formatters';

export default function AdminSettingServiceCheckSection({ onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState({ checked_at: null, services: [], vendors: [] });

  const runCheck = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await client.get('/admin/settings/service-check');
        setData({
          checked_at: res.data.checked_at,
          services: res.data.services || [],
          vendors: res.data.vendors || [],
        });
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Service check failed') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    runCheck(false);
  }, [runCheck]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      runCheck(!refreshEvent.manual);
    }
  }, [refreshEvent, runCheck]);

  const allServicesOnline =
    data.services.length > 0 && data.services.every((s) => s.status === 'ONLINE');

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900">System & Vendor Service Check</h2>
            {!loading && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  allServicesOnline
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {allServicesOnline ? 'ALL CORE SERVICES ONLINE' : 'ATTENTION REQUIRED'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {data.checked_at
              ? `Last checked: ${formatDateTime(data.checked_at)}`
              : 'Checking live infrastructure health...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AutoRefreshControl refreshing={loading} />
          <button
            type="button"
            disabled={loading}
            onClick={() => runCheck(false)}
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? 'Checking...' : 'Check Now'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {data.services.map((svc) => {
          const online = svc.status === 'ONLINE';
          return (
            <div
              key={svc.key}
              className={`rounded-xl border p-4 bg-white shadow-sm ${
                online ? 'border-emerald-200' : 'border-rose-300 bg-rose-50/30'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900">{svc.name}</div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    online
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      online ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                  />
                  {svc.status}
                </span>
              </div>
              <div className="mt-2 text-xs text-slate-600">{svc.details || '-'}</div>
              {svc.latency_ms !== null && svc.latency_ms !== undefined && (
                <div className="mt-1 text-[11px] font-mono text-slate-500">
                  Latency: {svc.latency_ms} ms
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Active Vendor API Endpoints</h3>
            <p className="text-xs text-slate-500">
              Live connectivity probe to each active vendor&apos;s status/recharge endpoint.
            </p>
          </div>
          <span className="text-xs text-slate-500">{data.vendors.length} active vendor(s)</span>
        </div>

        {data.vendors.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">
            No active vendors configured.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Priority</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Endpoint URL</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Latency</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Response</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data.vendors.map((v) => {
                  const online = v.status === 'ONLINE';
                  return (
                    <tr key={v.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">P{v.priority}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{v.name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 max-w-xs truncate">
                        {v.url}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            online
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              online ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                          {v.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-slate-700">
                        {v.latency_ms} ms
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{v.details}</td>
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
