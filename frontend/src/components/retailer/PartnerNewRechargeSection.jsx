import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../../api/client';
import { getSocket, mergeTransactionSocketUpdate } from '../../socket';
import { useAuth } from '../../context/AuthContext';
import StatusBadge from '../StatusBadge';
import PlanSelectorModal from './PlanSelectorModal';
import { CIRCLES } from '../../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../../utils/formatters';

const MOBILE_OPERATORS = [
  { code: 'JIO', label: 'Jio' },
  { code: 'AIRTEL', label: 'Airtel' },
  { code: 'VI', label: 'Vi' },
  { code: 'BSNL', label: 'BSNL' },
];

const DTH_OPERATORS = [
  { code: 'TATASKY', label: 'Tata Play' },
  { code: 'DISHTV', label: 'DishTV' },
  { code: 'D2H', label: 'Videocon d2h' },
  { code: 'AIRTEL_DTH', label: 'Airtel Digital TV' },
  { code: 'SUN_DIRECT', label: 'Sun Direct' },
];

const DTH_CODES = new Set(DTH_OPERATORS.map((o) => o.code));
const MOBILE_NUMBER_REGEX = /^[6-9]\d{9}$/;

export default function PartnerNewRechargeSection({
  transactions = [],
  onRechargeSuccess,
  onBanner,
  onNavigate,
}) {
  const { user, refreshUser } = useAuth();

  const [serviceType, setServiceType] = useState('MOBILE');
  const [mobile, setMobile] = useState('');
  const [operator, setOperator] = useState('JIO');
  const [circle, setCircle] = useState('MP & CG');
  const [amount, setAmount] = useState('');
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [mobileError, setMobileError] = useState('');
  const [amountError, setAmountError] = useState('');
  const [activePlans, setActivePlans] = useState([]);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [walletBalance, setWalletBalance] = useState(() => Number(user?.wallet_balance ?? 0));
  const [marginsMap, setMarginsMap] = useState({});
  const [requiredMarginsMap, setRequiredMarginsMap] = useState({});
  const [defaultRequiredMargin, setDefaultRequiredMargin] = useState(0);
  const [minMarginOverride, setMinMarginOverride] = useState('');
  const [matchedStock, setMatchedStock] = useState(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [recentTxns, setRecentTxns] = useState(transactions.slice(0, 10));
  const [planModalState, setPlanModalState] = useState({ open: false, mode: 'browse' });

  useEffect(() => {
    setRecentTxns(transactions.slice(0, 10));
  }, [transactions]);

  const loadWalletAndMargins = useCallback(async () => {
    try {
      const [walletRes, marginRes, reqRes] = await Promise.all([
        client.get('/retailer/wallet-summary'),
        client.get('/margins'),
        client.get('/user/margin-settings').catch(() => ({ data: {} })),
      ]);
      if (walletRes.data?.wallet_balance !== undefined) {
        setWalletBalance(Number(walletRes.data.wallet_balance || 0));
      }
      const nextMap = {};
      for (const m of marginRes.data?.margins || []) {
        if (m.operator_code) {
          nextMap[String(m.operator_code).toUpperCase()] = Number(m.commission_percent || 0);
        }
      }
      setMarginsMap(nextMap);
      if (reqRes.data?.default_required_margin !== undefined) {
        setDefaultRequiredMargin(Number.parseFloat(reqRes.data.default_required_margin) || 0);
      }
      const reqMap = {};
      if (Array.isArray(reqRes.data?.operators)) {
        for (const item of reqRes.data.operators) {
          reqMap[String(item.operator_code || '').toUpperCase()] = Number.parseFloat(
            item.effective_required_margin ?? 0
          );
        }
      }
      if (Array.isArray(reqRes.data?.rules)) {
        for (const rule of reqRes.data.rules) {
          if (rule.is_active) {
            reqMap[String(rule.operator_id || '').toUpperCase()] = Number.parseFloat(
              rule.margin_percent ?? 0
            );
          }
        }
      }
      setRequiredMarginsMap(reqMap);
    } catch {
      // Keep cached fallback values
    }
  }, []);

  useEffect(() => {
    loadWalletAndMargins();
  }, [loadWalletAndMargins]);

  const loadMatchedStock = useCallback(async (op, circ) => {
    setStockLoading(true);
    try {
      const { data } = await client.get('/retailer/stocks/match', {
        params: { operator: op, circle: circ || 'ALL' },
      });
      setMatchedStock(data.match || null);
    } catch {
      setMatchedStock(null);
    } finally {
      setStockLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMatchedStock(operator, serviceType === 'DTH' ? 'ALL' : circle);
  }, [operator, circle, serviceType, loadMatchedStock]);

  const loadActivePlans = useCallback(async (op, circ) => {
    try {
      const { data } = await client.get('/plans', {
        params: { operator: op, circle: circ || 'ALL' },
      });
      const plansList = Array.isArray(data?.plans) ? data.plans : [];
      setActivePlans(plansList);
      setPlansLoaded(true);
      return plansList;
    } catch {
      setActivePlans([]);
      setPlansLoaded(false);
      return [];
    }
  }, []);

  useEffect(() => {
    setPlansLoaded(false);
    loadActivePlans(operator, serviceType === 'DTH' ? 'ALL' : circle);
  }, [operator, circle, serviceType, loadActivePlans]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleWalletOrRecharge = (payload) => {
      if (payload?.wallet_balance !== undefined && payload?.wallet_balance !== null) {
        setWalletBalance(Number(payload.wallet_balance));
      }
      if (payload?.txn_id) {
        setRecentTxns((prev) => mergeTransactionSocketUpdate(prev, payload));
      }
    };

    const handleLiveMargin = () => {
      loadWalletAndMargins();
      loadMatchedStock(operator, serviceType === 'DTH' ? 'ALL' : circle);
    };

    sock.on('wallet:updated', handleWalletOrRecharge);
    sock.on('recharge:updated', handleWalletOrRecharge);
    sock.on('margin:updated', handleLiveMargin);
    sock.on('stock:updated', handleLiveMargin);

    return () => {
      sock.off('wallet:updated', handleWalletOrRecharge);
      sock.off('recharge:updated', handleWalletOrRecharge);
      sock.off('margin:updated', handleLiveMargin);
      sock.off('stock:updated', handleLiveMargin);
    };
  }, [loadWalletAndMargins, loadMatchedStock, operator, circle, serviceType]);

  function handleServiceTypeChange(nextType) {
    setServiceType(nextType);
    setSelectedPlan(null);
    setMobileError('');
    setAmountError('');
    if (nextType === 'DTH') {
      setOperator(DTH_OPERATORS[0].code);
      setCircle('ALL');
    } else {
      setOperator(MOBILE_OPERATORS[0].code);
      setCircle((prev) => (prev === 'ALL' ? 'MP & CG' : prev));
    }
  }

  const operatorOptions = serviceType === 'DTH' ? DTH_OPERATORS : MOBILE_OPERATORS;

  const numericAmount = useMemo(() => {
    const n = Number(amount);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  }, [amount]);

  const marginPercent = useMemo(() => {
    if (matchedStock && matchedStock.available_margin !== undefined && matchedStock.available_margin !== null) {
      const am = Number.parseFloat(matchedStock.available_margin);
      return Number.isFinite(am) && am > 0 ? am : 0;
    }
    if (matchedStock && matchedStock.user_margin !== undefined && matchedStock.user_margin !== null) {
      const um = Number.parseFloat(matchedStock.user_margin);
      return Number.isFinite(um) && um > 0 ? um : 0;
    }
    if (matchedStock && matchedStock.margin_percent !== undefined && matchedStock.margin_percent !== null) {
      const mp = Number.parseFloat(matchedStock.margin_percent);
      return Number.isFinite(mp) && mp > 0 ? mp : 0;
    }
    const upperOp = String(operator || '').toUpperCase();
    if (marginsMap[upperOp] !== undefined) return Number.parseFloat(marginsMap[upperOp]) || 0;
    if (DTH_CODES.has(upperOp) && marginsMap.DTH !== undefined) {
      return Number.parseFloat(marginsMap.DTH) || 0;
    }
    return 0;
  }, [matchedStock, operator, marginsMap]);

  const estimatedCommission = useMemo(
    () => Number(((numericAmount * marginPercent) / 100).toFixed(4)),
    [numericAmount, marginPercent]
  );

  const estimatedNetDebit = useMemo(
    () => Math.max(0, Number((numericAmount - estimatedCommission).toFixed(4))),
    [numericAmount, estimatedCommission]
  );

  const savedRequiredMargin = useMemo(() => {
    const upperOp = String(operator || '').toUpperCase();
    if (requiredMarginsMap[upperOp] !== undefined) {
      return Number(requiredMarginsMap[upperOp]);
    }
    return Number(defaultRequiredMargin || 0);
  }, [operator, requiredMarginsMap, defaultRequiredMargin]);

  const effectiveRequiredMargin = useMemo(() => {
    if (minMarginOverride.trim() !== '') {
      const parsed = Number.parseFloat(minMarginOverride);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }
    return savedRequiredMargin;
  }, [minMarginOverride, savedRequiredMargin]);

  const belowRequiredMargin = marginPercent < effectiveRequiredMargin;
  const insufficientBalance = numericAmount > 0 && estimatedNetDebit > walletBalance;

  async function handleSubmit(e) {
    e.preventDefault();
    setMobileError('');
    setAmountError('');

    const cleanMobile = mobile.trim();
    if (!MOBILE_NUMBER_REGEX.test(cleanMobile)) {
      const msg = 'Please enter a valid 10-digit mobile number';
      setMobileError(msg);
      onBanner?.({ type: 'error', text: msg });
      return;
    }

    let plansToCheck = activePlans;
    if (!plansLoaded) {
      plansToCheck = await loadActivePlans(operator, serviceType === 'DTH' ? 'ALL' : circle);
    }

    const isValidPlanAmount =
      numericAmount > 0 &&
      plansToCheck.some(
        (p) => Math.round(Number(p.amount ?? p.price) * 100) === Math.round(numericAmount * 100)
      );

    if (!isValidPlanAmount) {
      const msg = 'Please select a valid recharge plan amount';
      setAmountError(msg);
      onBanner?.({ type: 'error', text: msg });
      return;
    }

    if (insufficientBalance) {
      onBanner?.({
        type: 'error',
        text: `Insufficient wallet balance (${formatINR(walletBalance)}) for ${formatINR(numericAmount)} recharge.`,
      });
      return;
    }

    setSubmitting(true);
    onBanner?.({ type: '', text: '' });
    try {
      const payload = {
        service_type: serviceType,
        mobile: mobile.trim(),
        operator,
        circle: serviceType === 'DTH' ? 'ALL' : circle,
        amount: numericAmount,
      };
      if (minMarginOverride.trim() !== '') {
        payload.min_margin = Number.parseFloat(minMarginOverride);
      }
      const { data } = await client.post('/recharge', payload);

      if (data.closing_balance !== undefined) {
        setWalletBalance(Number(data.closing_balance));
      }

      const displayStatus =
        !data.status || String(data.status).toUpperCase() === 'ACCEPTED' ? 'PENDING' : data.status;

      onBanner?.({
        type: 'success',
        text: `Recharge submitted (${displayStatus}): ${data.txn_id} · ${data.operator} ${data.mobile} (${formatINR(
          data.amount
        )}). Remaining wallet: ${formatINR(data.closing_balance ?? walletBalance)}`,
      });

      setMobile('');
      setAmount('');
      setSelectedPlan(null);
      await Promise.all([
        onRechargeSuccess?.(),
        refreshUser?.(),
        loadWalletAndMargins(),
        loadMatchedStock(operator, serviceType === 'DTH' ? 'ALL' : circle),
      ]);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Recharge request failed') });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Left: New Recharge Form */}
        <div className="lg:col-span-2 rounded-2xl bg-white p-6 border border-slate-200 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">New Recharge</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Submit a Mobile or DTH recharge using your live wallet balance.
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
              {[
                { id: 'MOBILE', label: 'Mobile Recharge' },
                { id: 'DTH', label: 'DTH Recharge' },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => handleServiceTypeChange(st.id)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors ${
                    serviceType === st.id
                      ? 'bg-blue-700 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {serviceType === 'DTH'
                    ? 'Subscriber ID / Customer Number'
                    : 'Mobile Number'}{' '}
                  <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={10}
                  value={mobile}
                  onChange={(e) => {
                    setMobile(e.target.value);
                    setMobileError('');
                  }}
                  placeholder={serviceType === 'DTH' ? 'e.g., 1234567890' : 'e.g., 9876543210'}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 ${
                    mobileError
                      ? 'border-rose-500 focus:border-rose-600 focus:ring-rose-100'
                      : 'border-slate-300 focus:border-blue-600 focus:ring-blue-100'
                  }`}
                />
                {mobileError && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{mobileError}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Operator <span className="text-rose-600">*</span>
                </label>
                <select
                  value={operator}
                  onChange={(e) => {
                    setOperator(e.target.value);
                    setSelectedPlan(null);
                    setAmountError('');
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  {operatorOptions.map((op) => (
                    <option key={op.code} value={op.code}>
                      {op.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Circle
                </label>
                <select
                  value={circle}
                  onChange={(e) => setCircle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  <option value="ALL">All Circles</option>
                  {CIRCLES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Amount (₹) <span className="text-rose-600">*</span>
                  </label>
                  {serviceType === 'MOBILE' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPlanModalState({ open: true, mode: 'browse' })}
                        className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 hover:bg-blue-100"
                      >
                        Browse Plans
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlanModalState({ open: true, mode: 'roffer' })}
                        className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100"
                      >
                        R-Offer
                      </button>
                    </div>
                  )}
                </div>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setSelectedPlan(null);
                    setAmountError('');
                  }}
                  placeholder={serviceType === 'DTH' ? '300' : '199'}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 ${
                    amountError
                      ? 'border-rose-500 focus:border-rose-600 focus:ring-rose-100'
                      : 'border-slate-300 focus:border-blue-600 focus:ring-blue-100'
                  }`}
                />
                {amountError && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{amountError}</p>
                )}
                {selectedPlan && (
                  <div className="mt-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-[11px] text-blue-900 flex items-start justify-between gap-2">
                    <div>
                      <span className="font-bold">
                        ₹{selectedPlan.price ?? selectedPlan.amount ?? selectedPlan.rs}
                      </span>
                      {selectedPlan.validity ? (
                        <span className="font-semibold"> · Validity: {selectedPlan.validity}</span>
                      ) : null}
                      {selectedPlan.data ? <span> · {selectedPlan.data}</span> : null}
                      {selectedPlan.description ? (
                        <p className="text-[10px] text-blue-800/90 mt-0.5 leading-snug">
                          {selectedPlan.description}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedPlan(null)}
                      className="text-blue-600 hover:text-blue-900 font-bold leading-none shrink-0"
                      aria-label="Clear selected plan details"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Live Stock & Amount Range Feedback */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              {stockLoading ? (
                <span className="text-slate-400">Checking live operator stock...</span>
              ) : matchedStock ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-slate-600">
                    Available Stock ({matchedStock.operator}):{' '}
                    <strong className="text-emerald-700">
                      {formatINR(matchedStock.available_stock ?? matchedStock.total_matching_stock)}
                    </strong>
                  </span>
                  <span className="text-slate-600">
                    Allowed Range:{' '}
                    <strong className="font-mono text-slate-900">
                      ₹{matchedStock.combined_min_amount ?? matchedStock.min_amount} – ₹
                      {matchedStock.combined_max_amount ?? matchedStock.max_amount}
                    </strong>
                  </span>
                </div>
              ) : (
                <span className="text-amber-700 font-medium">
                  Standard routing active for {operator}
                </span>
              )}

              {insufficientBalance && (
                <span className="font-bold text-rose-600">
                  Insufficient wallet balance ({formatINR(walletBalance)})
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
              <div>
                <span className="font-semibold text-slate-700">Min Required Margin (%):</span>{' '}
                <span className="text-slate-500">
                  (Saved: {savedRequiredMargin.toFixed(2)}% — reject without debit if live margin is lower)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  placeholder={savedRequiredMargin.toFixed(2)}
                  value={minMarginOverride}
                  onChange={(e) => setMinMarginOverride(e.target.value)}
                  className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono focus:border-blue-600 focus:outline-none"
                />
                {belowRequiredMargin && (
                  <span className="font-bold text-rose-600">
                    Available {marginPercent.toFixed(2)}% &lt; Req {effectiveRequiredMargin.toFixed(2)}%
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate?.('funds')}
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                + Add Money / Fund Request
              </button>

              <button
                type="submit"
                disabled={submitting || insufficientBalance}
                className="rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting ? 'Submitting Recharge...' : 'Submit Recharge'}
              </button>
            </div>
          </form>
        </div>

        {/* Right: Live Wallet & Margin / Net Debit Preview */}
        <div className="rounded-2xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Live Wallet Balance
            </p>
            <p
              className={`mt-1 text-2xl font-extrabold font-mono ${
                walletBalance < 0 ? 'text-rose-600' : 'text-emerald-700'
              }`}
            >
              {formatINR(walletBalance)}
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Selected Operator</span>
              <span className="font-bold text-slate-900">
                {operatorOptions.find((o) => o.code === operator)?.label || operator}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Margin / Commission Rate</span>
              <span className="font-mono font-bold text-blue-700">
                {marginPercent.toFixed(2)}%
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Recharge Amount</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatINR(numericAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Estimated Margin Earned</span>
              <span className="font-mono font-bold text-emerald-700">
                +{formatINR(estimatedCommission)}
              </span>
            </div>
            <div className="border-t border-slate-200 pt-2.5 flex items-center justify-between text-sm">
              <span className="font-bold text-slate-800">Effective Net Debit</span>
              <span className="font-mono font-extrabold text-slate-900">
                {formatINR(estimatedNetDebit)}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed border-t border-slate-100 pt-3">
            Wallet deducts only <strong>₹{estimatedNetDebit.toFixed(4).replace(/\.?0+$/, '')}</strong>{' '}
            (after your <strong>{marginPercent}%</strong> live margin of{' '}
            <strong>₹{estimatedCommission.toFixed(4).replace(/\.?0+$/, '')}</strong>) and refunds
            automatically if the recharge fails.
          </p>
        </div>
      </div>

      {/* Live Recent Recharges */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <h3 className="text-sm font-bold text-slate-900">Recent Recharges</h3>
          <button
            type="button"
            onClick={() => onNavigate?.('report-recharges')}
            className="text-xs font-semibold text-blue-700 hover:underline"
          >
            Full Recharge Report →
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Date/Time</th>
                <th className="px-4 py-2.5 text-left font-semibold">Txn ID</th>
                <th className="px-4 py-2.5 text-left font-semibold">Number</th>
                <th className="px-4 py-2.5 text-left font-semibold">Operator</th>
                <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                <th className="px-4 py-2.5 text-left font-semibold">Op Ref ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {recentTxns.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                    No recent recharges yet.
                  </td>
                </tr>
              ) : (
                recentTxns.map((row) => (
                  <tr key={row.txn_id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                      {formatDateTime(row.req_time || row.created_at)}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                      {row.txn_id}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-800">{row.mobile}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{row.operator}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                      {formatINR(row.amount)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        status={
                          String(row.status || '').toUpperCase() === 'ACCEPTED'
                            ? 'PENDING'
                            : row.status
                        }
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">
                      {row.op_txn_id || row.op_ref_id || '-'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <PlanSelectorModal
        open={planModalState.open}
        initialMode={planModalState.mode}
        operator={operator}
        circle={circle === 'ALL' ? 'MP & CG' : circle}
        mobile={mobile}
        onSelectPlan={(plan) => {
          const resolved =
            plan && typeof plan === 'object'
              ? plan.price ?? plan.amount ?? plan.rs ?? ''
              : plan;
          if (resolved !== '' && resolved !== null && resolved !== undefined) {
            setAmount(String(resolved));
          }
          setSelectedPlan(plan && typeof plan === 'object' ? plan : null);
          setAmountError('');
          setPlanModalState({ open: false, mode: 'browse' });
        }}
        onClose={() => setPlanModalState({ open: false, mode: 'browse' })}
      />
    </div>
  );
}
