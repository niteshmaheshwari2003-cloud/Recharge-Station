import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../../api/client';
import { OPERATORS } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

function getIstDateOffset(daysOffset = 0) {
  const now = new Date();
  const target = new Date(now.getTime() + daysOffset * 86400000);
  return target.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function getIstMonthStart() {
  const today = getIstDateOffset(0);
  return `${today.slice(0, 7)}-01`;
}

function formatDdMmYyyy(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') return '-';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function escapeCsvCell(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const REPORT_CONFIG = {
  operator: {
    endpoint: '/admin/daybook/operator',
    title: 'Operator DayBook',
    csvPrefix: 'operator-daybook',
    columns: [
      { key: 'operator', label: 'Operator', type: 'text' },
      { key: 'total_hits', label: 'Total Hits', type: 'count' },
      { key: 'success_count', label: 'Success Count', type: 'count' },
      { key: 'success_amt', label: 'Success Amt', type: 'inr' },
      { key: 'failed_count', label: 'Failed Count', type: 'count' },
      { key: 'failed_amt', label: 'Failed Amt', type: 'inr' },
      { key: 'pending_count', label: 'Pending Count', type: 'count' },
      { key: 'pending_amt', label: 'Pending Amt', type: 'inr' },
      { key: 'user_comm', label: 'User Comm', type: 'inr' },
      { key: 'vendor_comm', label: 'Vendor Comm', type: 'inr' },
      { key: 'net_profit', label: 'Net Profit', type: 'profit' },
    ],
  },
  circle: {
    endpoint: '/admin/daybook/circle',
    title: 'Circle-DayBook',
    csvPrefix: 'circle-daybook',
    columns: [
      { key: 'circle', label: 'Circle', type: 'text' },
      { key: 'total_hits', label: 'Total Hits', type: 'count' },
      { key: 'success_count', label: 'Success Count', type: 'count' },
      { key: 'success_amt', label: 'Success Amt', type: 'inr' },
      { key: 'failed_amt', label: 'Failed Amt', type: 'inr' },
      { key: 'pending_amt', label: 'Pending Amt', type: 'inr' },
      { key: 'user_comm', label: 'User Comm', type: 'inr' },
      { key: 'vendor_comm', label: 'Vendor Comm', type: 'inr' },
      { key: 'net_profit', label: 'Net Profit', type: 'profit' },
    ],
  },
  user: {
    endpoint: '/admin/daybook/user',
    title: 'User Daybook',
    csvPrefix: 'user-daybook',
    filters: ['user'],
    columns: [
      { key: 'user_name', label: 'User', type: 'text' },
      { key: 'opening_bal', label: 'Opening Bal', type: 'inr' },
      { key: 'wallet_load', label: 'Wallet Load / Credit', type: 'inr' },
      { key: 'recharge_debit', label: 'Recharge Debit', type: 'inr' },
      { key: 'refunds', label: 'Refunds', type: 'inr' },
      { key: 'commission_earned', label: 'Commission Earned', type: 'inr' },
      { key: 'closing_bal', label: 'Closing Bal', type: 'inr' },
      { key: 'success_count', label: 'Success Count', type: 'count' },
      { key: 'success_amt', label: 'Success Amt', type: 'inr' },
    ],
  },
  vendor: {
    endpoint: '/admin/daybook/vendor',
    title: 'Vendor DayBook',
    csvPrefix: 'vendor-daybook',
    filters: ['vendor'],
    columns: [
      { key: 'vendor_name', label: 'Vendor', type: 'text' },
      { key: 'txns', label: 'Txns', type: 'count' },
      { key: 'total_amount', label: 'Total Amt', type: 'inr' },
      { key: 'vendor_comm', label: 'Vendor Comm', type: 'inr' },
      { key: 'net_vendor_debit', label: 'Net Debit', type: 'inr' },
      { key: 'user_comm', label: 'User Comm', type: 'inr' },
      { key: 'profit', label: 'Profit', type: 'profit' },
      { key: 'opening_bal', label: 'Opening Bal', type: 'inr' },
      { key: 'payment_added', label: 'Payment Added', type: 'inr' },
      { key: 'closing_bal', label: 'Closing Bal', type: 'inr' },
    ],
  },
  'vendor-opwise': {
    endpoint: '/admin/daybook/vendor-opwise',
    title: 'Vendor Daybook- OpWise',
    csvPrefix: 'vendor-daybook-opwise',
    filters: ['vendor', 'operator'],
    columns: [
      { key: 'vendor_name', label: 'Vendor', type: 'text' },
      { key: 'operator', label: 'Operator', type: 'text' },
      { key: 'success_count', label: 'Success Count', type: 'count' },
      { key: 'success_amt', label: 'Success Amt', type: 'inr' },
      { key: 'failed_count', label: 'Failed Count', type: 'count' },
      { key: 'vendor_comm', label: 'Vendor Comm', type: 'inr' },
      { key: 'net_profit', label: 'Net Profit', type: 'profit' },
    ],
  },
  'user-opwise': {
    endpoint: '/admin/daybook/user-opwise',
    title: 'User Daybook- OpWise',
    csvPrefix: 'user-daybook-opwise',
    filters: ['user', 'operator'],
    columns: [
      { key: 'user_name', label: 'User', type: 'text' },
      { key: 'operator', label: 'Operator', type: 'text' },
      { key: 'success_count', label: 'Success Count', type: 'count' },
      { key: 'success_amt', label: 'Success Amt', type: 'inr' },
      { key: 'failed_count', label: 'Failed Count', type: 'count' },
      { key: 'user_comm', label: 'User Comm', type: 'inr' },
    ],
  },
  'user-datewise': {
    endpoint: '/admin/daybook/user-datewise',
    title: 'User Daybook-DateWise',
    csvPrefix: 'user-daybook-datewise',
    filters: ['user'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'user_name', label: 'User', type: 'text' },
      { key: 'opening_bal', label: 'Opening Bal', type: 'inr' },
      { key: 'wallet_load', label: 'Wallet Load', type: 'inr' },
      { key: 'success_count', label: 'Success Count', type: 'count' },
      { key: 'success_amt', label: 'Success Amt', type: 'inr' },
      { key: 'failed_amt', label: 'Failed Amt', type: 'inr' },
      { key: 'refunds', label: 'Refunds', type: 'inr' },
      { key: 'commission', label: 'Commission', type: 'inr' },
      { key: 'closing_bal', label: 'Closing Bal', type: 'inr' },
    ],
  },
};

export default function AdminDayBookSection({
  mode = 'operator',
  users = [],
  vendors = [],
  onBanner,
}) {
  const cfg = REPORT_CONFIG[mode] || REPORT_CONFIG.operator;
  const today = getIstDateOffset(0);

  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [userId, setUserId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [operator, setOperator] = useState('ALL');

  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState({});
  const [loading, setLoading] = useState(true);

  const filterList = useMemo(() => cfg.filters || [], [cfg.filters]);

  const fetchReport = useCallback(
    async (overrides = null) => {
      setLoading(true);
      const effectiveFrom = overrides?.from ?? fromDate;
      const effectiveTo = overrides?.to ?? toDate;
      const effectiveUser = overrides?.userId ?? userId;
      const effectiveVendor = overrides?.vendorId ?? vendorId;
      const effectiveOp = overrides?.operator ?? operator;

      try {
        const params = { from: effectiveFrom, to: effectiveTo };
        if (filterList.includes('user') && effectiveUser) params.userId = effectiveUser;
        if (filterList.includes('vendor') && effectiveVendor) params.vendorId = effectiveVendor;
        if (filterList.includes('operator') && effectiveOp && effectiveOp !== 'ALL') {
          params.operator = effectiveOp;
        }

        const { data } = await client.get(cfg.endpoint, { params });
        setRows(data.rows || []);
        setTotals(data.totals || {});
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, `Failed to load ${cfg.title}`) });
      } finally {
        setLoading(false);
      }
    },
    [cfg.endpoint, cfg.title, filterList, fromDate, toDate, userId, vendorId, operator, onBanner]
  );

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  function applyQuickRange(preset) {
    let nextFrom = today;
    let nextTo = today;
    if (preset === 'YESTERDAY') {
      nextFrom = getIstDateOffset(-1);
      nextTo = nextFrom;
    } else if (preset === 'LAST_7') {
      nextFrom = getIstDateOffset(-6);
      nextTo = today;
    } else if (preset === 'THIS_MONTH') {
      nextFrom = getIstMonthStart();
      nextTo = today;
    }
    setFromDate(nextFrom);
    setToDate(nextTo);
    fetchReport({ from: nextFrom, to: nextTo });
  }

  function handleExportCsv() {
    const headers = cfg.columns.map((c) => c.label);
    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const row of rows) {
      const line = cfg.columns.map((col) => {
        const val = row[col.key];
        if (col.type === 'date') return escapeCsvCell(formatDdMmYyyy(val));
        if (col.type === 'inr' || col.type === 'profit') {
          return escapeCsvCell(Number(val || 0).toFixed(2));
        }
        return escapeCsvCell(val ?? '');
      });
      lines.push(line.join(','));
    }

    if (rows.length > 0) {
      const totalLine = cfg.columns.map((col, idx) => {
        if (idx === 0) return escapeCsvCell('TOTAL');
        if (col.type === 'text' || col.type === 'date') return escapeCsvCell('');
        const val = totals[col.key] ?? 0;
        return col.type === 'count' ? escapeCsvCell(val) : escapeCsvCell(Number(val).toFixed(2));
      });
      lines.push(totalLine.join(','));
    }

    lines.push('');
    lines.push(
      `Generated At (IST),${escapeCsvCell(formatDateTime(new Date().toISOString()))},Range,${escapeCsvCell(
        `${formatDdMmYyyy(fromDate)} to ${formatDdMmYyyy(toDate)}`
      )}`
    );

    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${cfg.csvPrefix}-${fromDate}-to-${toDate}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }

  return (
    <div className="w-full space-y-4">
      {/* Filter Card */}
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{cfg.title}</h2>
            <p className="text-xs text-slate-500">
              Showing data for {formatDdMmYyyy(fromDate)} to {formatDdMmYyyy(toDate)} (IST).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'TODAY', label: 'Today' },
              { id: 'YESTERDAY', label: 'Yesterday' },
              { id: 'LAST_7', label: 'Last 7 Days' },
              { id: 'THIS_MONTH', label: 'This Month' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyQuickRange(p.id)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-800"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            fetchReport();
          }}
          className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              required
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              required
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>

          {filterList.includes('user') && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">User</label>
              <select
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
              >
                <option value="">All Users</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    #{u.id} — {u.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {filterList.includes('vendor') && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor</label>
              <select
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
              >
                <option value="">All Vendors</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    #{v.id} — {v.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {filterList.includes('operator') && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
              <select
                value={operator}
                onChange={(e) => setOperator(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
              >
                <option value="ALL">All Operators</option>
                {OPERATORS.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {loading ? 'Loading...' : 'Search / Load'}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              Export CSV / Excel
            </button>
          </div>
        </form>
      </div>

      {/* Table Card */}
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading {cfg.title}...</div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            No records found for {formatDdMmYyyy(fromDate)} to {formatDdMmYyyy(toDate)}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  {cfg.columns.map((col) => (
                    <th
                      key={col.key}
                      className={`px-4 py-3 font-semibold text-slate-600 ${
                        col.type === 'text' || col.type === 'date' ? 'text-left' : 'text-right'
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {cfg.columns.map((col) => {
                      const val = row[col.key];
                      if (col.type === 'date') {
                        return (
                          <td key={col.key} className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                            {formatDdMmYyyy(val)}
                          </td>
                        );
                      }
                      if (col.type === 'text') {
                        return (
                          <td key={col.key} className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                            {val || '-'}
                          </td>
                        );
                      }
                      if (col.type === 'count') {
                        return (
                          <td key={col.key} className="px-4 py-3 text-right font-mono text-slate-800 whitespace-nowrap">
                            {Number(val || 0)}
                          </td>
                        );
                      }
                      if (col.type === 'profit') {
                        const num = Number(val || 0);
                        return (
                          <td
                            key={col.key}
                            className={`px-4 py-3 text-right font-mono font-bold whitespace-nowrap ${
                              num < 0 ? 'text-rose-600' : 'text-emerald-700'
                            }`}
                          >
                            {formatINR(num)}
                          </td>
                        );
                      }
                      return (
                        <td key={col.key} className="px-4 py-3 text-right font-mono text-slate-800 whitespace-nowrap">
                          {formatINR(val)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900 whitespace-nowrap">
                <tr>
                  {cfg.columns.map((col, idx) => {
                    if (idx === 0) {
                      return (
                        <td key={col.key} className="px-4 py-3 text-left uppercase text-xs tracking-wide">
                          Totals ({rows.length})
                        </td>
                      );
                    }
                    if (col.type === 'text' || col.type === 'date') {
                      return <td key={col.key} className="px-4 py-3" />;
                    }
                    if (col.type === 'count') {
                      return (
                        <td key={col.key} className="px-4 py-3 text-right font-mono">
                          {Number(totals[col.key] || 0)}
                        </td>
                      );
                    }
                    if (col.type === 'profit') {
                      const num = Number(totals[col.key] || 0);
                      return (
                        <td
                          key={col.key}
                          className={`px-4 py-3 text-right font-mono ${
                            num < 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatINR(num)}
                        </td>
                      );
                    }
                    return (
                      <td key={col.key} className="px-4 py-3 text-right font-mono">
                        {formatINR(totals[col.key] || 0)}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
