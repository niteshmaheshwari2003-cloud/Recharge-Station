import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import StatusBadge from '../StatusBadge';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';
import AdminVendorTxnModal from './AdminVendorTxnModal';

export default function AdminVendorReportsSection({
  mode = 'due', // 'due' | 'low-bal' | 'req-res'
  vendors = [],
  onDataUpdated,
  onBanner,
}) {
  const [rows, setRows] = useState([]);
  const [totalDue, setTotalDue] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filterVendorId, setFilterVendorId] = useState('');
  const [search, setSearch] = useState('');
  const [txnModal, setTxnModal] = useState(null);
  const [refreshingId, setRefreshingId] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (mode === 'due') {
        const { data } = await client.get('/admin/vendors/due-amount');
        setRows(data.vendors || []);
        setTotalDue(Number(data.total_due_amount || 0));
      } else if (mode === 'low-bal') {
        const { data } = await client.get('/admin/vendors/low-balance');
        setRows(data.vendors || []);
      } else {
        const params = { limit: 100 };
        if (filterVendorId) params.vendor_id = filterVendorId;
        if (search.trim()) params.search = search.trim();
        const { data } = await client.get('/admin/vendors/request-response', { params });
        setRows(data.logs || []);
      }
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load vendor report') });
    } finally {
      setLoading(false);
    }
  }, [mode, filterVendorId, search, onBanner]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleRefreshBal(v) {
    setRefreshingId(v.id);
    try {
      const { data } = await client.post(`/admin/vendors/${v.id}/refresh-balance`);
      onBanner?.({
        type: 'success',
        text: `${v.name} live balance updated: ${formatINR(data.v_bal_inr)}.`,
      });
      await loadData();
      await onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to refresh balance') });
    } finally {
      setRefreshingId(null);
    }
  }

  if (mode === 'due') {
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase text-amber-800">
              Total Credit Due / Payable to Vendors
            </div>
            <div className="mt-1 text-2xl font-extrabold font-mono text-amber-900">
              {formatINR(totalDue)}
            </div>
          </div>
          <div className="text-xs text-amber-800 font-medium">
            {rows.length} vendor(s) with outstanding credit (CreditBal &gt; 0)
          </div>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading due balances...</div>
          ) : rows.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No pending credit/udhaar dues with any vendor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">VId</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor Name</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Balance(INR)</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">vBal(INR)</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">CreditBal Due</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rows.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-bold text-slate-700">#{v.id}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{v.name}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                        {formatINR(v.balance_inr)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">
                        {formatINR(v.v_bal_inr)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-extrabold text-amber-700">
                        {formatINR(v.credit_bal)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setTxnModal({ vendor: v, type: 'SETTLE_CREDIT' })}
                          className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                        >
                          Settle Credit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <AdminVendorTxnModal
          vendor={txnModal?.vendor}
          initialType={txnModal?.type || 'SETTLE_CREDIT'}
          onClose={() => setTxnModal(null)}
          onSuccess={async (msg) => {
            onBanner?.({ type: 'success', text: msg });
            await loadData();
            await onDataUpdated?.();
          }}
          onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
        />
      </div>
    );
  }

  if (mode === 'low-bal') {
    return (
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">Low Vendor Balance Alerts</h2>
          <p className="text-xs text-slate-500">
            Vendors where Balance(INR) or live vBal(INR) has fallen below Low Balance Alert threshold.
          </p>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Checking vendor balances...</div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-emerald-700 font-medium">
            All vendors are above their low-balance threshold.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">VId</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor Name</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Balance(INR)</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">vBal(INR)</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Alert Threshold</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((v) => (
                  <tr key={v.id} className="bg-rose-50/40 hover:bg-rose-50">
                    <td className="px-4 py-3 font-mono font-bold text-slate-700">#{v.id}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{v.name}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-rose-700">
                      {formatINR(v.balance_inr)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-rose-700">
                      {formatINR(v.v_bal_inr)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {formatINR(v.low_bal_alert)}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={refreshingId === v.id}
                        onClick={() => handleRefreshBal(v)}
                        className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50"
                      >
                        {refreshingId === v.id ? 'Syncing...' : '↻ Refresh'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTxnModal({ vendor: v, type: 'ADD_PAYMENT' })}
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        + Add Payment
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AdminVendorTxnModal
          vendor={txnModal?.vendor}
          initialType={txnModal?.type || 'ADD_PAYMENT'}
          onClose={() => setTxnModal(null)}
          onSuccess={async (msg) => {
            onBanner?.({ type: 'success', text: msg });
            await loadData();
            await onDataUpdated?.();
          }}
          onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <h2 className="text-sm font-bold text-slate-900">Vendor Request / Response Logs</h2>
          <p className="text-xs text-slate-500">
            Raw per-vendor attempt requests and supplier API responses with exact IST timestamps.
          </p>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor</label>
          <select
            value={filterVendorId}
            onChange={(e) => setFilterVendorId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="">All Vendors</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Search</label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Mobile, OurTxnId, Response..."
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading vendor logs...</div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No vendor attempt logs found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-max w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Attempt</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">OurTxnId</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Number</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-3 py-3 text-right font-semibold text-slate-600">Amt</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Vendor Txn ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">OP Txn ID</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">ReqTime (IST)</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">ResTime (IST)</th>
                  <th className="px-3 py-3 text-left font-semibold text-slate-600">Response Msg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono font-bold text-slate-700">
                      P{r.priority_order} (#{r.id})
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                      {r.vendor_name || '-'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                      {r.our_txn_id || r.txn_id}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">
                      {r.mobile}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{r.operator}</td>
                    <td className="px-3 py-2.5 text-right font-bold whitespace-nowrap">
                      {formatINR(r.amount)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {r.vendor_txn_id || '-'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {r.op_txn_id || '-'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {formatDateTime(r.req_time)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {formatDateTime(r.res_time)}
                    </td>
                    <td
                      className="px-3 py-2.5 font-mono text-[11px] text-slate-600 max-w-xs truncate"
                      title={r.response_msg || ''}
                    >
                      {r.response_msg || '-'}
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
