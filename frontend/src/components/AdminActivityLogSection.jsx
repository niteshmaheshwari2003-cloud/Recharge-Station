import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { formatDateTime, getApiErrorMessage } from '../utils/formatters';

const CATEGORIES = [
  'ALL',
  'AUTH_SESSION',
  'MANUAL_OR_RESEND',
  'FUND_DECISION',
  'LATE_REDEBIT',
  'AUTO_FAILOVER',
  'DISPUTE_ACTION',
];

function LocationBadge({ source }) {
  const src = String(source || '').toUpperCase();
  if (!src) return null;
  const cls =
    src === 'GPS'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
      : src === 'IP'
        ? 'bg-sky-100 text-sky-800 border-sky-300'
        : src === 'LOCAL'
          ? 'bg-amber-100 text-amber-800 border-amber-300'
          : 'bg-slate-100 text-slate-600 border-slate-200';
  return (
    <span className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${cls}`}>
      {src}
    </span>
  );
}

function formatLocationText(item) {
  const parts = [item.city, item.region, item.country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : '-';
}

export default function AdminActivityLogSection({ onBanner }) {
  const [category, setCategory] = useState('ALL');
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/activity-logs');
      setLogs(data.logs || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load activity logs') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const filtered = category === 'ALL' ? logs : logs.filter((l) => l.category === category);

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                category === cat
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {cat.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={loadLogs}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Refresh Logs
        </button>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Admin & System Activity Log</h2>
          <span className="text-xs text-slate-500">{filtered.length} event(s)</span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading activity logs...</div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No activity recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Time</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Category</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Actor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Details</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">IP Address</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Location</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Coordinates</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filtered.map((item) => {
                  const hasCoords =
                    item.latitude !== null &&
                    item.latitude !== undefined &&
                    item.longitude !== null &&
                    item.longitude !== undefined;
                  return (
                    <tr key={item.event_id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {formatDateTime(item.event_time)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                          {item.category}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                        {item.actor}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{item.description}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {item.ip_address || '-'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{formatLocationText(item)}</span>
                          <LocationBadge source={item.location_source} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        {hasCoords ? (
                          <a
                            href={`https://www.google.com/maps?q=${item.latitude},${item.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono font-semibold text-indigo-600 hover:text-indigo-800 hover:underline"
                          >
                            {Number(item.latitude).toFixed(4)}, {Number(item.longitude).toFixed(4)} ↗
                          </a>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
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
