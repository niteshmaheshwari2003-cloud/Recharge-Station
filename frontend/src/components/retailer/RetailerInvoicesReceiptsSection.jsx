import { useCallback, useEffect, useState } from 'react';
import client, { downloadInvoicePdf } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import StatusBadge from '../StatusBadge';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

export default function RetailerInvoicesReceiptsSection({ onBanner }) {
  const { user } = useAuth();
  const userGstMode = String(user?.gst_mode || 'P2P').toUpperCase();
  const [subTab, setSubTab] = useState('invoices');
  const [invoices, setInvoices] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [loadingReceipts, setLoadingReceipts] = useState(true);
  const [downloadingId, setDownloadingId] = useState(null);
  const [previewInvoice, setPreviewInvoice] = useState(null);
  const [printReceipt, setPrintReceipt] = useState(null);

  const loadInvoices = useCallback(async () => {
    setLoadingInvoices(true);
    try {
      const { data } = await client.get('/invoices');
      setInvoices(data.invoices || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load GST invoices') });
    } finally {
      setLoadingInvoices(false);
    }
  }, [onBanner]);

  const loadReceipts = useCallback(async () => {
    setLoadingReceipts(true);
    try {
      const { data } = await client.get('/retailer/reports/receipts');
      setReceipts(data.receipts || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load receipts') });
    } finally {
      setLoadingReceipts(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadInvoices();
    loadReceipts();
  }, [loadInvoices, loadReceipts]);

  async function handlePreviewInvoice(inv) {
    try {
      const { data } = await client.get(`/invoices/${inv.id}/preview`);
      setPreviewInvoice(data.preview);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load invoice preview') });
    }
  }

  async function handleDownloadPdf(inv) {
    setDownloadingId(inv.id);
    try {
      await downloadInvoicePdf(inv.id, `${inv.invoice_number}.pdf`);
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
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              subTab === 'invoices' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Monthly GST Invoices ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('receipts')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
              subTab === 'receipts' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Transaction & Wallet-Load Receipts ({receipts.length})
          </button>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800">
          <span>GST Mode: {userGstMode}</span>
          <span className="font-normal text-indigo-600">— Managed by Admin</span>
        </span>
      </div>

      {subTab === 'invoices' && (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Monthly GST Invoices</h2>
            <span className="text-xs text-slate-500">{invoices.length} invoice(s)</span>
          </div>
          {loadingInvoices ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading GST invoices...</div>
          ) : invoices.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">No GST invoices found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">Invoice No</th>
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
                      <td className="px-4 py-3 font-mono font-semibold text-indigo-700">
                        {inv.invoice_number}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{inv.month}</td>
                      <td className="px-4 py-3 text-right text-slate-700">
                        {formatINR(inv.subtotal)}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">
                        {formatINR(inv.gst_amount)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-slate-900">
                        {formatINR(inv.total_amount)}
                      </td>
                      <td className="px-4 py-3 text-slate-500">
                        {formatDateTime(inv.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handlePreviewInvoice(inv)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Print Preview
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
                  ))}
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
              Printable Transaction & Wallet-Load Receipts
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

      {previewInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Tax Invoice · {previewInvoice.invoice_number}
                </h3>
                <p className="text-xs text-slate-500">
                  {previewInvoice.seller?.name} (GSTIN: {previewInvoice.seller?.gstin})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewInvoice(null)}
                className="rounded px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                ×
              </button>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-600">Billing Month:</span>
                <span className="font-semibold text-slate-900">{previewInvoice.month}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Transactions Volume:</span>
                <span className="font-semibold text-slate-900">
                  {previewInvoice.txn_count} txns ({formatINR(previewInvoice.txn_volume)})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Taxable Subtotal:</span>
                <span className="font-semibold text-slate-900">
                  {formatINR(previewInvoice.tax_breakdown?.subtotal)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">CGST (9%) + SGST (9%):</span>
                <span className="font-semibold text-slate-900">
                  {formatINR(previewInvoice.tax_breakdown?.cgst_9)} +{' '}
                  {formatINR(previewInvoice.tax_breakdown?.sgst_9)}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
                <span>Total Invoice Amount:</span>
                <span>{formatINR(previewInvoice.tax_breakdown?.total_amount)}</span>
              </div>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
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
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Print Invoice
              </button>
            </div>
          </div>
        </div>
      )}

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
                <span className="text-slate-500">Date & Time:</span>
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
