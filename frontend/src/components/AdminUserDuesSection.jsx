import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import StatusBadge from './StatusBadge';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

export default function AdminUserDuesSection({ users = [], onWalletUpdated, onBanner }) {
  const [redebitLogs, setRedebitLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [clearModalUser, setClearModalUser] = useState(null);
  const [creditAmount, setCreditAmount] = useState('');
  const [creditRemark, setCreditRemark] = useState('');
  const [saving, setSaving] = useState(false);

  const negativeUsers = users.filter((u) => Number(u.wallet_balance) < 0);
  const totalDues = negativeUsers.reduce(
    (sum, u) => sum + Math.abs(Number(u.wallet_balance || 0)),
    0
  );

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/redebit-logs');
      setRedebitLogs(data.logs || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load dues history') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  async function handleClearDues(e) {
    e.preventDefault();
    if (!clearModalUser) return;
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post(`/admin/users/${clearModalUser.id}/wallet-adjust`, {
        type: 'CREDIT',
        amount: Number(creditAmount),
        remark: creditRemark.trim() || 'Dues recovery credit',
      });
      onBanner?.({
        type: 'success',
        text: `Credited ${formatINR(data.amount)} to ${
          clearModalUser.name
        }. New balance: ${formatINR(data.closing_balance)}.`,
      });
      setClearModalUser(null);
      setCreditAmount('');
      setCreditRemark('');
      await fetchLogs();
      onWalletUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to credit wallet') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-5">
          <div className="text-xs font-bold uppercase text-rose-700">Retailers With Negative Dues</div>
          <div className="mt-1.5 text-2xl font-bold text-rose-800">{negativeUsers.length}</div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-5 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Total Outstanding Dues</div>
          <div className="mt-1.5 text-2xl font-bold text-rose-700">{formatINR(totalDues)}</div>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">User Credit / Negative Balance Dues</h2>
        </div>

        {negativeUsers.length === 0 ? (
          <div className="py-10 text-center text-sm text-emerald-700 font-medium">
            No retailers currently owe negative balance dues.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">User ID</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Retailer</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Current Balance (Dues)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {negativeUsers.map((u) => (
                  <tr key={u.id} className="bg-rose-50/40 hover:bg-rose-50">
                    <td className="px-4 py-3 text-slate-600">#{u.id}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{u.name}</div>
                      <div className="text-xs text-slate-500">{u.email || '-'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={u.is_active ? 'ACTIVE' : 'PAUSED'} />
                      <span className="ml-2 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                        DUES / NEGATIVE
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-rose-700">
                      {formatINR(u.wallet_balance)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setClearModalUser(u);
                          setCreditAmount(String(Math.abs(Number(u.wallet_balance))));
                          setCreditRemark('Dues recovery');
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Clear Dues / Credit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900">Late Success Re-Debit Audit Trail</h3>
        </div>
        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading...</div>
        ) : redebitLogs.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">No re-debit events yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Date</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">User</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">TxnId</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">Amount</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-slate-600">
                    Wallet After
                  </th>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {redebitLogs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 text-slate-600">{formatDateTime(r.created_at)}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{r.user_name}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-800">{r.txn_id}</td>
                    <td className="px-4 py-2.5 text-right font-bold">{formatINR(r.amount)}</td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        r.wallet_after < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {formatINR(r.wallet_after)}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {clearModalUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-slate-900">
              Clear Dues — {clearModalUser.name}
            </h3>
            <p className="mt-1 text-xs text-rose-700 font-semibold">
              Current Balance: {formatINR(clearModalUser.wallet_balance)}
            </p>
            <form onSubmit={handleClearDues} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Credit Amount (₹)
                </label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={creditAmount}
                  onChange={(e) => setCreditAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Remark / UTR
                </label>
                <input
                  type="text"
                  value={creditRemark}
                  onChange={(e) => setCreditRemark(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setClearModalUser(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving ? 'Crediting...' : 'Confirm Credit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
