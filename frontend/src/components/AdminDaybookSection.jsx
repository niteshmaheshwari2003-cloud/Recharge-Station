import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { formatINR, getApiErrorMessage } from '../utils/formatters';

function getLocalToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export default function AdminDaybookSection({ onBanner }) {
  const [date, setDate] = useState(getLocalToday);
  const [daybook, setDaybook] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadDaybook = useCallback(
    async (selectedDate) => {
      setLoading(true);
      try {
        const { data } = await client.get('/admin/reports/daybook', {
          params: { date: selectedDate },
        });
        setDaybook(data);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load daybook') });
      } finally {
        setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadDaybook(date);
  }, [date, loadDaybook]);

  const txns = daybook?.transactions_summary;
  const wallet = daybook?.wallet_summary;

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Daily Daybook & Margin Summary</h2>
          <p className="text-xs text-slate-500">
            Select a date to inspect daily recharge volume and wallet ledger movements.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => loadDaybook(date)}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Load
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">Loading daybook summary...</div>
      ) : (
        <>
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
              Recharge Volume ({daybook?.date})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl bg-white p-5 border border-emerald-200 shadow-sm">
                <div className="text-xs font-semibold uppercase text-emerald-700">SUCCESS</div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {formatINR(txns?.SUCCESS?.amount)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {txns?.SUCCESS?.count || 0} transaction(s)
                </div>
              </div>
              <div className="rounded-xl bg-white p-5 border border-amber-200 shadow-sm">
                <div className="text-xs font-semibold uppercase text-amber-700">PENDING</div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {formatINR(txns?.PENDING?.amount)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {txns?.PENDING?.count || 0} transaction(s)
                </div>
              </div>
              <div className="rounded-xl bg-white p-5 border border-rose-200 shadow-sm">
                <div className="text-xs font-semibold uppercase text-rose-700">FAILED</div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {formatINR(txns?.FAILED?.amount)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {txns?.FAILED?.count || 0} transaction(s)
                </div>
              </div>
              <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
                <div className="text-xs font-semibold uppercase text-slate-500">TOTAL VOLUME</div>
                <div className="mt-2 text-2xl font-bold text-indigo-700">
                  {formatINR(txns?.total_amount)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {txns?.total_count || 0} total transaction(s)
                </div>
              </div>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
              Wallet Ledger Summary ({daybook?.date})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
                <div className="text-xs font-semibold uppercase text-emerald-700">
                  Wallet Load (CREDIT)
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {formatINR(wallet?.CREDIT?.amount)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {wallet?.CREDIT?.count || 0} entry(ies)
                </div>
              </div>
              <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
                <div className="text-xs font-semibold uppercase text-indigo-700">
                  Wallet Deductions (DEBIT)
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {formatINR(wallet?.DEBIT?.amount)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {wallet?.DEBIT?.count || 0} entry(ies)
                </div>
              </div>
              <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm">
                <div className="text-xs font-semibold uppercase text-amber-700">
                  Auto Refunds (REFUND)
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {formatINR(wallet?.REFUND?.amount)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {wallet?.REFUND?.count || 0} entry(ies)
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
