import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';
import AdminVendorTxnModal from './AdminVendorTxnModal';

const TYPE_BADGE_MAP = {
  ADD_PAYMENT: 'bg-emerald-100 text-emerald-800',
  PULL_PAYMENT: 'bg-rose-100 text-rose-800',
  ADD_CREDIT: 'bg-amber-100 text-amber-800',
  SETTLE_CREDIT: 'bg-sky-100 text-sky-800',
  RECHARGE_DEBIT: 'bg-slate-100 text-slate-700',
  RECHARGE_REFUND: 'bg-indigo-100 text-indigo-800',
};

export default function AdminVendorTransactionsSection({
  vendors = [],
  onDataUpdated,
  onBanner,
}) {
  const [vendorId, setVendorId] = useState('');
  const [txnType, setTxnType] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [transactions, setTransactions] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const limit = 25;

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, limit };
      if (vendorId) params.vendor_id = vendorId;
      if (txnType && txnType !== 'ALL') params.txn_type = txnType;
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
      if (search.trim()) params.search = search.trim();

      const { data } = await client.get('/admin/vendors/transactions', { params });
      setTransactions(data.transactions || []);
      setTotal(Number(data.total || 0));
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load vendor transactions') });
    } finally {
      setLoading(false);
    }
  }, [vendorId, txnType, dateFrom, dateTo, search, page, onBanner]);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Vendor TXN — Add / Pull Ledger</h2>
            <p className="text-xs text-slate-500">
              Audit trail of all vendor payments added/pulled, credits taken/settled, and recharge debits/refunds.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800"
          >
            + Add / Pull Vendor Payment
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Vendor</label>
            <select
              value={vendorId}
              onChange={(e) => {
                setVendorId(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} — {v.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Type</label>
            <select
              value={txnType}
              onChange={(e) => {
                setTxnType(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="ALL">All Types</option>
              <option value="ADD_PAYMENT">ADD_PAYMENT</option>
              <option value="PULL_PAYMENT">PULL_PAYMENT</option>
              <option value="ADD_CREDIT">ADD_CREDIT</option>
              <option value="SETTLE_CREDIT">SETTLE_CREDIT</option>
              <option value="RECHARGE_DEBIT">RECHARGE_DEBIT</option>
              <option value="RECHARGE_REFUND">RECHARGE_REFUND</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Search UTR / Remark</label>
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="UTR, remark..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setVendorId('');
              setTxnType('ALL');
              setDateFrom('');
              setDateTo('');
              setSearch('');
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Reset
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading vendor ledger...</div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No vendor transactions found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">ID</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Timestamp (IST)</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Type</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Opening Bal</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Closing Bal</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">UTR / Ref</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Remark</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {transactions.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-bold text-slate-700">#{row.id}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                      {row.vendor_name}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          TYPE_BADGE_MAP[row.txn_type] || 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {row.txn_type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(row.amount)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600 whitespace-nowrap">
                      {formatINR(row.opening_bal)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {formatINR(row.closing_bal)}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      {row.utr_ref || '-'}
                    </td>
                    <td className="px-4 py-3 text-slate-600 max-w-xs truncate" title={row.remark || ''}>
                      {row.remark || '-'}
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {row.created_by_name || 'System'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <div>
            Showing {transactions.length} of {total} record(s) · Page {page} of {totalPages}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-300 px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded border border-slate-300 px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      <AdminVendorTxnModal
        isOpen={modalOpen}
        vendors={vendors}
        onClose={() => setModalOpen(false)}
        onSuccess={async (msg) => {
          onBanner?.({ type: 'success', text: msg });
          await fetchTransactions();
          await onDataUpdated?.();
        }}
        onError={(errMsg) => onBanner?.({ type: 'error', text: errMsg })}
      />
    </div>
  );
}
