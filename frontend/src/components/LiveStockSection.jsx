import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { getSocket } from '../socket';
import { useAutoRefresh } from '../context/AutoRefreshContext';
import { CIRCLES, OPERATORS } from '../utils/constants';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const EMPTY_FILTERS = {
  operator: 'ALL',
  circle: 'ALL',
  type: 'ALL',
  gst_mode: 'ALL',
};

const EMPTY_FORM = {
  operator: 'VI',
  circle: 'MADHYA PRADESH',
  gst_mode: 'P2P',
  type: 'Normal',
  margin_percent: '3.00',
  available_stock: '50000',
  min_amount: '50',
  max_amount: '5000',
  status: 'ACTIVE',
};

const CIRCLE_CHOICES = Array.from(
  new Set([
    'ALL',
    'MADHYA PRADESH',
    'RAJASTHAN',
    'MAHARASHTRA',
    'DELHI',
    'GUJARAT',
    'PUNJAB',
    'BIHAR',
    ...CIRCLES,
  ])
);

export default function LiveStockSection({ isAdmin = false, onBanner }) {
  const { refreshEvent } = useAutoRefresh();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [stocks, setStocks] = useState([]);
  const [summary, setSummary] = useState({
    totalStockValue: 0,
    activeOperatorsCount: 0,
    activeCirclesCount: 0,
    lowStockCount: 0,
    lowStockThreshold: 5000,
    totalRows: 0,
  });
  const [options, setOptions] = useState({
    operators: OPERATORS,
    circles: CIRCLE_CHOICES,
    types: ['ROffer (6.0%)', 'Normal', 'Special'],
  });
  const [loading, setLoading] = useState(true);

  // Admin add/edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Admin balance top-up / deduct modal state
  const [balanceModalRow, setBalanceModalRow] = useState(null);
  const [balanceAction, setBalanceAction] = useState('ADD');
  const [balanceAmount, setBalanceAmount] = useState('');
  const [updatingBalance, setUpdatingBalance] = useState(false);

  const endpoint = isAdmin ? '/admin/stocks' : '/retailer/stocks';

  const fetchStocks = useCallback(
    async (activeFilters = filters, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = {};
        if (activeFilters.operator && activeFilters.operator !== 'ALL') {
          params.operator = activeFilters.operator;
        }
        if (activeFilters.circle && activeFilters.circle !== 'ALL') {
          params.circle = activeFilters.circle;
        }
        if (activeFilters.type && activeFilters.type !== 'ALL') {
          params.type = activeFilters.type;
        }
        if (activeFilters.gst_mode && activeFilters.gst_mode !== 'ALL') {
          params.gst_mode = activeFilters.gst_mode;
        }

        const { data } = await client.get(endpoint, { params });
        setStocks(data.stocks || []);
        if (data.summary) setSummary(data.summary);
        if (data.options) {
          setOptions({
            operators: data.options.operators?.length ? data.options.operators : OPERATORS,
            circles: data.options.circles?.length ? data.options.circles : CIRCLE_CHOICES,
            types: data.options.types?.length ? data.options.types : ['Normal', 'Special'],
          });
        }
      } catch (err) {
        if (!silent) {
          onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load stock list') });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [endpoint, filters, onBanner]
  );

  useEffect(() => {
    fetchStocks(EMPTY_FILTERS, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  useEffect(() => {
    if (refreshEvent.tick > 0) {
      fetchStocks(filters, !refreshEvent.manual);
    }
  }, [refreshEvent, filters, fetchStocks]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;

    const handleLiveStockOrMargin = () => {
      fetchStocks(filters, true);
    };

    sock.on('stock:updated', handleLiveStockOrMargin);
    sock.on('margin:updated', handleLiveStockOrMargin);
    sock.on('recharge:updated', handleLiveStockOrMargin);

    return () => {
      sock.off('stock:updated', handleLiveStockOrMargin);
      sock.off('margin:updated', handleLiveStockOrMargin);
      sock.off('recharge:updated', handleLiveStockOrMargin);
    };
  }, [filters, fetchStocks]);

  function handleSearchSubmit(e) {
    e.preventDefault();
    fetchStocks(filters);
  }

  function handleClearFilters() {
    setFilters(EMPTY_FILTERS);
    fetchStocks(EMPTY_FILTERS);
  }

  function openAddModal() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEditModal(row) {
    setEditingId(row.id);
    setForm({
      operator: row.operator || 'VI',
      circle: row.circle || 'ALL',
      gst_mode: row.gst_mode || 'P2P',
      type: row.type || 'Normal',
      margin_percent: String(row.margin_percent ?? '0'),
      available_stock: String(row.available_stock ?? '0'),
      min_amount: String(row.min_amount ?? '10'),
      max_amount: String(row.max_amount ?? '5000'),
      status: row.status || 'ACTIVE',
    });
    setFormOpen(true);
  }

  async function handleSaveStock(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const payload = {
        operator: form.operator.trim().toUpperCase(),
        circle: form.circle.trim() || 'ALL',
        gst_mode: form.gst_mode,
        type: form.type.trim() || 'Normal',
        margin_percent: Number(form.margin_percent),
        available_stock: Number(form.available_stock),
        min_amount: parseInt(form.min_amount, 10),
        max_amount: parseInt(form.max_amount, 10),
        status: form.status,
      };
      if (editingId) {
        await client.put(`/admin/stocks/${editingId}`, payload);
        onBanner?.({ type: 'success', text: `Updated stock slot #${editingId} (${payload.operator} · ${payload.circle}).` });
      } else {
        await client.post('/admin/stocks', payload);
        onBanner?.({ type: 'success', text: `Added new stock slot (${payload.operator} · ${payload.circle}).` });
      }
      setFormOpen(false);
      await fetchStocks(filters);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save stock slot') });
    } finally {
      setSaving(false);
    }
  }

  async function handleBalanceSubmit(e) {
    e.preventDefault();
    if (!balanceModalRow) return;
    setUpdatingBalance(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.patch(`/admin/stocks/${balanceModalRow.id}/balance`, {
        action: balanceAction,
        amount: Number(balanceAmount),
      });
      onBanner?.({
        type: 'success',
        text: `Stock #${balanceModalRow.id} (${balanceModalRow.operator} · ${balanceModalRow.circle}) balance updated to ${formatINR(
          data.stock?.available_stock
        )}.`,
      });
      setBalanceModalRow(null);
      setBalanceAmount('');
      await fetchStocks(filters);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update stock balance') });
    } finally {
      setUpdatingBalance(false);
    }
  }

  async function handleDeleteStock(row) {
    if (!window.confirm(`Delete stock slot #${row.id} (${row.operator} · ${row.circle})?`)) {
      return;
    }
    try {
      await client.delete(`/admin/stocks/${row.id}`);
      onBanner?.({ type: 'success', text: `Deleted stock slot #${row.id}.` });
      await fetchStocks(filters);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete stock slot') });
    }
  }

  return (
    <div className="space-y-4">
      {/* Compact Stock Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl bg-white border border-slate-200 px-4 py-3 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Total Stock Value
            </p>
            <p className="mt-0.5 text-lg font-extrabold text-emerald-700">
              {formatINR(summary.totalStockValue)}
            </p>
          </div>
          <span className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
            {summary.totalRows} Slots
          </span>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 px-4 py-3 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Active Operators / Circles
            </p>
            <p className="mt-0.5 text-lg font-extrabold text-slate-900">
              {summary.activeOperatorsCount} Operators · {summary.activeCirclesCount} Circles
            </p>
          </div>
          <span className="rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1 text-[11px] font-bold text-blue-700">
            LIVE
          </span>
        </div>

        <div
          className={`rounded-xl border px-4 py-3 shadow-sm flex items-center justify-between ${
            Number(summary.lowStockCount || 0) > 0
              ? 'bg-rose-50 border-rose-200'
              : 'bg-white border-slate-200'
          }`}
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Low-Stock Alerts (&lt; {formatINR(summary.lowStockThreshold || 5000)})
            </p>
            <p
              className={`mt-0.5 text-lg font-extrabold ${
                Number(summary.lowStockCount || 0) > 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {summary.lowStockCount || 0} Alert{Number(summary.lowStockCount || 0) === 1 ? '' : 's'}
            </p>
          </div>
          <span
            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border ${
              Number(summary.lowStockCount || 0) > 0
                ? 'bg-rose-600 text-white border-rose-700'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            {Number(summary.lowStockCount || 0) > 0 ? 'REFILL NEEDED' : 'HEALTHY'}
          </span>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
        <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
            <select
              value={filters.operator}
              onChange={(e) => setFilters((prev) => ({ ...prev, operator: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium bg-white"
            >
              <option value="ALL">All Operators</option>
              {Array.from(new Set([...OPERATORS, ...(options.operators || [])])).map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Circle</label>
            <select
              value={filters.circle}
              onChange={(e) => setFilters((prev) => ({ ...prev, circle: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium bg-white"
            >
              <option value="ALL">All Circles</option>
              {Array.from(new Set([...(options.circles || []), ...CIRCLE_CHOICES])).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">FilterType</label>
            <select
              value={filters.type}
              onChange={(e) => setFilters((prev) => ({ ...prev, type: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium bg-white"
            >
              <option value="ALL">All Types</option>
              {Array.from(
                new Set(['ROffer (6.0%)', 'Normal', 'Special', ...(options.types || [])])
              ).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Gst Mode</label>
            <select
              value={filters.gst_mode}
              onChange={(e) => setFilters((prev) => ({ ...prev, gst_mode: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium bg-white"
            >
              <option value="ALL">All</option>
              <option value="P2P">P2P</option>
              <option value="P2A">P2A</option>
            </select>
          </div>

          <div className="flex items-center gap-2 sm:col-span-2 justify-end flex-wrap">
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Search
            </button>
            <button
              type="button"
              onClick={handleClearFilters}
              disabled={loading}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Clear
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={openAddModal}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
              >
                + Add Stock
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Stock List Table */}
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Live Stock List</h2>
            <p className="text-[11px] text-slate-500">
              Operator & circle-wise real-time available stock and allowed recharge amount range
            </p>
          </div>
          <button
            type="button"
            onClick={() => fetchStocks(filters)}
            disabled={loading}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {loading ? 'Refreshing...' : '↻ Refresh'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left font-bold">#</th>
                <th className="px-4 py-3 text-left font-bold">Operator</th>
                <th className="px-4 py-3 text-left font-bold">Circles</th>
                <th className="px-4 py-3 text-left font-bold">Gst</th>
                <th className="px-4 py-3 text-left font-bold">Type</th>
                {isAdmin ? (
                  <>
                    <th className="px-4 py-3 text-right font-bold">Vendor Margin</th>
                    <th className="px-4 py-3 text-right font-bold">Spread</th>
                    <th className="px-4 py-3 text-right font-bold">User Margin</th>
                  </>
                ) : (
                  <th className="px-4 py-3 text-right font-bold">Margin</th>
                )}
                <th className="px-4 py-3 text-right font-bold">Available Stock</th>
                <th className="px-4 py-3 text-center font-bold">Amount</th>
                {isAdmin && (
                  <>
                    <th className="px-4 py-3 text-center font-bold">Status</th>
                    <th className="px-4 py-3 text-left font-bold">Updated</th>
                    <th className="px-4 py-3 text-right font-bold">Actions</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={isAdmin ? 13 : 8} className="px-4 py-8 text-center text-slate-500">
                    Loading live stock inventory...
                  </td>
                </tr>
              ) : stocks.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 13 : 8} className="px-4 py-8 text-center text-slate-500">
                    No stock rows found matching your filters.
                  </td>
                </tr>
              ) : (
                stocks.map((row, idx) => (
                  <tr
                    key={row.id}
                    className={`hover:bg-slate-50 transition-colors ${
                      row.is_low_stock ? 'bg-rose-50/40' : ''
                    }`}
                  >
                    <td className="px-4 py-3 font-semibold text-slate-500">{idx + 1}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{row.operator}</td>
                    <td className="px-4 py-3 font-medium text-slate-700">{row.circle}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                          row.gst_mode === 'P2P'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {row.gst_mode}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700 font-medium">{row.type}</td>
                    {isAdmin ? (
                      <>
                        <td className="px-4 py-3 text-right font-bold text-slate-700">
                          {Number(Number.parseFloat(row.vendor_margin ?? row.margin_percent ?? 0).toFixed(4))}%
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-amber-700">
                          {Number(Number.parseFloat(row.platform_spread ?? 1).toFixed(2))}%
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-emerald-700">
                          {Number(
                            Number.parseFloat(
                              row.user_margin ??
                                Math.max(0, Number.parseFloat(row.margin_percent || 0) - 1)
                            ).toFixed(4)
                          )}%
                        </td>
                      </>
                    ) : (
                      <td className="px-4 py-3 text-right font-bold text-indigo-700">
                        {Number(Number.parseFloat(row.user_margin ?? row.margin_percent ?? 0).toFixed(4))}%
                      </td>
                    )}
                    <td
                      className={`px-4 py-3 text-right font-extrabold ${
                        row.is_low_stock ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                    >
                      {formatINR(row.available_stock)}
                      {row.is_low_stock && (
                        <span className="ml-1.5 rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold text-rose-700">
                          LOW
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2.5 py-0.5 font-mono font-bold text-slate-800">
                        {row.min_amount}-{row.max_amount}
                      </span>
                    </td>
                    {isAdmin && (
                      <>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              row.status === 'ACTIVE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                          {formatDateTime(row.updated_at)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setBalanceModalRow(row);
                              setBalanceAction('ADD');
                              setBalanceAmount('');
                            }}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            Top-up / Pull
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(row)}
                            className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStock(row)}
                            className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            Delete
                          </button>
                        </td>
                      </>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="bg-gray-100 border-t border-gray-200 py-2 px-4 text-center">
          <span className="text-sm font-medium text-violet-600">
            Above Margins are Max Margin &amp; Total Stocks
          </span>
        </div>
      </div>

      {/* Admin Add / Edit Stock Modal */}
      {isAdmin && formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">
              {editingId ? `Edit Stock Slot #${editingId}` : 'Add Stock Slot'}
            </h3>
            <form onSubmit={handleSaveStock} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Operator
                  </label>
                  <input
                    type="text"
                    required
                    list="stock-operators-list"
                    value={form.operator}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, operator: e.target.value.toUpperCase() }))
                    }
                    placeholder="VI / JIO / AIRTEL / BSNL"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <datalist id="stock-operators-list">
                    {OPERATORS.map((op) => (
                      <option key={op} value={op} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Circle
                  </label>
                  <input
                    type="text"
                    required
                    list="stock-circles-list"
                    value={form.circle}
                    onChange={(e) => setForm((prev) => ({ ...prev, circle: e.target.value }))}
                    placeholder="MADHYA PRADESH"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <datalist id="stock-circles-list">
                    {CIRCLE_CHOICES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    GST Mode
                  </label>
                  <select
                    value={form.gst_mode}
                    onChange={(e) => setForm((prev) => ({ ...prev, gst_mode: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="P2P">P2P</option>
                    <option value="P2A">P2A</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Type</label>
                  <input
                    type="text"
                    required
                    value={form.type}
                    onChange={(e) => setForm((prev) => ({ ...prev, type: e.target.value }))}
                    placeholder="ROffer (6.0%) / Normal"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Margin (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    required
                    value={form.margin_percent}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, margin_percent: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Available Stock (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.available_stock}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, available_stock: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Min Amount (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={form.min_amount}
                    onChange={(e) => setForm((prev) => ({ ...prev, min_amount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Max Amount (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={form.max_amount}
                    onChange={(e) => setForm((prev) => ({ ...prev, max_amount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm((prev) => ({ ...prev, status: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Quick Stock Top-Up / Deduct Modal */}
      {isAdmin && balanceModalRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">
              Update Stock Balance — {balanceModalRow.operator} ({balanceModalRow.circle})
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Current Stock: <strong>{formatINR(balanceModalRow.available_stock)}</strong>
            </p>
            <form onSubmit={handleBalanceSubmit} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Action</label>
                <select
                  value={balanceAction}
                  onChange={(e) => setBalanceAction(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="ADD">ADD (Top-Up Stock)</option>
                  <option value="DEDUCT">DEDUCT (Pull Stock)</option>
                  <option value="SET">SET Exact Stock</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Amount (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={balanceAmount}
                  onChange={(e) => setBalanceAmount(e.target.value)}
                  placeholder="10000"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBalanceModalRow(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updatingBalance}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {updatingBalance ? 'Updating...' : 'Apply'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
