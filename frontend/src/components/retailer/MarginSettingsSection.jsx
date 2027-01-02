import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getSocket } from '../../socket';
import { formatINR, getApiErrorMessage } from '../../utils/formatters';

const OPERATOR_META = {
  AIRTEL: { name: 'Airtel', short: 'airtel', bg: 'bg-red-600 text-white' },
  JIO: { name: 'Reliance Jio', short: 'Jio', bg: 'bg-blue-700 text-white' },
  VI: { name: 'Vi', short: 'Vi', bg: 'bg-rose-600 text-white' },
  BSNL: { name: 'BSNL', short: 'BSNL', bg: 'bg-sky-600 text-white' },
  BSNL_TT: { name: 'BSNL Talktime', short: 'BSNL', bg: 'bg-sky-600 text-white' },
  BSNL_STV: { name: 'BSNL Special', short: 'STV', bg: 'bg-teal-600 text-white' },
  TATASKY: { name: 'Tata Play', short: 'TATA', bg: 'bg-fuchsia-700 text-white' },
  DISHTV: { name: 'DishTV', short: 'dish', bg: 'bg-orange-500 text-white' },
  D2H: { name: 'Videocon d2h', short: 'd2h', bg: 'bg-purple-600 text-white' },
  AIRTEL_DTH: { name: 'Airtel Digital TV', short: 'DTH', bg: 'bg-red-700 text-white' },
  SUN_DIRECT: { name: 'Sun Direct', short: 'SUN', bg: 'bg-amber-400 text-slate-950' },
};

function formatLiveAvailableRange(item) {
  const minVal = Number(
    item?.min_available_margin ?? item?.available_margin_min ?? item?.available_margin ?? 0
  );
  const maxVal = Number(
    item?.max_available_margin ?? item?.available_margin_max ?? item?.available_margin ?? 0
  );
  if (
    Number.isFinite(minVal) &&
    Number.isFinite(maxVal) &&
    minVal < maxVal &&
    maxVal - minVal > 0.0001
  ) {
    return `${minVal.toFixed(2)}% – ${maxVal.toFixed(2)}% (by circle)`;
  }
  return `${(Number.isFinite(maxVal) ? maxVal : 0).toFixed(2)}%`;
}

function OperatorLogoBadge({ operatorId, operatorName }) {
  const code = String(operatorId || '').trim().toUpperCase();
  const meta = OPERATOR_META[code] || {
    name: operatorName || code || 'Operator',
    short: (code || 'OP').slice(0, 4),
    bg: 'bg-indigo-600 text-white',
  };
  return (
    <div className="inline-flex items-center gap-2.5">
      <span
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[10px] font-extrabold tracking-tight shadow-sm ${meta.bg}`}
      >
        {meta.short}
      </span>
      <div>
        <div className="font-bold text-slate-900">{operatorName || meta.name}</div>
        <div className="text-[10px] font-mono text-slate-500">{code}</div>
      </div>
    </div>
  );
}

function ToggleSwitch({ checked, onChange, disabled, labelOn = 'On', labelOff = 'Off', color = 'purple' }) {
  const activeBg = color === 'purple' ? 'bg-purple-600' : 'bg-indigo-600';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      disabled={disabled}
      onClick={onChange}
      className={`inline-flex items-center gap-1.5 rounded-full p-0.5 pr-2.5 text-[11px] font-bold transition-colors disabled:opacity-50 ${
        checked ? `${activeBg} text-white` : 'bg-slate-200 text-slate-600'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-0.5' : 'translate-x-0'
        }`}
      />
      <span>{checked ? labelOn : labelOff}</span>
    </button>
  );
}

export default function MarginSettingsSection({ onBanner }) {
  const [rules, setRules] = useState([]);
  const [operators, setOperators] = useState([]);
  const [globalRequiredMargin, setGlobalRequiredMargin] = useState('0');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');

  // Add / Update Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [formOperatorId, setFormOperatorId] = useState('AIRTEL');
  const [formMargin, setFormMargin] = useState('1.50');
  const [formActive, setFormActive] = useState(true);
  const [formFixMargin, setFormFixMargin] = useState(false);
  const [savingModal, setSavingModal] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);

  const loadRules = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/user/required-margins');
        setRules(data.rules || []);
        setOperators(data.operators || []);
        if (data.default_required_margin !== undefined) {
          setGlobalRequiredMargin(String(data.default_required_margin));
        }
      } catch (err) {
        if (!silent) {
          onBanner?.({
            type: 'error',
            text: getApiErrorMessage(err, 'Failed to load required margin rules'),
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;
    const onLiveChange = () => loadRules({ silent: true });
    sock.on('margin:updated', onLiveChange);
    sock.on('stock:updated', onLiveChange);
    return () => {
      sock.off('margin:updated', onLiveChange);
      sock.off('stock:updated', onLiveChange);
    };
  }, [loadRules]);

  function openAddModal() {
    const firstAvailableOp =
      operators.find((o) => !o.has_rule)?.operator_id || operators[0]?.operator_id || 'AIRTEL';
    setEditingRule(null);
    setFormOperatorId(firstAvailableOp);
    setFormMargin('1.50');
    setFormActive(true);
    setFormFixMargin(false);
    setModalOpen(true);
  }

  function openUpdateModal(rule) {
    setEditingRule(rule);
    setFormOperatorId(rule.operator_id);
    setFormMargin(Number(rule.margin_percent || 0).toFixed(2));
    setFormActive(Boolean(rule.is_active));
    setFormFixMargin(Boolean(rule.fix_margin));
    setModalOpen(true);
  }

  async function handleSaveModal(e) {
    e.preventDefault();
    setSavingModal(true);
    onBanner?.({ type: '', text: '' });
    try {
      const marginVal = Number.parseFloat(formMargin);
      if (!Number.isFinite(marginVal) || marginVal < 0 || marginVal > 100) {
        onBanner?.({ type: 'error', text: 'Please enter a valid Margin (%) between 0 and 100.' });
        setSavingModal(false);
        return;
      }

      const payload = {
        operator_id: formOperatorId,
        margin_percent: marginVal,
        is_active: formActive,
        fix_margin: formFixMargin,
      };

      const { data } = editingRule
        ? await client.put(`/user/required-margins/${editingRule.id}`, payload)
        : await client.post('/user/required-margins', payload);

      setRules(data.rules || []);
      setOperators(data.operators || []);
      setModalOpen(false);
      onBanner?.({
        type: 'success',
        text: data.message || 'Required margin rule saved.',
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to save required margin rule'),
      });
    } finally {
      setSavingModal(false);
    }
  }

  async function handleToggleField(rule, field) {
    const key = `${rule.id}-${field}`;
    setBusyKey(key);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put(`/user/required-margins/${rule.id}`, {
        [field]: !rule[field],
      });
      setRules(data.rules || []);
      setOperators(data.operators || []);
      onBanner?.({
        type: 'success',
        text: data.message || `Updated ${rule.operator_id}.`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to update rule'),
      });
    } finally {
      setBusyKey('');
    }
  }

  async function handleDelete(rule) {
    if (
      !window.confirm(
        `Delete Required Margin rule for ${rule.operator_name || rule.operator_id} (${Number(
          rule.margin_percent
        ).toFixed(2)} %)?`
      )
    ) {
      return;
    }
    setBusyKey(`del-${rule.id}`);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.delete(`/user/required-margins/${rule.id}`);
      setRules(data.rules || []);
      setOperators(data.operators || []);
      onBanner?.({
        type: 'success',
        text: data.message || `Deleted rule for ${rule.operator_id}.`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to delete rule'),
      });
    } finally {
      setBusyKey('');
    }
  }

  async function handleSaveGlobal(e) {
    e.preventDefault();
    setSavingGlobal(true);
    onBanner?.({ type: '', text: '' });
    try {
      const parsedVal =
        globalRequiredMargin.trim() === '' ? 0 : Number.parseFloat(globalRequiredMargin);
      await client.put('/user/margin-settings', {
        global_required_margin: parsedVal,
      });
      onBanner?.({
        type: 'success',
        text: `Global fallback required margin saved (${Number(parsedVal || 0).toFixed(2)}%).`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to save global required margin'),
      });
    } finally {
      setSavingGlobal(false);
    }
  }

  const selectedOpMeta = operators.find((o) => o.operator_id === formOperatorId);

  return (
    <div className="space-y-5">
      {/* Header Bar with Top-Right Blue Add Margin + Button */}
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            Margin Settings / Required Margin
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            If available margin drops below your required margin, the recharge will fail
            automatically without debiting your wallet.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
        >
          Add Margin +
        </button>
      </div>

      {/* Main 7-Column Operator-Wise Required Margin Table */}
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Loading required margin rules...
          </div>
        ) : rules.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              No operator required margin rules configured yet.
            </p>
            <p className="text-xs text-slate-500">
              Click <strong>Add Margin +</strong> to set a minimum margin or fixed margin per operator.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-bold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-bold text-slate-600">Margin</th>
                  <th className="px-4 py-3 text-left font-bold text-slate-600">Admin Status</th>
                  <th className="px-4 py-3 text-left font-bold text-slate-600">Available Stock</th>
                  <th className="px-4 py-3 text-left font-bold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-bold text-slate-600">Fix Margin</th>
                  <th className="px-4 py-3 text-right font-bold text-slate-600">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rules.map((row) => {
                  const statusBusy = busyKey === `${row.id}-is_active`;
                  const fixBusy = busyKey === `${row.id}-fix_margin`;
                  const delBusy = busyKey === `del-${row.id}`;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <OperatorLogoBadge
                          operatorId={row.operator_id}
                          operatorName={row.operator_name}
                        />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono text-sm font-extrabold text-slate-900">
                          {Number(row.margin_percent || 0).toFixed(2)} %
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          Live Available: {formatLiveAvailableRange(row)}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                            row.admin_status === 'Active'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {row.admin_status || 'Active'}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center rounded-full bg-emerald-100 border border-emerald-200 px-3 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                          {formatINR(row.available_stock || 0)}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <ToggleSwitch
                          checked={Boolean(row.is_active)}
                          disabled={statusBusy}
                          onChange={() => handleToggleField(row, 'is_active')}
                          color="purple"
                        />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <ToggleSwitch
                          checked={Boolean(row.fix_margin)}
                          disabled={fixBusy}
                          onChange={() => handleToggleField(row, 'fix_margin')}
                          color="purple"
                        />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => openUpdateModal(row)}
                          className="rounded-lg bg-purple-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-purple-700"
                        >
                          Update
                        </button>
                        <button
                          type="button"
                          disabled={delBusy}
                          onClick={() => handleDelete(row)}
                          className="rounded-lg bg-purple-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-purple-800 disabled:opacity-50"
                        >
                          {delBusy ? 'Deleting...' : 'Delete'}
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

      {/* Compact Global Fallback Card */}
      <form
        onSubmit={handleSaveGlobal}
        className="rounded-xl bg-white border border-slate-200 shadow-sm px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="text-xs text-slate-600">
          <span className="font-bold text-slate-800">Global Default Required Margin (%):</span>{' '}
          Used for operators that do not have an active rule above (also overridable per API call via{' '}
          <code className="font-mono">min_margin</code>).
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={globalRequiredMargin}
            onChange={(e) => setGlobalRequiredMargin(e.target.value)}
            className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-purple-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={savingGlobal}
            className="rounded-lg bg-purple-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-purple-700 disabled:opacity-50"
          >
            {savingGlobal ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>

      {/* Add / Update Margin Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                {editingRule ? `Update Margin · ${editingRule.operator_name || editingRule.operator_id}` : 'Add Required Margin'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 font-bold text-base leading-none"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveModal} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Operator</label>
                <select
                  value={formOperatorId}
                  disabled={Boolean(editingRule)}
                  onChange={(e) => setFormOperatorId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                >
                  {operators.map((op) => (
                    <option key={op.operator_id} value={op.operator_id}>
                      {op.operator_name} ({op.operator_id}) — Avail: {formatLiveAvailableRange(op)}
                    </option>
                  ))}
                </select>
                {selectedOpMeta && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Admin Status: <strong>{selectedOpMeta.admin_status}</strong> · Available Stock:{' '}
                    <strong>{formatINR(selectedOpMeta.available_stock)}</strong> · Live Available:{' '}
                    <strong>{formatLiveAvailableRange(selectedOpMeta)}</strong>
                  </p>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Margin (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  required
                  value={formMargin}
                  onChange={(e) => setFormMargin(e.target.value)}
                  placeholder="1.50"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="rounded-lg border border-slate-200 px-3 py-2.5 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Status</span>
                  <ToggleSwitch
                    checked={formActive}
                    onChange={() => setFormActive((prev) => !prev)}
                    color="purple"
                  />
                </div>

                <div className="rounded-lg border border-slate-200 px-3 py-2.5 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Fix Margin</span>
                  <ToggleSwitch
                    checked={formFixMargin}
                    onChange={() => setFormFixMargin((prev) => !prev)}
                    color="purple"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModal}
                  className="rounded-lg bg-blue-600 px-5 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingModal ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
