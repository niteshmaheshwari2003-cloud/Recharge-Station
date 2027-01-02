import { useCallback, useEffect, useMemo, useState } from 'react';
import client, { downloadInvoicePdf } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import StatusBadge from '../StatusBadge';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

function getInvoiceTypeLabel(inv) {
  if (inv?.type_label) return inv.type_label;
  return String(inv?.invoice_type || '').toUpperCase() === 'WITHOUT_GST' ||
    String(inv?.gst_mode || '').toUpperCase() === 'WITHOUT_GST'
    ? 'Without GST Statement'
    : 'GST Tax Invoice';
}

function isWithoutGstInvoice(inv) {
  return (
    String(inv?.invoice_type || '').toUpperCase() === 'WITHOUT_GST' ||
    String(inv?.gst_mode || '').toUpperCase() === 'WITHOUT_GST'
  );
}

export default function RetailerInvoicesReceiptsSection({ onBanner }) {
  const { user } = useAuth();
  const [subTab, setSubTab] = useState('invoices');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [invoices, setInvoices] = useState([]);
  const [apiGstMode, setApiGstMode] = useState('');
  const [receipts, setReceipts] = useState([]);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [loadingReceipts, setLoadingReceipts] = useState(true);
  const [invoiceError, setInvoiceError] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);
  const [previewLoadingId, setPreviewLoadingId] = useState(null);
  const [previewInvoice, setPreviewInvoice] = useState(null);
  const [printReceipt, setPrintReceipt] = useState(null);

  const userGstMode = String(apiGstMode || user?.gst_mode || 'P2P').toUpperCase();

  const loadInvoices = useCallback(async () => {
    setLoadingInvoices(true);
    setInvoiceError('');
    try {
      const { data } = await client.get('/user/invoices');
      setInvoices(Array.isArray(data?.invoices) ? data.invoices : []);
      if (data?.gst_mode) {
        setApiGstMode(String(data.gst_mode).toUpperCase());
      }
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Failed to load invoices');
      setInvoiceError(msg);
      setInvoices([]);
      onBanner?.({ type: 'error', text: msg });
    } finally {
      setLoadingInvoices(false);
    }
  }, [onBanner]);

  const loadReceipts = useCallback(async () => {
    setLoadingReceipts(true);
    try {
      const { data } = await client.get('/retailer/reports/receipts');
      setReceipts(Array.isArray(data?.receipts) ? data.receipts : []);
    } catch (err) {
      setReceipts([]);
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load receipts') });
    } finally {
      setLoadingReceipts(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadInvoices();
    loadReceipts();
  }, [loadInvoices, loadReceipts]);

  const filteredInvoices = useMemo(() => {
    if (typeFilter === 'ALL') return invoices;
    return invoices.filter((inv) =>
      typeFilter === 'WITHOUT_GST' ? isWithoutGstInvoice(inv) : !isWithoutGstInvoice(inv)
    );
  }, [invoices, typeFilter]);

  async function handlePreviewInvoice(inv) {
    setPreviewLoadingId(inv.id);
    try {
      const { data } = await client.get(`/user/invoices/${encodeURIComponent(inv.id)}/preview`);
      if (data?.preview) {
        setPreviewInvoice(data.preview);
      } else {
        onBanner?.({ type: 'error', text: 'Invoice preview details unavailable.' });
      }
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load invoice preview') });
    } finally {
      setPreviewLoadingId(null);
    }
  }

  async function handleDownloadPdf(inv) {
    if (!inv?.id) return;
    setDownloadingId(inv.id);
    try {
      const invNo = inv.invoice_no || inv.invoice_number || inv.id;
      await downloadInvoicePdf(inv.id, `invoice-${invNo}.pdf`, '/user/invoices');
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to download PDF invoice') });
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-sm">
          <button
            type="button"
            onClick={() => setSubTab('invoices')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'invoices' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Invoice History ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('receipts')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'receipts' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Transaction &amp; Wallet-Load Receipts ({receipts.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
              userGstMode === 'WITHOUT_GST'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-indigo-200 bg-indigo-50 text-indigo-800'
            }`}
          >
            <span>GST Mode: {userGstMode}</span>
            <span className="font-normal opacity-75">— Managed by Admin</span>
          </span>
        </div>
      </div>

      {subTab === 'invoices' && (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                GST Tax Invoices &amp; Without GST Statements
              </h2>
              <p className="text-[11px] text-slate-500">
                {userGstMode === 'WITHOUT_GST'
                  ? 'Without GST billing mode — monthly wallet & fund load statements without GST breakup.'
                  : 'Inclusive 18% GST tax invoices computed from your billing mode and monthly wallet loads.'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
              >
                <option value="ALL">All Types</option>
                <option value="WITH_GST">GST Tax Invoice</option>
                <option value="WITHOUT_GST">Without GST Statement</option>
              </select>
              <button
                type="button"
                onClick={loadInvoices}
                disabled={loadingInvoices}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingInvoices ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </div>

          {invoiceError && (
            <div className="mx-5 mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
              {invoiceError}
            </div>
          )}

          {loadingInvoices ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading invoices...</div>
          ) : filteredInvoices.length === 0 ? (
            <div className="py-14 px-4 text-center space-y-2">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
              </div>
              <p className="text-sm font-semibold text-slate-700">No invoices generated yet.</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Your monthly GST Tax Invoices or Without GST Statements will appear here automatically
                once approved wallet loads or monthly billing records are available.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Invoice No.</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Month / Date</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Type</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Total Amount</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Taxable Value</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">GST Amount</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredInvoices.map((inv) => {
                    const withoutGst = isWithoutGstInvoice(inv);
                    const taxTypeLabel = inv.is_intra_state ? '9% CGST + 9% SGST' : '18% IGST';
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono font-semibold text-indigo-700 whitespace-nowrap">
                          {inv.invoice_number}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800">{inv.month}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatDateTime(inv.created_at)}
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              withoutGst
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-indigo-200 bg-indigo-50 text-indigo-800'
                            }`}
                          >
                            {getInvoiceTypeLabel(inv)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-slate-900 whitespace-nowrap">
                          {formatINR(inv.total_amount)}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700 whitespace-nowrap">
                          {withoutGst ? '-' : formatINR(inv.taxable_value ?? inv.subtotal)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {withoutGst ? (
                            <span className="text-slate-500">₹0.00 (No GST)</span>
                          ) : (
                            <div>
                              <div className="font-semibold text-slate-800">
                                {formatINR(inv.gst_amount)}
                              </div>
                              <div className="text-[10px] text-slate-500">{taxTypeLabel}</div>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <StatusBadge status={inv.status || 'ISSUED'} />
                        </td>
                        <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handlePreviewInvoice(inv)}
                            disabled={previewLoadingId === inv.id}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {previewLoadingId === inv.id ? 'Opening...' : 'View'}
                          </button>
                          <button
                            type="button"
                            disabled={downloadingId === inv.id}
                            onClick={() => handleDownloadPdf(inv)}
                            className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {downloadingId === inv.id ? 'Downloading...' : 'Download PDF'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {subTab === 'receipts' && (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Printable Transaction &amp; Wallet-Load Receipts
            </h2>
            <span className="text-xs text-slate-500">{receipts.length} receipt(s)</span>
          </div>
          {loadingReceipts ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading receipts...</div>
          ) : receipts.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">No receipts found yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Receipt No</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Type</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Details</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {receipts.map((rec, idx) => (
                    <tr key={`${rec.receipt_no}-${idx}`} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                        {rec.receipt_no}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            rec.receipt_type === 'WALLET_LOAD'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {rec.receipt_type}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-800">{rec.title}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{rec.subtitle}</div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-slate-900">
                        {formatINR(rec.amount)}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={rec.status} />
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                        {formatDateTime(rec.date)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setPrintReceipt(rec)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Print Receipt
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {previewInvoice && (() => {
        const tb = previewInvoice.tax_breakdown || {};
        const isWithoutGst = isWithoutGstInvoice(previewInvoice) || tb.invoice_type === 'WITHOUT_GST';
        const buyer = previewInvoice.buyer || {};
        const seller = previewInvoice.seller || {};
        const walletLoads = Array.isArray(previewInvoice.wallet_loads)
          ? previewInvoice.wallet_loads
          : [];

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-4 py-6 overflow-y-auto">
            <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl border border-slate-300 space-y-4 my-auto">
              <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
                    {isWithoutGst
                      ? 'Without GST Statement — Wallet Credit Summary'
                      : 'Tax Invoice (Original for Recipient)'}
                  </div>
                  <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">
                    {previewInvoice.invoice_number}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  className="rounded-lg px-2.5 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100 print:hidden"
                >
                  ×
                </button>
              </div>

              {isWithoutGst ? (
                <div className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-slate-300 bg-slate-50 p-4">
                    <div>
                      <div className="font-bold uppercase text-slate-500 mb-1">Account Holder</div>
                      <div className="font-bold text-slate-900 text-sm">
                        {buyer.company_name || buyer.name || previewInvoice.user_name}
                      </div>
                      <div className="text-slate-700">Partner: {buyer.name || previewInvoice.user_name}</div>
                      {(buyer.email || previewInvoice.user_email) && (
                        <div className="text-slate-600">{buyer.email || previewInvoice.user_email}</div>
                      )}
                      {buyer.phone && <div className="text-slate-600">Phone: {buyer.phone}</div>}
                    </div>
                    <div className="sm:text-right space-y-1">
                      <div className="font-bold uppercase text-slate-500 mb-1">Statement Details</div>
                      <div>
                        Billing Month: <strong>{previewInvoice.month}</strong>
                      </div>
                      <div>
                        Statement Date: <strong>{formatDateTime(previewInvoice.created_at)}</strong>
                      </div>
                      <div>
                        Billing Mode: <strong className="text-amber-700">WITHOUT_GST (No GST)</strong>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <div className="text-[11px] font-semibold uppercase text-slate-500">
                        Total Amount Received
                      </div>
                      <div className="mt-1 text-base font-extrabold text-slate-900">
                        {formatINR(previewInvoice.total_amount)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <div className="text-[11px] font-semibold uppercase text-slate-500">
                        Net Wallet Credited
                      </div>
                      <div className="mt-1 text-base font-extrabold text-emerald-700">
                        {formatINR(previewInvoice.wallet_credit_total ?? previewInvoice.total_amount)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <div className="text-[11px] font-semibold uppercase text-slate-500">
                        Wallet Credit Entries
                      </div>
                      <div className="mt-1 text-base font-extrabold text-indigo-700">
                        {previewInvoice.fund_load_count || walletLoads.length}
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-300 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 border-b border-slate-300">
                        <tr>
                          <th className="px-3 py-2 text-left font-bold text-slate-700">Date</th>
                          <th className="px-3 py-2 text-left font-bold text-slate-700">Mode</th>
                          <th className="px-3 py-2 text-left font-bold text-slate-700">Reference / UTR</th>
                          <th className="px-3 py-2 text-left font-bold text-slate-700">Remarks</th>
                          <th className="px-3 py-2 text-right font-bold text-slate-700">Wallet Credit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {walletLoads.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                              Consolidated Without GST wallet credit summary for {previewInvoice.month}.
                            </td>
                          </tr>
                        ) : (
                          walletLoads.map((item, idx) => (
                            <tr key={`${item.id}-${idx}`}>
                              <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                                {formatDateTime(item.date)}
                              </td>
                              <td className="px-3 py-2 font-semibold text-slate-800">{item.mode}</td>
                              <td className="px-3 py-2 font-mono text-slate-700">{item.reference}</td>
                              <td className="px-3 py-2 text-slate-600">{item.remark}</td>
                              <td className="px-3 py-2 text-right font-bold text-slate-900">
                                {formatINR(item.amount)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 text-xs">
                  {/* Tally-Style Bordered Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 border border-slate-400 divide-y sm:divide-y-0 sm:divide-x divide-slate-400">
                    <div className="p-3.5 space-y-2.5">
                      <div className="border-b border-slate-300 pb-2.5">
                        <div className="text-[10px] font-bold uppercase text-slate-500">Supplier</div>
                        <div className="font-extrabold text-sm text-slate-900">{seller.name}</div>
                        <div className="text-slate-700">{seller.address}</div>
                        <div className="text-slate-800 font-semibold">
                          GSTIN/UIN: <span className="font-mono">{seller.gstin}</span>
                        </div>
                        <div className="text-slate-700">
                          State Name: {seller.state}
                          {seller.state_code ? `, Code: ${seller.state_code}` : ''}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase text-slate-500">
                          Buyer (Bill To)
                        </div>
                        <div className="font-bold text-sm text-slate-900">
                          {buyer.company_name || buyer.name || previewInvoice.user_name}
                        </div>
                        {buyer.address && <div className="text-slate-700">{buyer.address}</div>}
                        <div className="text-slate-800 font-semibold">
                          GSTIN/UIN: <span className="font-mono">{buyer.gstin || 'Unregistered'}</span>
                        </div>
                        <div className="text-slate-700">
                          Place of Supply: {buyer.state || seller.state}
                          {buyer.state_code ? ` (Code: ${buyer.state_code})` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 divide-x divide-y divide-slate-300 text-[11px]">
                      <div className="p-2.5">
                        <div className="text-slate-500">Invoice No.</div>
                        <div className="font-mono font-bold text-slate-900 mt-0.5">
                          {previewInvoice.invoice_number}
                        </div>
                      </div>
                      <div className="p-2.5">
                        <div className="text-slate-500">Dated</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {formatDateTime(previewInvoice.created_at)}
                        </div>
                      </div>
                      <div className="p-2.5">
                        <div className="text-slate-500">Billing Month</div>
                        <div className="font-semibold text-slate-900 mt-0.5">{previewInvoice.month}</div>
                      </div>
                      <div className="p-2.5">
                        <div className="text-slate-500">GST Mode</div>
                        <div className="font-bold text-indigo-700 mt-0.5">
                          {tb.gst_mode || previewInvoice.gst_mode}
                        </div>
                      </div>
                      <div className="p-2.5">
                        <div className="text-slate-500">Supply Type</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {tb.is_intra_state ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}
                        </div>
                      </div>
                      <div className="p-2.5">
                        <div className="text-slate-500">Wallet Loads / Txns</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {previewInvoice.fund_load_count || 0} loads / {previewInvoice.txn_count || 0} txns
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Tally Tax Table */}
                  <div className="border border-slate-400 overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 border-b border-slate-400">
                        <tr>
                          <th className="px-3 py-2 text-left font-bold text-slate-800 border-r border-slate-300">
                            Sl
                          </th>
                          <th className="px-3 py-2 text-left font-bold text-slate-800 border-r border-slate-300">
                            Description of Services
                          </th>
                          <th className="px-3 py-2 text-center font-bold text-slate-800 border-r border-slate-300">
                            HSN/SAC
                          </th>
                          <th className="px-3 py-2 text-right font-bold text-slate-800">
                            Amount (₹)
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-300">
                        <tr>
                          <td className="px-3 py-2.5 border-r border-slate-300">1</td>
                          <td className="px-3 py-2.5 border-r border-slate-300">
                            <div className="font-semibold text-slate-900">
                              Prepaid Recharge &amp; Wallet Top-up Services ({previewInvoice.month})
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Inclusive 18% GST back-calculation: Taxable = Total / 1.18
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono border-r border-slate-300">
                            {seller.sac || '9984'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                            {formatINR(tb.taxable_value ?? tb.subtotal)}
                          </td>
                        </tr>
                        {tb.is_intra_state ? (
                          <>
                            <tr>
                              <td className="px-3 py-2 border-r border-slate-300" />
                              <td className="px-3 py-2 border-r border-slate-300 text-right font-semibold text-slate-700">
                                Output CGST @ 9%
                              </td>
                              <td className="px-3 py-2 border-r border-slate-300 text-center text-slate-500">
                                9%
                              </td>
                              <td className="px-3 py-2 text-right font-medium text-slate-900">
                                {formatINR(tb.cgst_amount ?? tb.cgst_9)}
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-2 border-r border-slate-300" />
                              <td className="px-3 py-2 border-r border-slate-300 text-right font-semibold text-slate-700">
                                Output SGST @ 9%
                              </td>
                              <td className="px-3 py-2 border-r border-slate-300 text-center text-slate-500">
                                9%
                              </td>
                              <td className="px-3 py-2 text-right font-medium text-slate-900">
                                {formatINR(tb.sgst_amount ?? tb.sgst_9)}
                              </td>
                            </tr>
                          </>
                        ) : (
                          <tr>
                            <td className="px-3 py-2 border-r border-slate-300" />
                            <td className="px-3 py-2 border-r border-slate-300 text-right font-semibold text-slate-700">
                              Output IGST @ 18%
                            </td>
                            <td className="px-3 py-2 border-r border-slate-300 text-center text-slate-500">
                              18%
                            </td>
                            <td className="px-3 py-2 text-right font-medium text-slate-900">
                              {formatINR(tb.igst_amount)}
                            </td>
                          </tr>
                        )}
                        <tr>
                          <td className="px-3 py-2 border-r border-slate-300" />
                          <td className="px-3 py-2 border-r border-slate-300 text-right font-semibold text-slate-700">
                            Round Off
                          </td>
                          <td className="px-3 py-2 border-r border-slate-300 text-center text-slate-400">
                            -
                          </td>
                          <td className="px-3 py-2 text-right font-medium text-slate-900">
                            {formatINR(tb.round_off ?? previewInvoice.round_off ?? 0)}
                          </td>
                        </tr>
                        <tr className="bg-slate-100 font-extrabold text-sm">
                          <td className="px-3 py-2.5 border-r border-slate-300" colSpan={2}>
                            Total (Incl. 18% GST)
                          </td>
                          <td className="px-3 py-2.5 border-r border-slate-300 text-center text-xs font-semibold">
                            18%
                          </td>
                          <td className="px-3 py-2.5 text-right text-indigo-800">
                            {formatINR(tb.total_amount ?? previewInvoice.total_amount)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {tb.amount_in_words && (
                    <div className="border border-slate-300 bg-slate-50 px-3.5 py-2 flex flex-wrap justify-between gap-2">
                      <span>
                        Amount Chargeable (in words): <strong>{tb.amount_in_words}</strong>
                      </span>
                      <span className="text-slate-500">E. &amp; O.E</span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2 print:hidden">
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  Print
                </button>
                <button
                  type="button"
                  disabled={downloadingId === previewInvoice.id}
                  onClick={() => handleDownloadPdf(previewInvoice)}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {downloadingId === previewInvoice.id ? 'Downloading...' : 'Download PDF'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {printReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Recharge Station Receipt</h3>
                <p className="text-xs font-mono text-slate-500">{printReceipt.receipt_no}</p>
              </div>
              <button
                type="button"
                onClick={() => setPrintReceipt(null)}
                className="rounded px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100 print:hidden"
              >
                ×
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Description:</span>
                <span className="font-semibold text-slate-900">{printReceipt.title}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Reference:</span>
                <span className="font-mono text-slate-800">{printReceipt.txn_id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Details:</span>
                <span className="font-mono text-slate-700">{printReceipt.subtitle}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Date &amp; Time:</span>
                <span className="text-slate-800">{formatDateTime(printReceipt.date)}</span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                <span className="font-bold text-slate-700">Amount:</span>
                <span className="text-base font-bold text-slate-900">
                  {formatINR(printReceipt.amount)}
                </span>
              </div>
              {printReceipt.commission > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Commission Earned:</span>
                  <span className="font-semibold text-emerald-700">
                    +{formatINR(printReceipt.commission)}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Status:</span>
                <StatusBadge status={printReceipt.status} />
              </div>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => setPrintReceipt(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Print Receipt
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
