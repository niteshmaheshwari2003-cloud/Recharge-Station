import AdminUserFormPage from './AdminUserFormPage';

export default function AdminUserEditModal({
  userId,
  vendors = [],
  roles = null,
  packages = null,
  onClose,
  onSaved,
  onBanner,
}) {
  if (!userId) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-3 sm:px-4">
      <div className="w-full max-w-6xl max-h-[92vh] rounded-2xl bg-slate-50 shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-6 py-4 text-white">
          <div>
            <h3 className="text-base sm:text-lg font-bold">
              Edit User &amp; B2B API Configuration (#{userId})
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              General Info, Login Info, HKey/HPass UUIDs, and Callback URLs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1 text-sm font-bold text-slate-300 hover:bg-white/15 hover:text-white"
            aria-label="Close edit user modal"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <AdminUserFormPage
            userId={userId}
            vendors={vendors}
            roles={roles}
            packages={packages}
            isModal
            onCancel={onClose}
            onSaved={async (savedUser) => {
              await onSaved?.(savedUser);
              onClose?.();
            }}
            onBanner={onBanner}
          />
        </div>
      </div>
    </div>
  );
}
