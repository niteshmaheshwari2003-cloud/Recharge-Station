const pool = require('../config/db');

const PERMISSION_MODULES = [
  { key: 'dashboard', label: 'Dashboard', description: 'Admin home KPIs, balances & live summary' },
  { key: 'users', label: 'Users & KYC', description: 'Users, partners, API credentials & KYC approvals' },
  { key: 'vendors', label: 'Vendors & Stock', description: 'API vendors, opcodes, vendor balances & live stock' },
  { key: 'roles', label: 'Roles & Permissions', description: 'Manage roles and module access permissions' },
  { key: 'recharges', label: 'Recharges & Queue', description: 'Recharge processing, status resolve, refund & resend' },
  { key: 'reports', label: 'Reports & DayBook', description: 'Financial reports, DayBook, P&L & AI Audit' },
  { key: 'complaints', label: 'Complaints', description: 'Customer complaints, disputes & manual resolution' },
  { key: 'wallet', label: 'Wallet & Bank', description: 'Wallet adjustments, company banks, fund requests & VAN' },
  { key: 'settings', label: 'Settings & Switch', description: 'Switches, routing rules, margins, plans & WhatsApp/SMTP' },
];

const VALID_MODULE_KEYS = new Set(PERMISSION_MODULES.map((m) => m.key));

const FULL_PERMS = { can_view: 1, can_add: 1, can_edit: 1, can_delete: 1 };
const NONE_PERMS = { can_view: 0, can_add: 0, can_edit: 0, can_delete: 0 };

const DEFAULT_ROLES = [
  {
    name: 'SuperAdmin',
    description: 'Full unrestricted access to everything across the platform',
    is_system: 1,
    permissions: Object.fromEntries(PERMISSION_MODULES.map((m) => [m.key, FULL_PERMS])),
  },
  {
    name: 'Admin',
    description: 'Daily operations: users, recharges, refunds, complaints, wallet, and reports',
    is_system: 1,
    permissions: {
      dashboard: FULL_PERMS,
      users: FULL_PERMS,
      vendors: FULL_PERMS,
      roles: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      recharges: FULL_PERMS,
      reports: FULL_PERMS,
      complaints: FULL_PERMS,
      wallet: FULL_PERMS,
      settings: FULL_PERMS,
    },
  },
  {
    name: 'ApiUser',
    description: 'B2B API partner access: API keys, IP whitelist, callbacks, and own reports',
    is_system: 1,
    permissions: {
      dashboard: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      users: NONE_PERMS,
      vendors: NONE_PERMS,
      roles: NONE_PERMS,
      recharges: { can_view: 1, can_add: 1, can_edit: 0, can_delete: 0 },
      reports: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      complaints: { can_view: 1, can_add: 1, can_edit: 0, can_delete: 0 },
      wallet: { can_view: 1, can_add: 1, can_edit: 0, can_delete: 0 },
      settings: { can_view: 1, can_add: 0, can_edit: 1, can_delete: 0 },
    },
  },
  {
    name: 'Retailer',
    description: 'Web/app retailer access: perform recharges, view own wallet, ledger, and own recharge reports',
    is_system: 1,
    permissions: {
      dashboard: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      users: NONE_PERMS,
      vendors: NONE_PERMS,
      roles: NONE_PERMS,
      recharges: { can_view: 1, can_add: 1, can_edit: 0, can_delete: 0 },
      reports: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      complaints: { can_view: 1, can_add: 1, can_edit: 0, can_delete: 0 },
      wallet: { can_view: 1, can_add: 1, can_edit: 0, can_delete: 0 },
      settings: NONE_PERMS,
    },
  },
  {
    name: 'TEST API',
    description: 'Sandbox/testing API access for integration verification',
    is_system: 1,
    permissions: {
      dashboard: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      users: NONE_PERMS,
      vendors: NONE_PERMS,
      roles: NONE_PERMS,
      recharges: { can_view: 1, can_add: 1, can_edit: 0, can_delete: 0 },
      reports: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      complaints: NONE_PERMS,
      wallet: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      settings: NONE_PERMS,
    },
  },
  {
    name: 'Employee',
    description: 'Limited staff access strictly controlled by assigned module permissions',
    is_system: 1,
    permissions: {
      dashboard: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      users: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      vendors: NONE_PERMS,
      roles: NONE_PERMS,
      recharges: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      reports: { can_view: 1, can_add: 0, can_edit: 0, can_delete: 0 },
      complaints: { can_view: 1, can_add: 0, can_edit: 1, can_delete: 0 },
      wallet: NONE_PERMS,
      settings: NONE_PERMS,
    },
  },
];

let rolesReadyPromise = null;

function mapRoleNameToUserRoleBucket(roleName) {
  const clean = String(roleName || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (clean === 'RETAILER' || clean === 'PARTNER' || clean === 'USER') return 'RETAILER';
  if (clean === 'DISTRIBUTOR') return 'DISTRIBUTOR';
  if (clean === 'APIUSER' || clean === 'TESTAPI') return 'APIUSER';
  return 'ADMIN';
}

async function seedRolePermissionsIfMissing(roleId, defaultPermsMap) {
  const [existing] = await pool.execute(
    'SELECT module FROM role_permissions WHERE role_id = ?',
    [roleId]
  );
  const existingSet = new Set(existing.map((r) => String(r.module).toLowerCase()));

  for (const mod of PERMISSION_MODULES) {
    if (existingSet.has(mod.key)) continue;
    const p = defaultPermsMap?.[mod.key] || NONE_PERMS;
    await pool.execute(
      `INSERT IGNORE INTO role_permissions (role_id, module, can_view, can_add, can_edit, can_delete)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [roleId, mod.key, p.can_view ? 1 : 0, p.can_add ? 1 : 0, p.can_edit ? 1 : 0, p.can_delete ? 1 : 0]
    );
  }
}

async function ensureRolesSchema() {
  if (rolesReadyPromise) return rolesReadyPromise;

  rolesReadyPromise = (async () => {
    try {
      await pool.execute(`
        CREATE TABLE IF NOT EXISTS roles (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          name VARCHAR(64) NOT NULL UNIQUE,
          description VARCHAR(255) NULL,
          is_system TINYINT(1) NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await pool.execute(`
        CREATE TABLE IF NOT EXISTS role_permissions (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          role_id BIGINT UNSIGNED NOT NULL,
          module VARCHAR(64) NOT NULL,
          can_view TINYINT(1) NOT NULL DEFAULT 0,
          can_add TINYINT(1) NOT NULL DEFAULT 0,
          can_edit TINYINT(1) NOT NULL DEFAULT 0,
          can_delete TINYINT(1) NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_role_module (role_id, module),
          CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [userCols] = await pool.execute('SHOW COLUMNS FROM users');
      const colNames = new Set(userCols.map((c) => String(c.Field).toLowerCase()));
      const roleCol = userCols.find((c) => String(c.Field).toLowerCase() === 'role');
      const roleColType = String(roleCol?.Type || '').toLowerCase();

      const alters = [];
      if (roleColType.startsWith('enum')) {
        alters.push("MODIFY COLUMN role VARCHAR(64) NOT NULL DEFAULT 'RETAILER'");
      }
      if (!colNames.has('role_id')) {
        alters.push('ADD COLUMN role_id BIGINT UNSIGNED NULL AFTER role');
      }
      if (alters.length > 0) {
        await pool.execute(`ALTER TABLE users ${alters.join(', ')}`);
      }
      if (!colNames.has('role_id')) {
        await pool
          .execute('CREATE INDEX idx_users_role_id ON users (role_id)')
          .catch(() => {});
      }

      // Seed default roles idempotently
      for (const def of DEFAULT_ROLES) {
        await pool.execute(
          `INSERT INTO roles (name, description, is_system)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE
             is_system = GREATEST(is_system, VALUES(is_system)),
             description = COALESCE(NULLIF(description, ''), VALUES(description))`,
          [def.name, def.description, def.is_system]
        );
      }

      const [allRoles] = await pool.execute('SELECT id, name FROM roles');
      const roleByKey = new Map(
        allRoles.map((r) => [String(r.name).trim().toLowerCase(), r])
      );

      for (const def of DEFAULT_ROLES) {
        const rec = roleByKey.get(def.name.toLowerCase());
        if (rec) {
          await seedRolePermissionsIfMissing(rec.id, def.permissions);
        }
      }

      // Backfill users.role_id for legacy rows missing role_id
      const superAdminId = roleByKey.get('superadmin')?.id;
      const retailerId = roleByKey.get('retailer')?.id;
      const apiUserId = roleByKey.get('apiuser')?.id;
      const employeeId = roleByKey.get('employee')?.id;
      const testApiId = roleByKey.get('test api')?.id;

      if (superAdminId) {
        await pool.execute(
          "UPDATE users SET role_id = ? WHERE role_id IS NULL AND UPPER(role) IN ('ADMIN', 'SUPERADMIN')",
          [superAdminId]
        );
      }
      if (apiUserId) {
        await pool.execute(
          "UPDATE users SET role_id = ? WHERE role_id IS NULL AND UPPER(role) = 'APIUSER'",
          [apiUserId]
        );
      }
      if (testApiId) {
        await pool.execute(
          "UPDATE users SET role_id = ? WHERE role_id IS NULL AND UPPER(role) IN ('TEST API', 'TESTAPI')",
          [testApiId]
        );
      }
      if (employeeId) {
        await pool.execute(
          "UPDATE users SET role_id = ? WHERE role_id IS NULL AND UPPER(role) = 'EMPLOYEE'",
          [employeeId]
        );
      }
      if (retailerId) {
        await pool.execute('UPDATE users SET role_id = ? WHERE role_id IS NULL', [retailerId]);
      }
    } catch (err) {
      rolesReadyPromise = null;
      console.warn('[Roles] ensureRolesSchema warning:', err.message);
    }
  })();

  return rolesReadyPromise;
}

function buildFullPermissionsMap() {
  return Object.fromEntries(
    PERMISSION_MODULES.map((m) => [
      m.key,
      { can_view: true, can_add: true, can_edit: true, can_delete: true },
    ])
  );
}

async function getRolePermissionsMap(roleId, roleName) {
  await ensureRolesSchema();
  const normalizedName = String(roleName || '').trim().toLowerCase();
  if (normalizedName === 'superadmin') {
    return {
      isSuperAdmin: true,
      permissions: buildFullPermissionsMap(),
    };
  }

  const map = Object.fromEntries(
    PERMISSION_MODULES.map((m) => [
      m.key,
      { can_view: false, can_add: false, can_edit: false, can_delete: false },
    ])
  );

  if (!roleId) {
    return {
      isSuperAdmin: false,
      permissions: map,
    };
  }

  const [rows] = await pool.execute(
    'SELECT module, can_view, can_add, can_edit, can_delete FROM role_permissions WHERE role_id = ?',
    [roleId]
  );

  for (const row of rows) {
    const modKey = String(row.module || '').trim().toLowerCase();
    if (!VALID_MODULE_KEYS.has(modKey)) continue;
    map[modKey] = {
      can_view: Boolean(row.can_view),
      can_add: Boolean(row.can_add),
      can_edit: Boolean(row.can_edit),
      can_delete: Boolean(row.can_delete),
    };
  }

  return {
    isSuperAdmin: false,
    permissions: map,
  };
}

async function resolveRoleByIdOrName({ roleId, roleName }) {
  await ensureRolesSchema();

  const parsedId = Number(roleId);
  if (Number.isInteger(parsedId) && parsedId > 0) {
    const [rows] = await pool.execute('SELECT * FROM roles WHERE id = ? LIMIT 1', [parsedId]);
    if (rows.length > 0) return rows[0];
  }

  const cleanName = String(roleName || '').trim();
  if (cleanName) {
    const [rows] = await pool.execute(
      'SELECT * FROM roles WHERE LOWER(name) = LOWER(?) LIMIT 1',
      [cleanName]
    );
    if (rows.length > 0) return rows[0];

    const bucket = mapRoleNameToUserRoleBucket(cleanName);
    const fallbackName =
      bucket === 'ADMIN' ? 'Admin' : bucket === 'APIUSER' ? 'ApiUser' : 'Retailer';
    const [fbRows] = await pool.execute(
      'SELECT * FROM roles WHERE LOWER(name) = LOWER(?) LIMIT 1',
      [fallbackName]
    );
    if (fbRows.length > 0) return fbRows[0];
  }

  return null;
}

module.exports = {
  PERMISSION_MODULES,
  VALID_MODULE_KEYS,
  DEFAULT_ROLES,
  ensureRolesSchema,
  mapRoleNameToUserRoleBucket,
  getRolePermissionsMap,
  buildFullPermissionsMap,
  resolveRoleByIdOrName,
};
