import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { getApiErrorMessage } from '../utils/formatters';

function PencilIcon() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
      />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
      />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default function AdminRolesSection({ onRolesChanged, onBanner }) {
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);

  // Add / Edit modal
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState(null);
  const [roleName, setRoleName] = useState('');
  const [roleDescription, setRoleDescription] = useState('');
  const [savingRole, setSavingRole] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingRole, setDeletingRole] = useState(false);

  // Permissions drawer/modal
  const [permRole, setPermRole] = useState(null);
  const [permRows, setPermRows] = useState([]);
  const [loadingPerms, setLoadingPerms] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);

  const loadRoles = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/roles');
      setRoles(data.roles || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load roles') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadRoles();
  }, [loadRoles]);

  function openAddModal() {
    setEditingRole(null);
    setRoleName('');
    setRoleDescription('');
    setRoleModalOpen(true);
  }

  function openEditModal(role) {
    setEditingRole(role);
    setRoleName(role.name || '');
    setRoleDescription(role.description || '');
    setRoleModalOpen(true);
  }

  async function handleRoleSubmit(e) {
    e.preventDefault();
    if (!roleName.trim()) return;
    setSavingRole(true);
    onBanner?.({ type: '', text: '' });
    try {
      if (editingRole) {
        const { data } = await client.put(`/admin/roles/${editingRole.id}`, {
          name: roleName.trim(),
          description: roleDescription.trim(),
        });
        onBanner?.({ type: 'success', text: data?.message || 'Role updated.' });
      } else {
        const { data } = await client.post('/admin/roles', {
          name: roleName.trim(),
          description: roleDescription.trim(),
        });
        onBanner?.({ type: 'success', text: data?.message || 'Role created.' });
      }
      setRoleModalOpen(false);
      await loadRoles();
      onRolesChanged?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save role') });
    } finally {
      setSavingRole(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeletingRole(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.delete(`/admin/roles/${deleteTarget.id}`);
      onBanner?.({ type: 'success', text: data?.message || 'Role deleted.' });
      setDeleteTarget(null);
      await loadRoles();
      onRolesChanged?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete role') });
    } finally {
      setDeletingRole(false);
    }
  }

  async function openPermissionsModal(role) {
    setPermRole(role);
    setPermRows([]);
    setLoadingPerms(true);
    try {
      const { data } = await client.get(`/admin/roles/${role.id}/permissions`);
      if (data?.role) setPermRole(data.role);
      setPermRows(data?.permissions || []);
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to load role permissions'),
      });
      setPermRole(null);
    } finally {
      setLoadingPerms(false);
    }
  }

  function togglePermCell(modKey, field) {
    if (permRole?.is_super_admin) return;
    setPermRows((prev) =>
      prev.map((row) => {
        if (row.module !== modKey) return row;
        const nextVal = !row[field];
        // Enabling add/edit/delete implies view access is helpful too
        const nextRow = { ...row, [field]: nextVal };
        if (field !== 'can_view' && nextVal) {
          nextRow.can_view = true;
        }
        return nextRow;
      })
    );
  }

  function toggleRowAll(modKey) {
    if (permRole?.is_super_admin) return;
    setPermRows((prev) =>
      prev.map((row) => {
        if (row.module !== modKey) return row;
        const allChecked = row.can_view && row.can_add && row.can_edit && row.can_delete;
        const target = !allChecked;
        return {
          ...row,
          can_view: target,
          can_add: target,
          can_edit: target,
          can_delete: target,
        };
      })
    );
  }

  function setAllPermissions(enabled) {
    if (permRole?.is_super_admin) return;
    setPermRows((prev) =>
      prev.map((row) => ({
        ...row,
        can_view: enabled,
        can_add: enabled,
        can_edit: enabled,
        can_delete: enabled,
      }))
    );
  }

  async function handleSavePermissions() {
    if (!permRole || permRole.is_super_admin) return;
    setSavingPerms(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put(`/admin/roles/${permRole.id}/permissions`, {
        permissions: permRows.map((r) => ({
          module: r.module,
          can_view: Boolean(r.can_view),
          can_add: Boolean(r.can_add),
          can_edit: Boolean(r.can_edit),
          can_delete: Boolean(r.can_delete),
        })),
      });
      onBanner?.({
        type: 'success',
        text: data?.message || `Updated permissions for "${permRole.name}".`,
      });
      setPermRole(null);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save permissions') });
    } finally {
      setSavingPerms(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Roles &amp; Permissions</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure system &amp; custom user roles and module-level View, Add, Edit, and Delete
            permissions.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-indigo-700"
        >
          <span>Add new +</span>
        </button>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading roles...</div>
        ) : roles.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">No roles found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600 w-20">Id</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Role Name</th>
                  <th className="px-4 py-3 text-center font-semibold text-slate-600 w-36">
                    Users Count
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600 w-44">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {roles.map((role) => {
                  const isSuperAdmin = String(role.name).toLowerCase() === 'superadmin';
                  const deleteBlocked =
                    isSuperAdmin || role.is_system || Number(role.users_count || 0) > 0;
                  const deleteTitle = isSuperAdmin
                    ? 'SuperAdmin cannot be deleted'
                    : role.is_system
                    ? 'Default system role cannot be deleted'
                    : Number(role.users_count || 0) > 0
                    ? `Cannot delete while ${role.users_count} active user(s) are assigned`
                    : 'Delete role';

                  return (
                    <tr key={role.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-600">
                        #{role.id}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">{role.name}</span>
                          {role.is_system && (
                            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700">
                              System
                            </span>
                          )}
                        </div>
                        {role.description && (
                          <div className="text-xs text-slate-500 mt-0.5">{role.description}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-flex min-w-[2.25rem] items-center justify-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">
                          {role.users_count ?? 0}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(role)}
                            title="Edit role"
                            aria-label={`Edit ${role.name}`}
                            className="inline-flex items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-indigo-700 hover:bg-indigo-100"
                          >
                            <PencilIcon />
                          </button>
                          <button
                            type="button"
                            disabled={deleteBlocked}
                            onClick={() => setDeleteTarget(role)}
                            title={deleteTitle}
                            aria-label={`Delete ${role.name}`}
                            className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <TrashIcon />
                          </button>
                          <button
                            type="button"
                            onClick={() => openPermissionsModal(role)}
                            title="Manage module permissions"
                            aria-label={`Permissions for ${role.name}`}
                            className="inline-flex items-center justify-center rounded-lg border border-amber-300 bg-amber-50 p-2 text-amber-800 hover:bg-amber-100"
                          >
                            <GearIcon />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Role Modal */}
      {roleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">
              {editingRole ? `Edit Role #${editingRole.id}` : 'Add New Role'}
            </h3>
            <form onSubmit={handleRoleSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Role Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  disabled={
                    editingRole && String(editingRole.name).toLowerCase() === 'superadmin'
                  }
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="e.g., Support Staff"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={roleDescription}
                  onChange={(e) => setRoleDescription(e.target.value)}
                  placeholder="Short note about what this role can do..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRoleModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRole}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {savingRole ? 'Saving...' : editingRole ? 'Save Role' : 'Create Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">
              Delete Role &ldquo;{deleteTarget.name}&rdquo;?
            </h3>
            <p className="mt-2 text-xs text-slate-600">
              This permanently removes the role and its permission rules. This action cannot be
              undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingRole}
                onClick={handleConfirmDelete}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deletingRole ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permissions Matrix Modal */}
      {permRole && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-3 sm:px-4">
          <div className="w-full max-w-3xl max-h-[90vh] rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-6 py-4 text-white">
              <div>
                <h3 className="text-base font-bold">
                  Permissions: {permRole.name}
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Assign module-level View, Add, Edit, and Delete access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPermRole(null)}
                className="rounded-lg px-2.5 py-1 text-sm font-bold text-slate-300 hover:bg-white/15 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {permRole.is_super_admin ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
                  SuperAdmin bypasses permission checks and always has full access to all modules.
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">
                    Tip: Checking Add, Edit, or Delete automatically enables View for that module.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAllPermissions(true)}
                      className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllPermissions(false)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Clear All
                    </button>
                  </div>
                </div>
              )}

              {loadingPerms ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Loading permissions...
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-4 py-3 text-left font-bold text-slate-700">Module</th>
                        <th className="px-3 py-3 text-center font-bold text-slate-700 w-20">View</th>
                        <th className="px-3 py-3 text-center font-bold text-slate-700 w-20">Add</th>
                        <th className="px-3 py-3 text-center font-bold text-slate-700 w-20">Edit</th>
                        <th className="px-3 py-3 text-center font-bold text-slate-700 w-20">
                          Delete
                        </th>
                        <th className="px-3 py-3 text-center font-bold text-slate-700 w-20">Row</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {permRows.map((row) => {
                        const allRow =
                          row.can_view && row.can_add && row.can_edit && row.can_delete;
                        return (
                          <tr key={row.module} className="hover:bg-slate-50">
                            <td className="px-4 py-3">
                              <div className="font-bold text-slate-900">{row.label}</div>
                              <div className="text-[11px] text-slate-500">{row.description}</div>
                            </td>
                            {['can_view', 'can_add', 'can_edit', 'can_delete'].map((field) => (
                              <td key={field} className="px-3 py-3 text-center">
                                <input
                                  type="checkbox"
                                  disabled={Boolean(permRole.is_super_admin)}
                                  checked={Boolean(row[field])}
                                  onChange={() => togglePermCell(row.module, field)}
                                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-60"
                                />
                              </td>
                            ))}
                            <td className="px-3 py-3 text-center">
                              <button
                                type="button"
                                disabled={Boolean(permRole.is_super_admin)}
                                onClick={() => toggleRowAll(row.module)}
                                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                              >
                                {allRow ? 'None' : 'All'}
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

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setPermRole(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Close
              </button>
              {!permRole.is_super_admin && (
                <button
                  type="button"
                  disabled={savingPerms || loadingPerms}
                  onClick={handleSavePermissions}
                  className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {savingPerms ? 'Saving...' : 'Save Permissions'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
