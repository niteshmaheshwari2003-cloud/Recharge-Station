import { useCallback, useEffect, useState } from 'react';
import client, { downloadInvoicePdf } from '../../api/client';
import { useAutoRefresh } from '../../context/AutoRefreshContext';
import AutoRefreshControl from '../AutoRefreshControl';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

function getDefaultPreviousMonth() {
  const now = new Date();
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return prev.toISOString().slice(0, 7);
}

export default function AdminSettingInvoicesSection({ users = [], onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [filters, setFilters] = useState({
    user_id: '',
    month: '',
    date_from: '',
    date_to: '',
    search: '',
  });
  const [applied, setApplied] = useState(filters);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState(null);
  const [previewLoadingId, setPreviewLoadingId] = useState(null);
  const [previewData, setPreviewData] = useState(null);
  const [batchMonth, setBatchMonth] = useState(getDefaultPreviousMonth);
  const [generatingBatch, setGeneratingBatch] = useState(false);

  const fetchInvoices = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = {};
        if (applied.user_id) params.user_id = applied.user_id;
        if (applied.month) params.month = applied.month;
        if (applied.date_from) params.date_from = applied.date_from;
        if (applied.date_to) params.date_to = applied.date_to;
        if (applied.search.trim()) params.search = applied.search.trim();
        const { data } = await client.get('/invoices', { params });
        setInvoices(data.invoices || []);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load invoices') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [applied, onBanner]
  );

  useEffect(() => {
    fetchInvoices(false);
  }, [fetchInvoices]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      fetchInvoices(!refreshEvent.manual);
    }
  }, [refreshEvent, fetchInvoices]);

  async function handlePreview(inv) {
    setPreviewLoadingId(inv.id);
    try {
      const { data } = await client.get(`/invoices/${inv.id}/preview`);
      setPreviewData(data.preview);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load invoice preview') });
    } finally {
      setPreviewLoadingId(null);
    }
  }

  async function handleDownload(inv) {
    setDownloadingId(inv.id);
    try {
      const invNo = inv.invoice_no || inv.invoice_number || inv.id;
      await downloadInvoicePdf(inv.id, `invoice-${invNo}.pdf`);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to download PDF invoice') });
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleGenerateMonthlyBatch(e) {
    e.preventDefault();
    if (!batchMonth) return;
    setGeneratingBatch(true);
    try {
      const { data } = await client.post('/admin/invoices/generate-monthly', {
        month: batchMonth,
      });
      onBanner?.({
        type: 'success',
        text:
          data?.message ||
          `Generated ${data?.generated_count || 0} invoice(s) for ${batchMonth}.`,
      });
      await fetchInvoices(false);
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to generate monthly invoices'),
      });
    } finally {
      setGeneratingBatch(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">View GST / Without GST Invoices</h2>
            <p className="text-xs text-slate-500">
              Filter by partner, billing month, or issue date, or generate monthly invoices from approved wallet loads.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleGenerateMonthlyBatch} className="flex items-center gap-2">
              <input
                type="month"
                value={batchMonth}
                onChange={(e) => setBatchMonth(e.target.value)}
                required
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={generatingBatch || !batchMonth}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {generatingBatch ? 'Generating...' : 'Generate Invoices'}
              </button>
            </form>
            <AutoRefreshControl refreshing={loading} />
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setApplied({ ...filters });
          }}
          className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Partner</label>
            <select
              value={filters.user_id}
              onChange={(e) => setFilters((f) => ({ ...f, user_id: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            >
              <option value="">All Partners</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  #{u.id} - {u.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Month</label>
            <input
              type="month"
              value={filters.month}
              onChange={(e) => setFilters((f) => ({ ...f, month: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={filters.date_from}
              onChange={(e) => setFilters((f) => ({ ...f, date_from: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={filters.date_to}
              onChange={(e) => setFilters((f) => ({ ...f, date_to: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Invoice / User Search
            </label>
            <input
              type="text"
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              placeholder="INV-202612..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Filter
            </button>
            <button
              type="button"
              onClick={() => {
                const empty = {
                  user_id: '',
                  month: '',
                  date_from: '',
                  date_to: '',
                  search: '',
                };
                setFilters(empty);
                setApplied(empty);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Reset
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading invoices...</div>
        ) : invoices.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No GST invoices match your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Invoice No</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Partner</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Month</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Subtotal</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">GST (18%)</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Total</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Created</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-700">
                      {inv.invoice_number}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {inv.user_name || `User #${inv.user_id}`}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{inv.month}</td>
                    <td className="px-4 py-3 text-right text-slate-700">
                      {formatINR(inv.subtotal)}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700">
                      {formatINR(inv.gst_amount)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {formatINR(inv.total_amount)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(inv.created_at)}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handlePreview(inv)}
                        disabled={previewLoadingId === inv.id}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {previewLoadingId === inv.id ? 'Opening...' : 'Preview / Print'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownload(inv)}
                        disabled={downloadingId === inv.id}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {downloadingId === inv.id ? 'Downloading...' : 'Download PDF'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {previewData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4 py-6 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                  Tax Invoice (GST)
                </div>
                <h3 className="text-lg font-bold text-slate-900 mt-0.5">
                  {previewData.invoice_number}
                </h3>
                <div className="text-xs text-slate-500">
                  Billing Month: {previewData.month} · Generated:{' '}
                  {formatDateTime(previewData.created_at)}
                </div>
              </div>
              <div className="text-right text-xs text-slate-600">
                <div className="font-bold text-slate-900">{previewData.seller?.name}</div>
                <div>GSTIN: {previewData.seller?.gstin}</div>
                <div>State: {previewData.seller?.state}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl bg-slate-50 p-4 border border-slate-200 text-xs">
              <div>
                <div className="font-bold uppercase text-slate-500 mb-1">Billed To</div>
                <div className="font-semibold text-slate-900 text-sm">
                  {previewData.user_name || `User #${previewData.user_id}`}
                </div>
                {previewData.user_company && (
                  <div className="text-slate-600">{previewData.user_company}</div>
                )}
                {previewData.user_email && (
                  <div className="text-slate-600">{previewData.user_email}</div>
                )}
                {previewData.user_phone && (
                  <div className="text-slate-600">Phone: {previewData.user_phone}</div>
                )}
              </div>
              <div className="sm:text-right">
                <div className="font-bold uppercase text-slate-500 mb-1">Summary</div>
                <div className="text-slate-700">
                  Successful Recharges: <strong>{previewData.txn_count}</strong>
                </div>
                <div className="text-slate-700">
                  Settled Volume: <strong>{formatINR(previewData.txn_volume)}</strong>
                </div>
              </div>
            </div>

            <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
              <thead className="bg-slate-100">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-700">
                    Particulars
                  </th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-700">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="px-4 py-2.5 text-slate-700">
                    {previewData.invoice_type === 'WITHOUT_GST'
                      ? `Total Wallet Credit / Bill of Supply (${previewData.month})`
                      : `Taxable Recharge / Wallet Credit Value (${previewData.month})`}
                  </td>
                  <td className="px-4 py-2.5 text-right font-medium text-slate-900">
                    {formatINR(
                      previewData.invoice_type === 'WITHOUT_GST'
                        ? previewData.total_amount
                        : previewData.tax_breakdown?.taxable_value ?? previewData.tax_breakdown?.subtotal
                    )}
                  </td>
                </tr>
                {previewData.invoice_type !== 'WITHOUT_GST' && (
                  previewData.tax_breakdown?.is_intra_state !== false ? (
                    <>
                      <tr>
                        <td className="px-4 py-2.5 text-slate-700">CGST (9%)</td>
                        <td className="px-4 py-2.5 text-right text-slate-800">
                          {formatINR(previewData.tax_breakdown?.cgst_9)}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 text-slate-700">SGST (9%)</td>
                        <td className="px-4 py-2.5 text-right text-slate-800">
                          {formatINR(previewData.tax_breakdown?.sgst_9)}
                        </td>
                      </tr>
                    </>
                  ) : (
                    <tr>
                      <td className="px-4 py-2.5 text-slate-700">IGST (18%)</td>
                      <td className="px-4 py-2.5 text-right text-slate-800">
                        {formatINR(previewData.tax_breakdown?.igst_amount)}
                      </td>
                    </tr>
                  )
                )}
                {previewData.invoice_type !== 'WITHOUT_GST' && (
                  <tr>
                    <td className="px-4 py-2.5 text-slate-700">Round Off</td>
                    <td className="px-4 py-2.5 text-right text-slate-800">
                      {formatINR(previewData.tax_breakdown?.round_off || 0)}
                    </td>
                  </tr>
                )}
                <tr className="bg-indigo-50/60 font-bold text-sm">
                  <td className="px-4 py-3 text-slate-900">
                    {previewData.invoice_type === 'WITHOUT_GST'
                      ? 'Total Amount Received (Without GST)'
                      : 'Grand Total (Incl. 18% GST)'}
                  </td>
                  <td className="px-4 py-3 text-right text-indigo-700">
                    {formatINR(previewData.tax_breakdown?.total_amount)}
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Print Invoice
              </button>
              <button
                type="button"
                onClick={() => handleDownload(previewData)}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Download PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
