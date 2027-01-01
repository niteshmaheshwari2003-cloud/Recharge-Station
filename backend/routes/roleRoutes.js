const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requirePermission } = require('../middleware/auth');
const {
  PERMISSION_MODULES,
  VALID_MODULE_KEYS,
  ensureRolesSchema,
  mapRoleNameToUserRoleBucket,
  getRolePermissionsMap,
} = require('../services/roleService');

const router = express.Router();

router.use(verifyToken, requireAdmin);

router.get('/modules', requirePermission('roles', 'view'), (_req, res) => {
  return res.status(200).json({
    status: 'OK',
    modules: PERMISSION_MODULES,
  });
});

router.get('/', (req, res, next) => {
  if (req.user?.is_super_admin) return next();
  const canViewRoles = Boolean(req.user?.permissions?.roles?.can_view);
  const canManageUsers = Boolean(
    req.user?.permissions?.users?.can_view ||
      req.user?.permissions?.users?.can_add ||
      req.user?.permissions?.users?.can_edit
  );
  if (canViewRoles || canManageUsers) return next();
  return requirePermission('roles', 'view')(req, res, next);
}, async (_req, res) => {
  try {
    await ensureRolesSchema();
    const [rows] = await pool.execute(
      `SELECT r.id, r.name, r.description, r.is_system, r.created_at, r.updated_at,
              COUNT(CASE WHEN COALESCE(u.is_deleted, 0) = 0 THEN u.id END) AS users_count
       FROM roles r
       LEFT JOIN users u ON u.role_id = r.id
       GROUP BY r.id, r.name, r.description, r.is_system, r.created_at, r.updated_at
       ORDER BY r.is_system DESC, r.id ASC`
    );

    return res.status(200).json({
      status: 'OK',
      modules: PERMISSION_MODULES,
      roles: rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        description: row.description || '',
        is_system: Boolean(row.is_system),
        users_count: Number(row.users_count || 0),
        created_at: row.created_at,
        updated_at: row.updated_at,
      })),
    });
  } catch (err) {
    console.error('List roles error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/', requirePermission('roles', 'add'), async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 64) : '';
  const description =
    typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 255) : '';

  if (!name) {
    return res.status(400).json({ status: 'ERROR', message: 'Role name is required.' });
  }

  let conn;
  try {
    await ensureRolesSchema();
    const [dup] = await pool.execute(
      'SELECT id FROM roles WHERE LOWER(name) = LOWER(?) LIMIT 1',
      [name]
    );
    if (dup.length > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Role "${name}" already exists.`,
      });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [insertResult] = await conn.execute(
      'INSERT INTO roles (name, description, is_system) VALUES (?, ?, 0)',
      [name, description || null]
    );
    const roleId = insertResult.insertId;

    for (const mod of PERMISSION_MODULES) {
      const defView = mod.key === 'dashboard' ? 1 : 0;
      await conn.execute(
        `INSERT INTO role_permissions (role_id, module, can_view, can_add, can_edit, can_delete)
         VALUES (?, ?, ?, 0, 0, 0)`,
        [roleId, mod.key, defView]
      );
    }

    await conn.commit();

    return res.status(201).json({
      status: 'OK',
      message: `Created role "${name}".`,
      role: {
        id: Number(roleId),
        name,
        description,
        is_system: false,
        users_count: 0,
      },
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback errors
      }
    }
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ status: 'CONFLICT', message: `Role "${name}" already exists.` });
    }
    console.error('Create role error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) conn.release();
  }
});

router.put('/:id', requirePermission('roles', 'edit'), async (req, res) => {
  const roleId = Number(req.params.id);
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 64) : '';
  const description =
    req.body?.description !== undefined
      ? String(req.body.description || '').trim().slice(0, 255)
      : undefined;

  if (!Number.isInteger(roleId) || roleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid role ID is required.' });
  }
  if (!name) {
    return res.status(400).json({ status: 'ERROR', message: 'Role name is required.' });
  }

  try {
    await ensureRolesSchema();
    const [rows] = await pool.execute('SELECT * FROM roles WHERE id = ? LIMIT 1', [roleId]);
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Role not found.' });
    }

    const cur = rows[0];
    if (String(cur.name).toLowerCase() === 'superadmin' && name.toLowerCase() !== 'superadmin') {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'SuperAdmin system role cannot be renamed.',
      });
    }

    const [dup] = await pool.execute(
      'SELECT id FROM roles WHERE LOWER(name) = LOWER(?) AND id <> ? LIMIT 1',
      [name, roleId]
    );
    if (dup.length > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Another role named "${name}" already exists.`,
      });
    }

    const nextDesc = description !== undefined ? description || null : cur.description;
    await pool.execute('UPDATE roles SET name = ?, description = ? WHERE id = ?', [
      name,
      nextDesc,
      roleId,
    ]);

    const nextBucket = mapRoleNameToUserRoleBucket(name);
    await pool.execute('UPDATE users SET role = ? WHERE role_id = ?', [nextBucket, roleId]);

    const [[countRow]] = await pool.execute(
      'SELECT COUNT(*) AS cnt FROM users WHERE role_id = ? AND COALESCE(is_deleted, 0) = 0',
      [roleId]
    );

    return res.status(200).json({
      status: 'OK',
      message: `Updated role "${name}".`,
      role: {
        id: Number(cur.id),
        name,
        description: nextDesc || '',
        is_system: Boolean(cur.is_system),
        users_count: Number(countRow?.cnt || 0),
      },
    });
  } catch (err) {
    console.error('Update role error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/:id', requirePermission('roles', 'delete'), async (req, res) => {
  const roleId = Number(req.params.id);
  if (!Number.isInteger(roleId) || roleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid role ID is required.' });
  }

  try {
    await ensureRolesSchema();
    const [rows] = await pool.execute('SELECT * FROM roles WHERE id = ? LIMIT 1', [roleId]);
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Role not found.' });
    }

    const role = rows[0];
    if (String(role.name).toLowerCase() === 'superadmin') {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'SuperAdmin role cannot be deleted.',
      });
    }
    if (Boolean(role.is_system)) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: `Default system role "${role.name}" cannot be deleted.`,
      });
    }

    const [[userCountRow]] = await pool.execute(
      'SELECT COUNT(*) AS cnt FROM users WHERE role_id = ? AND COALESCE(is_deleted, 0) = 0',
      [roleId]
    );
    const assignedCount = Number(userCountRow?.cnt || 0);
    if (assignedCount > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Cannot delete role "${role.name}" because ${assignedCount} active user(s) are assigned to it. Reassign those users first.`,
      });
    }

    await pool.execute('DELETE FROM roles WHERE id = ?', [roleId]);

    return res.status(200).json({
      status: 'OK',
      message: `Deleted role "${role.name}".`,
    });
  } catch (err) {
    console.error('Delete role error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/:id/permissions', requirePermission('roles', 'view'), async (req, res) => {
  const roleId = Number(req.params.id);
  if (!Number.isInteger(roleId) || roleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid role ID is required.' });
  }

  try {
    await ensureRolesSchema();
    const [rows] = await pool.execute('SELECT * FROM roles WHERE id = ? LIMIT 1', [roleId]);
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Role not found.' });
    }

    const role = rows[0];
    const { isSuperAdmin, permissions } = await getRolePermissionsMap(role.id, role.name);

    const permissionRows = PERMISSION_MODULES.map((m) => ({
      module: m.key,
      label: m.label,
      description: m.description,
      can_view: Boolean(permissions[m.key]?.can_view),
      can_add: Boolean(permissions[m.key]?.can_add),
      can_edit: Boolean(permissions[m.key]?.can_edit),
      can_delete: Boolean(permissions[m.key]?.can_delete),
    }));

    return res.status(200).json({
      status: 'OK',
      role: {
        id: Number(role.id),
        name: role.name,
        description: role.description || '',
        is_system: Boolean(role.is_system),
        is_super_admin: isSuperAdmin,
      },
      permissions: permissionRows,
    });
  } catch (err) {
    console.error('Get role permissions error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/:id/permissions', requirePermission('roles', 'edit'), async (req, res) => {
  const roleId = Number(req.params.id);
  if (!Number.isInteger(roleId) || roleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid role ID is required.' });
  }

  let conn;
  try {
    await ensureRolesSchema();
    const [rows] = await pool.execute('SELECT * FROM roles WHERE id = ? LIMIT 1', [roleId]);
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Role not found.' });
    }

    const role = rows[0];
    if (String(role.name).toLowerCase() === 'superadmin') {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'SuperAdmin always retains full access across every module.',
      });
    }

    const incoming = req.body?.permissions;
    const normalizedEntries = [];

    if (Array.isArray(incoming)) {
      for (const item of incoming) {
        const mod = String(item?.module || '').trim().toLowerCase();
        if (!VALID_MODULE_KEYS.has(mod)) continue;
        normalizedEntries.push({
          module: mod,
          can_view: Boolean(item.can_view),
          can_add: Boolean(item.can_add),
          can_edit: Boolean(item.can_edit),
          can_delete: Boolean(item.can_delete),
        });
      }
    } else if (incoming && typeof incoming === 'object') {
      for (const [key, item] of Object.entries(incoming)) {
        const mod = String(key || '').trim().toLowerCase();
        if (!VALID_MODULE_KEYS.has(mod)) continue;
        normalizedEntries.push({
          module: mod,
          can_view: Boolean(item?.can_view),
          can_add: Boolean(item?.can_add),
          can_edit: Boolean(item?.can_edit),
          can_delete: Boolean(item?.can_delete),
        });
      }
    } else {
      return res.status(400).json({
        status: 'ERROR',
        message: 'permissions array or object map is required.',
      });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    for (const entry of normalizedEntries) {
      await conn.execute(
        `INSERT INTO role_permissions (role_id, module, can_view, can_add, can_edit, can_delete)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           can_view = VALUES(can_view),
           can_add = VALUES(can_add),
           can_edit = VALUES(can_edit),
           can_delete = VALUES(can_delete)`,
        [
          roleId,
          entry.module,
          entry.can_view ? 1 : 0,
          entry.can_add ? 1 : 0,
          entry.can_edit ? 1 : 0,
          entry.can_delete ? 1 : 0,
        ]
      );
    }

    await conn.commit();

    const { permissions } = await getRolePermissionsMap(role.id, role.name);
    const permissionRows = PERMISSION_MODULES.map((m) => ({
      module: m.key,
      label: m.label,
      description: m.description,
      can_view: Boolean(permissions[m.key]?.can_view),
      can_add: Boolean(permissions[m.key]?.can_add),
      can_edit: Boolean(permissions[m.key]?.can_edit),
      can_delete: Boolean(permissions[m.key]?.can_delete),
    }));

    return res.status(200).json({
      status: 'OK',
      message: `Saved module permissions for "${role.name}".`,
      permissions: permissionRows,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback errors
      }
    }
    console.error('Update role permissions error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
