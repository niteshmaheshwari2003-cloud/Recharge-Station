import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { getSocket } from '../socket';
import StatusBadge from './StatusBadge';
import { resolveBankQrUrl } from './AdminCompanyBanksSection';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const PAYMENT_MODES = ['IMPS', 'NEFT', 'RTGS', 'UPI', 'CASH', 'OTHER'];

export default function RetailerFundsSection({ onBanner }) {
  const [autoWalletLoadEnabled, setAutoWalletLoadEnabled] = useState(false);
  const [virtualAccount, setVirtualAccount] = useState(null);
  const [vanTransactions, setVanTransactions] = useState([]);
  const [banks, setBanks] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  const [selectedBankId, setSelectedBankId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('IMPS');
  const [utrNumber, setUtrNumber] = useState('');
  const [userRemark, setUserRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedField, setCopiedField] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, banksRes, reqsRes] = await Promise.all([
        client.get('/retailer/fund-settings').catch(() => ({ data: { auto_wallet_load_enabled: false } })),
        client.get('/retailer/banks'),
        client.get('/retailer/fund-requests'),
      ]);
      const isAutoEnabled = Boolean(settingsRes.data?.auto_wallet_load_enabled);
      setAutoWalletLoadEnabled(isAutoEnabled);

      if (isAutoEnabled) {
        try {
          const vaRes = await client.get('/retailer/virtual-account');
          setVirtualAccount(vaRes.data.virtual_account || null);
          setVanTransactions(vaRes.data.transactions || []);
        } catch {
          setVirtualAccount(null);
          setVanTransactions([]);
        }
      } else {
        setVirtualAccount(null);
        setVanTransactions([]);
      }

      const bankList = banksRes.data.banks || [];
      setBanks(bankList);
      setRequests(reqsRes.data.fund_requests || []);
      setSelectedBankId((prev) => prev || (bankList[0]?.id ? String(bankList[0].id) : ''));
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load fund details') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;
    const handleSettingChange = (payload) => {
      if (payload?.auto_wallet_load_enabled !== undefined) {
        loadData();
      }
    };
    sock.on('fund-settings:updated', handleSettingChange);
    return () => {
      sock.off('fund-settings:updated', handleSettingChange);
    };
  }, [loadData]);

  async function copyValue(key, text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      setTimeout(() => setCopiedField(''), 1800);
    } catch {
      onBanner?.({ type: 'error', text: 'Clipboard copy not permitted by browser.' });
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/retailer/fund-requests', {
        bank_id: selectedBankId ? Number(selectedBankId) : null,
        amount: Number(amount),
        payment_mode: paymentMode,
        utr_number: utrNumber,
        user_remark: userRemark.trim(),
      });
      onBanner?.({
        type: 'success',
        text: `Fund request #${data.fund_request.id} submitted (${formatINR(
          data.fund_request.amount
        )}, UTR: ${data.fund_request.utr_number}).`,
      });
      setAmount('');
      setUtrNumber('');
      setUserRemark('');
      await loadData();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to submit fund request') });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {autoWalletLoadEnabled && (
      <div className="rounded-xl bg-gradient-to-br from-indigo-50 via-white to-emerald-50 p-6 border border-indigo-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Instant Auto Wallet Load (IMPS / NEFT / RTGS)
              </h2>
              <span className="rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                Zero-Touch
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Transfer via IMPS, NEFT, or RTGS only. Your wallet will be credited automatically
              within seconds—no UTR submission needed.
            </p>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Refresh Balance & Logs
          </button>
        </div>

        {virtualAccount ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-white p-3.5">
              <div className="text-slate-500 font-semibold">Virtual Account Number</div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <code className="font-mono text-sm font-bold text-indigo-700">
                  {virtualAccount.van_number}
                </code>
                <button
                  type="button"
                  onClick={() => copyValue('van-no', virtualAccount.van_number)}
                  className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  {copiedField === 'van-no' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5">
              <div className="text-slate-500 font-semibold">IFSC Code</div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <code className="font-mono text-sm font-bold text-slate-900">
                  {virtualAccount.ifsc_code}
                </code>
                <button
                  type="button"
                  onClick={() => copyValue('van-ifsc', virtualAccount.ifsc_code)}
                  className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {copiedField === 'van-ifsc' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5">
              <div className="text-slate-500 font-semibold">Bank Name</div>
              <div className="mt-1 text-sm font-bold text-slate-900">{virtualAccount.bank_name}</div>
              <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                Modes: {virtualAccount.allowed_modes}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5">
              <div className="text-slate-500 font-semibold">Beneficiary Name</div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 truncate">
                  {virtualAccount.account_holder_name}
                </span>
                <button
                  type="button"
                  onClick={() => copyValue('van-holder', virtualAccount.account_holder_name)}
                  className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
                >
                  {copiedField === 'van-holder' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-500">Generating your dedicated Virtual Account...</div>
        )}

        {vanTransactions.length > 0 && (
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs font-bold text-slate-800">
              Recent Auto-Load Credits
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold text-slate-600">Date</th>
                    <th className="px-3 py-2 text-left font-semibold text-slate-600">Mode</th>
                    <th className="px-3 py-2 text-left font-semibold text-slate-600">UTR</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-600">Amount</th>
                    <th className="px-3 py-2 text-left font-semibold text-slate-600">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vanTransactions.slice(0, 5).map((vt) => (
                    <tr key={vt.id}>
                      <td className="px-3 py-2 text-slate-600">{formatDateTime(vt.created_at)}</td>
                      <td className="px-3 py-2 font-bold text-slate-700">{vt.mode}</td>
                      <td className="px-3 py-2 font-mono text-slate-800">{vt.utr}</td>
                      <td className="px-3 py-2 text-right font-bold text-emerald-700">
                        +{formatINR(vt.amount)}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge status={vt.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 mb-3">
            Company Bank Accounts &amp; UPI QR Details
          </h2>
          {banks.length === 0 ? (
            <p className="text-xs text-slate-500">No active company bank accounts available.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {banks.map((b) => {
                const qrSrc = resolveBankQrUrl(b.qr_image_url || b.qr_code_url);
                return (
                  <div
                    key={b.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">{b.bank_name}</span>
                        <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">
                          {b.account_type || 'CURRENT'}
                        </span>
                      </div>
                      <div className="text-slate-700">
                        Account Holder:{' '}
                        <span className="font-semibold text-slate-900">{b.account_holder_name}</span>
                      </div>
                      {b.branch_name && (
                        <div className="text-slate-600">Branch: {b.branch_name}</div>
                      )}
                      <div className="text-[11px] text-slate-600">
                        Deposit Limit:{' '}
                        <span className="font-mono font-semibold text-slate-800">
                          {formatINR(b.min_deposit ?? 100)} – {formatINR(b.max_deposit ?? 200000)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-slate-600">A/C No:</span>
                        <code className="rounded bg-white border border-slate-200 px-2 py-0.5 font-mono font-semibold text-slate-900">
                          {b.account_number}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyValue(`ac-${b.id}`, b.account_number)}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          {copiedField === `ac-${b.id}` ? 'Copied!' : 'Copy'}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-slate-600">IFSC:</span>
                        <code className="rounded bg-white border border-slate-200 px-2 py-0.5 font-mono font-semibold text-slate-900">
                          {b.ifsc_code}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyValue(`ifsc-${b.id}`, b.ifsc_code)}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          {copiedField === `ifsc-${b.id}` ? 'Copied!' : 'Copy'}
                        </button>
                      </div>

                      {b.upi_id && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-indigo-700 font-semibold">UPI ID:</span>
                          <code className="rounded bg-white border border-indigo-200 px-2 py-0.5 font-mono font-semibold text-indigo-800">
                            {b.upi_id}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyValue(`upi-${b.id}`, b.upi_id)}
                            className="rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                          >
                            {copiedField === `upi-${b.id}` ? 'Copied!' : 'Copy'}
                          </button>
                        </div>
                      )}
                    </div>

                    {qrSrc && (
                      <div className="shrink-0 text-center">
                        <img
                          src={qrSrc}
                          alt={`${b.bank_name} UPI QR`}
                          className="h-24 w-24 rounded-lg border border-slate-200 bg-white object-contain p-1"
                        />
                        <div className="mt-1 text-[10px] font-semibold text-slate-500">
                          Scan &amp; Pay
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="xl:col-span-5 rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 mb-4">Submit Manual Fund Request</h2>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Select Company Bank
              </label>
              <select
                value={selectedBankId}
                onChange={(e) => setSelectedBankId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                {banks.length === 0 ? (
                  <option value="">No banks available</option>
                ) : (
                  banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bank_name} ({b.account_number.slice(-4)})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Amount (₹)</label>
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="500"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Payment Mode</label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                UTR / Reference Number
              </label>
              <input
                type="text"
                required
                value={utrNumber}
                onChange={(e) => setUtrNumber(e.target.value)}
                placeholder="UTR1234567890"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Remark</label>
              <input
                type="text"
                value={userRemark}
                onChange={(e) => setUserRemark(e.target.value)}
                placeholder="Transfer note (optional)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Submit Request'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">My Fund Requests</h2>
        </div>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading fund requests...</div>
        ) : requests.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No fund requests yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Mode</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">UTR</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Admin Remark</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {requests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{formatDateTime(r.created_at)}</div>
                      {r.bank_name && <div className="text-slate-400">{r.bank_name}</div>}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900">
                      {formatINR(r.amount)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{r.payment_mode}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800">
                      <div>{r.utr_number}</div>
                      {r.user_remark && (
                        <div className="font-sans text-[11px] text-slate-500">
                          Note: {r.user_remark}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{r.admin_remark || '-'}</td>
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
