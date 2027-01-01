import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../../api/client';
import { getApiErrorMessage } from '../../utils/formatters';

const CATEGORY_TABS = [
  { id: 'UNLIMITED', label: 'Unlimited' },
  { id: 'DATA', label: 'Data' },
  { id: 'TOPUP', label: 'Top-up' },
  { id: 'ROFFER', label: 'R-Offer' },
  { id: 'ROAMING', label: 'Roaming' },
  { id: 'VALIDITY', label: 'Validity' },
  { id: 'ALL', label: 'All' },
];

function resolvePlanAmount(plan) {
  if (plan === null || plan === undefined) return '';
  if (typeof plan !== 'object') return plan;
  return plan.price ?? plan.amount ?? plan.rs ?? '';
}

export default function PlanSelectorModal({
  open,
  initialMode = 'browse', // 'browse' | 'roffer'
  operator,
  circle,
  mobile = '',
  onSelectPlan,
  onSelect,
  onClose,
}) {
  const [activeTab, setActiveTab] = useState(initialMode === 'roffer' ? 'ROFFER' : 'ALL');
  const [search, setSearch] = useState('');
  const [rofferMobile, setRofferMobile] = useState(mobile);

  const [browsePlans, setBrowsePlans] = useState([]);
  const [browseMeta, setBrowseMeta] = useState({ source: '', cached: false });
  const [browseLoading, setBrowseLoading] = useState(false);

  const [rofferPlans, setRofferPlans] = useState([]);
  const [rofferMeta, setRofferMeta] = useState({ source: '', cached: false });
  const [rofferLoading, setRofferLoading] = useState(false);

  const [errorMsg, setErrorMsg] = useState('');

  const loadBrowse = useCallback(async () => {
    if (!operator) return;
    setBrowseLoading(true);
    setErrorMsg('');
    try {
      const { data } = await client.get('/plans/browse', {
        params: { operator, circle },
      });
      setBrowsePlans(data.plans || []);
      setBrowseMeta({ source: data.source || 'MOCK', cached: Boolean(data.cached) });
    } catch (err) {
      setErrorMsg(getApiErrorMessage(err, 'Failed to load operator plans'));
    } finally {
      setBrowseLoading(false);
    }
  }, [operator, circle]);

  const loadRoffer = useCallback(
    async (targetMob) => {
      const cleanMob = String(targetMob || '').trim();
      if (!cleanMob || cleanMob.length < 10) {
        setRofferPlans([]);
        return;
      }
      setRofferLoading(true);
      setErrorMsg('');
      try {
        const { data } = await client.get('/plans/roffer', {
          params: { mobile: cleanMob, operator },
        });
        setRofferPlans(data.plans || []);
        setRofferMeta({ source: data.source || 'MOCK', cached: Boolean(data.cached) });
      } catch (err) {
        setErrorMsg(getApiErrorMessage(err, 'Failed to load R-Offers'));
      } finally {
        setRofferLoading(false);
      }
    },
    [operator]
  );

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setErrorMsg('');
    setRofferMobile(mobile);
    setActiveTab(initialMode === 'roffer' ? 'ROFFER' : 'ALL');
    if (initialMode === 'roffer') {
      if (String(mobile || '').trim().length >= 10) {
        loadRoffer(mobile);
      }
    } else {
      loadBrowse();
    }
  }, [open, initialMode, mobile, loadBrowse, loadRoffer]);

  useEffect(() => {
    if (!open) return;
    if (activeTab === 'ROFFER') {
      if (rofferPlans.length === 0 && String(rofferMobile || '').trim().length >= 10 && !rofferLoading) {
        loadRoffer(rofferMobile);
      }
    } else if (browsePlans.length === 0 && !browseLoading) {
      loadBrowse();
    }
  }, [
    open,
    activeTab,
    rofferMobile,
    rofferPlans.length,
    rofferLoading,
    browsePlans.length,
    browseLoading,
    loadRoffer,
    loadBrowse,
  ]);

  const displayedPlans = useMemo(() => {
    const baseList =
      activeTab === 'ROFFER'
        ? rofferPlans
        : activeTab === 'ALL'
        ? [...browsePlans, ...rofferPlans]
        : browsePlans.filter((p) => String(p.category || '').toUpperCase() === activeTab);

    const q = search.trim().toLowerCase();
    if (!q) return baseList;
    return baseList.filter((p) => {
      const hay = `${resolvePlanAmount(p)} ${p.validity} ${p.data} ${p.description} ${p.category}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeTab, browsePlans, rofferPlans, search]);

  const handleSelectPlan = (plan) => {
    const resolvedPrice = resolvePlanAmount(plan);
    const normalizedPlan =
      plan && typeof plan === 'object'
        ? { ...plan, price: resolvedPrice, amount: resolvedPrice }
        : { price: resolvedPrice, amount: resolvedPrice };
    const callback = onSelectPlan || onSelect;
    if (typeof callback === 'function') {
      callback(normalizedPlan);
    }
    onClose?.();
  };

  if (!open) return null;

  const isLoading = activeTab === 'ROFFER' ? rofferLoading : browseLoading;
  const activeMeta = activeTab === 'ROFFER' ? rofferMeta : browseMeta;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 px-3 sm:px-4">
      <div className="w-full max-w-3xl max-h-[88vh] rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="bg-slate-900 px-5 py-3.5 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm sm:text-base font-bold">
              {activeTab === 'ROFFER' ? 'Special R-Offers' : 'Browse Operator Plans'} · {operator}
            </h3>
            {circle && activeTab !== 'ROFFER' && (
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold">
                {circle}
              </span>
            )}
            {activeMeta.source && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  activeMeta.source === 'LIVE'
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                    : 'bg-amber-400/20 text-amber-200 border border-amber-300/40'
                }`}
              >
                {activeMeta.source}
                {activeMeta.cached ? ' · CACHED' : ''}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            ✕
          </button>
        </div>

        {/* Category Tabs & Search */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                  activeTab === tab.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by amount or keyword (e.g., 299, 28 days, 2GB/day)..."
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
            />
            {activeTab === 'ROFFER' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={rofferMobile}
                  onChange={(e) => setRofferMobile(e.target.value)}
                  placeholder="10-digit mobile"
                  className="w-36 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => loadRoffer(rofferMobile)}
                  disabled={rofferLoading || String(rofferMobile || '').trim().length < 10}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  Check R-Offer
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Plans List */}
        <div className="flex-1 overflow-y-auto p-5 bg-white">
          {errorMsg && (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          {activeTab === 'ROFFER' && String(rofferMobile || '').trim().length < 10 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Enter a 10-digit mobile number above and click <strong>Check R-Offer</strong> to view
              personalized offers.
            </div>
          ) : isLoading ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Loading {activeTab === 'ROFFER' ? 'R-Offers' : `${operator} plans`}...
            </div>
          ) : displayedPlans.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No plans matched your filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {displayedPlans.map((plan) => (
                <div
                  key={plan.id || `${resolvePlanAmount(plan)}-${plan.validity}-${plan.category}`}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 hover:border-indigo-300 hover:bg-indigo-50/30 transition-colors flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-lg font-extrabold text-slate-900">
                          ₹{resolvePlanAmount(plan)}
                        </span>
                        <span className="ml-2 rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          {plan.category}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectPlan(plan)}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 shrink-0"
                      >
                        Select
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-700">
                      <span>Validity: {plan.validity}</span>
                      <span>Data/Benefits: {plan.data}</span>
                    </div>

                    <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                      {plan.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
