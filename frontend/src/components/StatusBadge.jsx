const STATUS_STYLES = {
  SUCCESS: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  RESOLVED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  APPROVED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  PENDING: 'bg-amber-100 text-amber-800 border-amber-200',
  PROCESSING: 'bg-sky-100 text-sky-800 border-sky-200',
  FAILED: 'bg-rose-100 text-rose-800 border-rose-200',
  REJECTED: 'bg-rose-100 text-rose-800 border-rose-200',
  ACCEPTED: 'bg-amber-100 text-amber-800 border-amber-200',
  ACTIVE: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  ENABLED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  LIVE: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  READY: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  REGISTERED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  CREDITED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  INACTIVE: 'bg-slate-200 text-slate-700 border-slate-300',
  DISABLED: 'bg-slate-200 text-slate-700 border-slate-300',
  STOPPED: 'bg-rose-100 text-rose-800 border-rose-200',
  PAUSED: 'bg-rose-100 text-rose-800 border-rose-200',
  'COOLING DOWN': 'bg-amber-100 text-amber-800 border-amber-200',
};

export default function StatusBadge({ status, onClick, title }) {
  const raw = String(status || '').toUpperCase();
  const normalized = raw === 'ACCEPTED' ? 'PENDING' : raw;
  const style = STATUS_STYLES[normalized] || 'bg-slate-100 text-slate-700 border-slate-200';
  const baseClass = `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${style}`;

  if (typeof onClick === 'function') {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title}
        className={`${baseClass} cursor-pointer hover:ring-2 hover:ring-emerald-400 hover:brightness-95 transition`}
      >
        {normalized || 'UNKNOWN'}
      </button>
    );
  }

  return (
    <span title={title} className={baseClass}>
      {normalized || 'UNKNOWN'}
    </span>
  );
}
