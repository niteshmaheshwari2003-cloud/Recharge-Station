import { useState } from 'react';
import { downloadInvoicePdf } from '../api/client';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function InvoicesTable({ invoices, showUser = false, loading = false }) {
  const [downloadingId, setDownloadingId] = useState(null);
  const [error, setError] = useState('');

  async function handleDownload(inv) {
    setError('');
    setDownloadingId(inv.id);
    try {
      const invNo = inv.invoice_no || inv.invoice_number || inv.id;
      await downloadInvoicePdf(inv.id, `invoice-${invNo}.pdf`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to download PDF invoice'));
    } finally {
      setDownloadingId(null);
    }
  }

  if (loading) {
    return <div className="py-10 text-center text-sm text-slate-500">Loading invoices...</div>;
  }

  if (!invoices || invoices.length === 0) {
    return <div className="py-10 text-center text-sm text-slate-500">No GST invoices found.</div>;
  }

  return (
    <div>
      {error && (
        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-3 text-left font-semibold text-slate-600">Invoice No</th>
              {showUser && (
                <th className="px-4 py-3 text-left font-semibold text-slate-600">Partner</th>
              )}
              <th className="px-4 py-3 text-left font-semibold text-slate-600">Month</th>
              <th className="px-4 py-3 text-right font-semibold text-slate-600">Subtotal</th>
              <th className="px-4 py-3 text-right font-semibold text-slate-600">GST (18%)</th>
              <th className="px-4 py-3 text-right font-semibold text-slate-600">Total</th>
              <th className="px-4 py-3 text-left font-semibold text-slate-600">Created</th>
              <th className="px-4 py-3 text-right font-semibold text-slate-600">PDF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {invoices.map((inv) => (
              <tr key={inv.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-700">
                  {inv.invoice_number}
                </td>
                {showUser && (
                  <td className="px-4 py-3 text-slate-700">
                    {inv.user_name || `User #${inv.user_id}`}
                  </td>
                )}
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
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleDownload(inv)}
                    disabled={downloadingId === inv.id}
                    className="inline-flex items-center rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {downloadingId === inv.id ? 'Downloading...' : 'Download PDF'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
