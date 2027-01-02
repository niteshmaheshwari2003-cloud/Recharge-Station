const express = require('express');
const pool = require('../config/db');
const { rechargeQueue } = require('../config/queue');
const bcrypt = require('bcryptjs');
const {
  verifyToken,
  requireAdmin,
  requirePermission,
} = require('../middleware/auth');
const {
  finalizeTransaction,
  autoResolvePendingComplaints,
} = require('../services/settlement');
const { processLateSuccessReDebit } = require('../services/reDebitService');
const { checkVendorTransactionStatus } = require('../services/statusCheckService');
const { getOpenHighRiskCount, answerAdminChatQuestion } = require('../services/aiAuditService');
const { ensureDispatchColumns, dispatchBatched } = require('../services/dispatchService');
const { ensureOperatorStocksSetup } = require('../services/stockService');
const { getPendingKycCount, reviewKycRequest } = require('../services/kycService');
const { emitToRoom, emitAdminNavCounts } = require('../services/socketService');
const { getUnacknowledgedMarginDropCount } = require('../services/vendorMarginService');
const {
  ensureUserConfigSchema,
  normalizeUserGstMode,
  normalizeUserRole,
  formatAdminUserRecord,
} = require('../services/userConfigService');
const {
  ensureRolesSchema,
  resolveRoleByIdOrName,
  mapRoleNameToUserRoleBucket,
} = require('../services/roleService');
const { ensureUserApiCredential } = require('./developerApiRoutes');
const crypto = require('crypto');

const router = express.Router();

const VALID_TXN_STATUSES = new Set(['ACCEPTED', 'PROCESSING', 'PENDING', 'SUCCESS', 'FAILED']);

function isTestCallbackAllowed() {
  if (process.env.ENABLE_TEST_CALLBACKS === 'true') return true;
  if (process.env.ENABLE_TEST_CALLBACKS === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

router.use(verifyToken, requireAdmin);

// Enforce module-level RBAC permissions for Staff / Employee / Admin roles (SuperAdmin bypasses)
router.use((req, res, next) => {
  if (req.user?.is_super_admin) return next();
  const p = String(req.path || '').toLowerCase();
  const m = String(req.method || 'GET').toUpperCase();

  let mod = null;
  let action = 'view';

  if (p.startsWith('/users/') && p.includes('/wallet')) {
    mod = 'wallet';
    action = 'edit';
  } else if (p === '/wallet-ledger') {
    mod = 'wallet';
    action = m === 'GET' ? 'view' : 'edit';
  } else if (p.startsWith('/users') || p.startsWith('/api-users')) {
    mod = 'users';
    if (m === 'DELETE') action = 'delete';
    else if (p === '/users' && m === 'POST') action = 'add';
    else if (m === 'GET') action = 'view';
    else action = 'edit';
  } else if (p.startsWith('/transactions') || p.startsWith('/recharges')) {
    mod = 'recharges';
    action = m === 'GET' ? 'view' : 'edit';
  } else if (
    p.startsWith('/reports/') ||
    p === '/redebit-logs' ||
    p === '/activity-logs' ||
    p === '/ai-chat'
  ) {
    mod = 'reports';
    action = 'view';
  } else if (p === '/dashboard-summary') {
    mod = 'dashboard';
    action = 'view';
  } else {
    // /nav-counts, /wallet-summary, /sandbox-config, /queue-status
    return next();
  }

  return requirePermission(mod, action)(req, res, next);
});

const ADMIN_USER_SELECT_SQL = `
  SELECT u.id, u.name, u.email, u.phone, u.username,
         u.company_name, u.firm_name, u.gst_number, u.gst_type_id, u.gst_mode,
         u.state_id, u.address, u.pincode,
         u.role, u.role_id, r.name AS role_name,
         u.package_id, pkg.name AS package_name, u.package_plan,
         u.is_active, u.status, u.kyc_status, u.kyc_rejection_reason,
         u.is_locked, u.is_status_check, u.is_logout, u.can_use_new_recharge,
         u.assigned_vendor_id, u.vendor_id,
         u.two_factor_enabled, u.email_otp_enabled,
         u.wallet_balance, u.block_amount, u.block_amt, u.credit_limit,
         u.api_key, u.h_key AS u_h_key, u.h_pass AS u_h_pass,
         u.recharge_callback_url, u.complaint_callback_url AS u_complaint_callback_url,
         u.created_at, u.updated_at,
         ac.api_key AS cred_api_key, ac.h_key, ac.h_pass,
         ac.allowed_ips, ac.whitelisted_ips, ac.is_api_enabled,
         ac.callback_url, ac.complaint_callback_url, ac.dmt_callback_url,
         ac.last_used_at
  FROM users u
  LEFT JOIN roles r ON r.id = u.role_id
  LEFT JOIN packages pkg ON pkg.id = u.package_id
  LEFT JOIN api_credentials ac ON ac.user_id = u.id
`;

router.get('/packages', async (_req, res) => {
  try {
    await ensureUserConfigSchema();
    const [rows] = await pool.execute(
      'SELECT id, name, description, is_active FROM packages WHERE is_active = 1 ORDER BY id ASC'
    );
    return res.status(200).json({
      status: 'OK',
      packages: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        description: r.description || '',
      })),
    });
  } catch (err) {
    console.error('List packages error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/users', async (req, res) => {
  try {
    await ensureUserConfigSchema();
    await ensureRolesSchema();
    const [rows] = await pool.execute(
      `${ADMIN_USER_SELECT_SQL}
       WHERE COALESCE(u.is_deleted, 0) = 0
       ORDER BY u.id DESC`
    );

    return res.status(200).json({
      status: 'OK',
      users: rows.map(formatAdminUserRecord),
    });
  } catch (err) {
    console.error('Admin list users error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/users', async (req, res) => {
  const body = req.body || {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const phoneRaw = body.phone !== undefined ? body.phone : body.contact_no;
  const phone = typeof phoneRaw === 'string' ? phoneRaw.trim() || null : null;
  const username = typeof body.username === 'string' ? body.username.trim() || null : null;
  const companyName =
    typeof body.company_name === 'string' ? body.company_name.trim().slice(0, 150) || null : null;
  const firmName =
    typeof body.firm_name === 'string' ? body.firm_name.trim().slice(0, 150) || null : null;
  const gstNumber =
    typeof body.gst_number === 'string' ? body.gst_number.trim().toUpperCase().slice(0, 32) || null : null;
  const gstTypeId =
    typeof body.gst_type_id === 'string' && body.gst_type_id.trim() !== ''
      ? body.gst_type_id.trim().slice(0, 32)
      : 'ALL';
  const gstMode = normalizeUserGstMode(body.gst_mode, 'P2P');
  if (!gstMode) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'gst_mode must be P2P, P2A, or WITHOUT_GST.',
    });
  }
  const stateId =
    typeof body.state_id === 'string' ? body.state_id.trim().slice(0, 64) || null : null;
  const address =
    typeof body.address === 'string' ? body.address.trim().slice(0, 500) || null : null;
  const pincode =
    typeof body.pincode === 'string' ? body.pincode.trim().slice(0, 16) || null : null;

  const blockAmt = Math.max(
    0,
    Math.round(Number(body.block_amt !== undefined ? body.block_amt : body.block_amount || 0) * 100) / 100
  );
  const creditLimit = Math.max(0, Math.round(Number(body.credit_limit || 0) * 100) / 100);
  const rawVendorId = body.vendor_id !== undefined ? body.vendor_id : body.assigned_vendor_id;
  const vendorId = rawVendorId && Number(rawVendorId) > 0 ? Number(rawVendorId) : null;

  if (!name || !email || password.length < 6) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Name, valid Email Id, and Password (min 6 characters) are required.',
    });
  }

  try {
    await ensureUserConfigSchema();
    await ensureRolesSchema();

    const [dupRows] = await pool.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
    if (dupRows.length > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'Email is already registered.',
      });
    }

    const resolvedRole = await resolveRoleByIdOrName({
      roleId: body.role_id,
      roleName: body.role_name || body.role || 'Retailer',
    });
    if (!resolvedRole) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Selected role does not exist.',
      });
    }

    if (
      String(resolvedRole.name).toLowerCase() === 'superadmin' &&
      !req.user?.is_super_admin
    ) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Only SuperAdmin can assign the SuperAdmin role.',
      });
    }

    let packageId = body.package_id && Number(body.package_id) > 0 ? Number(body.package_id) : null;
    let packagePlan =
      typeof body.package_plan === 'string' && body.package_plan.trim() !== ''
        ? body.package_plan.trim()
        : 'Standard';
    if (packageId) {
      const [pkgRows] = await pool.execute('SELECT id, name FROM packages WHERE id = ? LIMIT 1', [
        packageId,
      ]);
      if (pkgRows.length > 0) {
        packagePlan = pkgRows[0].name;
      }
    } else {
      const [pkgByName] = await pool.execute(
        'SELECT id, name FROM packages WHERE LOWER(name) = LOWER(?) LIMIT 1',
        [packagePlan]
      );
      if (pkgByName.length > 0) {
        packageId = Number(pkgByName[0].id);
        packagePlan = pkgByName[0].name;
      }
    }

    const roleBucket = mapRoleNameToUserRoleBucket(resolvedRole.name);
    const passwordHash = await bcrypt.hash(password, 10);
    const apiKey = `rk_${crypto.randomBytes(24).toString('hex')}`;
    const hKey =
      typeof body.h_key === 'string' && body.h_key.trim() !== ''
        ? body.h_key.trim().slice(0, 128)
        : crypto.randomUUID();
    const hPass =
      typeof body.h_pass === 'string' && body.h_pass.trim() !== ''
        ? body.h_pass.trim().slice(0, 128)
        : crypto.randomUUID();
    const rechargeCallbackUrl =
      typeof (body.recharge_callback_url ?? body.callback_url) === 'string'
        ? String(body.recharge_callback_url ?? body.callback_url).trim().slice(0, 512) || null
        : null;
    const complaintCallbackUrl =
      typeof body.complaint_callback_url === 'string'
        ? body.complaint_callback_url.trim().slice(0, 512) || null
        : null;
    const allowedIps =
      typeof (body.allowed_ips ?? body.whitelisted_ips) === 'string'
        ? String(body.allowed_ips ?? body.whitelisted_ips)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .join(', ') || null
        : null;

    const isActive = body.is_active === false || Number(body.is_active) === 0 ? 0 : 1;
    const isLocked = body.is_locked === true || Number(body.is_locked) === 1 ? 1 : 0;
    const isStatusCheck =
      body.is_status_check === true || Number(body.is_status_check) === 1 ? 1 : 0;
    const isLogout = body.is_logout === true || Number(body.is_logout) === 1 ? 1 : 0;
    const canUseNewRecharge =
      body.can_use_new_recharge !== undefined
        ? body.can_use_new_recharge === false || Number(body.can_use_new_recharge) === 0
          ? 0
          : 1
        : 1;
    const isApiEnabled =
      body.is_api_enabled !== undefined
        ? body.is_api_enabled === true || Number(body.is_api_enabled) === 1
          ? 1
          : 0
        : roleBucket === 'APIUSER'
        ? 1
        : 0;
    const kycStatus = String(
      roleBucket === 'RETAILER' ? (body.kyc_status || 'PENDING') : 'APPROVED'
    ).toUpperCase();
    const accountStatus = isActive
      ? 'ACTIVE'
      : kycStatus !== 'APPROVED'
      ? 'PENDING_KYC'
      : 'PAUSED';

    const [insertResult] = await pool.execute(
      `INSERT INTO users (
         name, email, phone, username, company_name, firm_name, gst_number, gst_type_id, gst_mode,
         state_id, address, pincode, password_hash, role, role_id, package_id, package_plan,
         is_active, status, is_locked, is_status_check, is_logout, can_use_new_recharge, assigned_vendor_id, vendor_id,
         block_amount, block_amt, credit_limit, kyc_status, wallet_balance, api_key,
         h_key, h_pass, recharge_callback_url, complaint_callback_url
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, ?, ?, ?, ?, ?)`,
      [
        name,
        email,
        phone,
        username,
        companyName,
        firmName,
        gstNumber,
        gstTypeId,
        gstMode,
        stateId,
        address,
        pincode,
        passwordHash,
        roleBucket,
        resolvedRole.id,
        packageId,
        packagePlan,
        isActive,
        accountStatus,
        isLocked,
        isStatusCheck,
        isLogout,
        canUseNewRecharge,
        vendorId,
        vendorId,
        blockAmt,
        blockAmt,
        creditLimit,
        kycStatus,
        apiKey,
        hKey,
        hPass,
        rechargeCallbackUrl,
        complaintCallbackUrl,
      ]
    );

    const newUserId = insertResult.insertId;
    await ensureUserApiCredential(newUserId);
    await pool.execute(
      `UPDATE api_credentials
       SET api_key = ?, h_key = ?, h_pass = ?, allowed_ips = ?, whitelisted_ips = ?,
           is_api_enabled = ?, callback_url = ?, complaint_callback_url = ?
       WHERE user_id = ?`,
      [
        apiKey,
        hKey,
        hPass,
        allowedIps,
        allowedIps,
        isApiEnabled,
        rechargeCallbackUrl,
        complaintCallbackUrl,
        newUserId,
      ]
    );

    const [rows] = await pool.execute(
      `${ADMIN_USER_SELECT_SQL}
       WHERE u.id = ?
       LIMIT 1`,
      [newUserId]
    );

    return res.status(201).json({
      status: 'OK',
      message: `Created ${resolvedRole.name} user "${name}".`,
      user: formatAdminUserRecord(rows[0]),
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ status: 'CONFLICT', message: 'Email or API key already exists.' });
    }
    console.error('Admin create user error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/users/:id', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }

  try {
    await ensureUserConfigSchema();
    await ensureRolesSchema();
    await ensureUserApiCredential(targetUserId);
    const [rows] = await pool.execute(
      `${ADMIN_USER_SELECT_SQL}
       WHERE u.id = ?
       LIMIT 1`,
      [targetUserId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    return res.status(200).json({
      status: 'OK',
      user: formatAdminUserRecord(rows[0]),
    });
  } catch (err) {
    console.error('Admin get user error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/users/:id', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }

  try {
    await ensureUserConfigSchema();
    await ensureRolesSchema();
    const [existingRows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [
      targetUserId,
    ]);
    if (existingRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const cur = existingRows[0];
    const body = req.body || {};

    const name = body.name !== undefined ? String(body.name).trim() : cur.name;
    const email =
      body.email !== undefined ? (String(body.email).trim() || null) : cur.email;
    const phoneRaw = body.phone !== undefined ? body.phone : body.contact_no;
    const phone =
      phoneRaw !== undefined ? (String(phoneRaw).trim() || null) : cur.phone;
    const username =
      body.username !== undefined ? (String(body.username).trim() || null) : cur.username;
    const companyName =
      body.company_name !== undefined
        ? String(body.company_name || '').trim().slice(0, 150) || null
        : cur.company_name;
    const firmName =
      body.firm_name !== undefined
        ? String(body.firm_name || '').trim().slice(0, 150) || null
        : cur.firm_name;
    const gstNumber =
      body.gst_number !== undefined
        ? String(body.gst_number || '').trim().toUpperCase().slice(0, 32) || null
        : cur.gst_number;
    const gstTypeId =
      body.gst_type_id !== undefined
        ? String(body.gst_type_id || 'ALL').trim().slice(0, 32) || 'ALL'
        : cur.gst_type_id || 'ALL';
    let gstMode = normalizeUserGstMode(cur.gst_mode, 'P2P') || 'P2P';
    if (body.gst_mode !== undefined) {
      const parsedGstMode = normalizeUserGstMode(body.gst_mode, null);
      if (!parsedGstMode) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'gst_mode must be P2P, P2A, or WITHOUT_GST.',
        });
      }
      gstMode = parsedGstMode;
    }
    const stateId =
      body.state_id !== undefined
        ? String(body.state_id || '').trim().slice(0, 64) || null
        : cur.state_id;
    const address =
      body.address !== undefined
        ? String(body.address || '').trim().slice(0, 500) || null
        : cur.address;
    const pincode =
      body.pincode !== undefined
        ? String(body.pincode || '').trim().slice(0, 16) || null
        : cur.pincode;

    let role = cur.role;
    let roleId = cur.role_id || null;
    if (body.role_id !== undefined || body.role !== undefined || body.role_name !== undefined) {
      const resolvedRole = await resolveRoleByIdOrName({
        roleId: body.role_id,
        roleName: body.role_name !== undefined ? body.role_name : body.role,
      });
      if (resolvedRole) {
        if (
          String(resolvedRole.name).toLowerCase() === 'superadmin' &&
          Number(cur.role_id) !== Number(resolvedRole.id) &&
          !req.user?.is_super_admin
        ) {
          return res.status(403).json({
            status: 'FORBIDDEN',
            message: 'Only SuperAdmin can promote another user to SuperAdmin.',
          });
        }
        roleId = resolvedRole.id;
        role = mapRoleNameToUserRoleBucket(resolvedRole.name);
      } else if (body.role !== undefined) {
        role = normalizeUserRole(body.role, cur.role);
      }
    }

    let packageId = cur.package_id || null;
    let packagePlan =
      body.package_plan !== undefined
        ? String(body.package_plan).trim() || 'Standard'
        : cur.package_plan || 'Standard';
    if (body.package_id !== undefined) {
      const parsedPkgId = Number(body.package_id);
      if (Number.isInteger(parsedPkgId) && parsedPkgId > 0) {
        packageId = parsedPkgId;
        const [pkgRows] = await pool.execute('SELECT id, name FROM packages WHERE id = ? LIMIT 1', [
          parsedPkgId,
        ]);
        if (pkgRows.length > 0) {
          packagePlan = pkgRows[0].name;
        }
      } else {
        packageId = null;
      }
    }

    const blockRaw =
      body.block_amt !== undefined ? body.block_amt : body.block_amount;
    const blockAmount =
      blockRaw !== undefined
        ? Math.max(0, Math.round(Number(blockRaw || 0) * 100) / 100)
        : Number(cur.block_amt || cur.block_amount || 0);
    const creditLimit =
      body.credit_limit !== undefined
        ? Math.max(0, Math.round(Number(body.credit_limit || 0) * 100) / 100)
        : Number(cur.credit_limit || 0);
    const isActive =
      body.is_active !== undefined
        ? body.is_active === true || Number(body.is_active) === 1
          ? 1
          : 0
        : cur.is_active;
    const isLocked =
      body.is_locked !== undefined
        ? body.is_locked === true || Number(body.is_locked) === 1
          ? 1
          : 0
        : Number(cur.is_locked || 0);
    const isStatusCheck =
      body.is_status_check !== undefined
        ? body.is_status_check === true || Number(body.is_status_check) === 1
          ? 1
          : 0
        : Number(cur.is_status_check || 0);
    const isLogout =
      body.is_logout !== undefined
        ? body.is_logout === true || Number(body.is_logout) === 1
          ? 1
          : 0
        : Number(cur.is_logout || 0);
    const canUseNewRecharge =
      body.can_use_new_recharge !== undefined
        ? body.can_use_new_recharge === true || Number(body.can_use_new_recharge) === 1
          ? 1
          : 0
        : Number(cur.can_use_new_recharge ?? 1);
    const rawVendorVal =
      body.vendor_id !== undefined ? body.vendor_id : body.assigned_vendor_id;
    const assignedVendorId =
      rawVendorVal !== undefined
        ? rawVendorVal && Number(rawVendorVal) > 0
          ? Number(rawVendorVal)
          : null
        : cur.vendor_id || cur.assigned_vendor_id || null;

    if (!name) {
      return res.status(400).json({ status: 'ERROR', message: 'User name is required' });
    }

    let nextPasswordHash = cur.password_hash;
    if (typeof body.password === 'string' && body.password.trim() !== '') {
      if (body.password.trim().length < 6) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Password must be at least 6 characters when changing password.',
        });
      }
      nextPasswordHash = await bcrypt.hash(body.password.trim(), 10);
    }

    const cred = await ensureUserApiCredential(targetUserId);
    const nextApiKey =
      typeof body.api_key === 'string' && body.api_key.trim() !== ''
        ? body.api_key.trim().slice(0, 128)
        : cred?.api_key || cur.api_key;
    const hKey =
      body.h_key !== undefined
        ? String(body.h_key || '').trim().slice(0, 128) || null
        : cur.h_key || cred?.h_key || null;
    const hPass =
      body.h_pass !== undefined
        ? String(body.h_pass || '').trim().slice(0, 128) || null
        : cur.h_pass || cred?.h_pass || null;
    const rawAllowedIps =
      body.allowed_ips !== undefined
        ? body.allowed_ips
        : body.whitelisted_ips !== undefined
        ? body.whitelisted_ips
        : cred?.allowed_ips || cred?.whitelisted_ips || '';
    const allowedIps = typeof rawAllowedIps === 'string'
      ? rawAllowedIps
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ') || null
      : null;
    const isApiEnabled =
      body.is_api_enabled !== undefined
        ? body.is_api_enabled === true || Number(body.is_api_enabled) === 1
          ? 1
          : 0
        : Number(cred?.is_api_enabled ?? (role === 'APIUSER' ? 1 : 0));
    const incomingCallback =
      body.recharge_callback_url !== undefined
        ? body.recharge_callback_url
        : body.callback_url;
    const callbackUrl =
      incomingCallback !== undefined
        ? String(incomingCallback || '').trim().slice(0, 512) || null
        : cur.recharge_callback_url || cred?.callback_url || null;
    const complaintCallbackUrl =
      body.complaint_callback_url !== undefined
        ? String(body.complaint_callback_url || '').trim().slice(0, 512) || null
        : cur.complaint_callback_url || cred?.complaint_callback_url || null;
    const dmtCallbackUrl =
      body.dmt_callback_url !== undefined
        ? String(body.dmt_callback_url || '').trim().slice(0, 512) || null
        : cred?.dmt_callback_url || null;

    const bumpToken = isLogout === 1 ? 1 : 0;
    const nextAcctStatus = isActive
      ? 'ACTIVE'
      : String(cur.kyc_status || '').toUpperCase() !== 'APPROVED'
      ? 'PENDING_KYC'
      : 'PAUSED';

    await pool.execute(
      `UPDATE users
       SET name = ?, email = ?, phone = ?, username = ?,
           company_name = ?, firm_name = ?, gst_number = ?, gst_type_id = ?, gst_mode = ?,
           state_id = ?, address = ?, pincode = ?, password_hash = ?,
           role = ?, role_id = ?, package_id = ?, package_plan = ?,
           block_amount = ?, block_amt = ?, credit_limit = ?,
           is_active = ?, status = ?, is_locked = ?, is_status_check = ?, is_logout = ?, can_use_new_recharge = ?,
           token_version = token_version + ?,
           assigned_vendor_id = ?, vendor_id = ?, api_key = ?,
           h_key = ?, h_pass = ?, recharge_callback_url = ?, complaint_callback_url = ?
       WHERE id = ?`,
      [
        name,
        email,
        phone,
        username,
        companyName,
        firmName,
        gstNumber,
        gstTypeId,
        gstMode,
        stateId,
        address,
        pincode,
        nextPasswordHash,
        role,
        roleId,
        packageId,
        packagePlan,
        blockAmount,
        blockAmount,
        creditLimit,
        isActive,
        nextAcctStatus,
        isLocked,
        isStatusCheck,
        isLogout,
        canUseNewRecharge,
        bumpToken,
        assignedVendorId,
        assignedVendorId,
        nextApiKey,
        hKey,
        hPass,
        callbackUrl,
        complaintCallbackUrl,
        targetUserId,
      ]
    );

    await pool.execute(
      `UPDATE api_credentials
       SET api_key = ?, h_key = ?, h_pass = ?, allowed_ips = ?, whitelisted_ips = ?,
           is_api_enabled = ?, callback_url = ?, complaint_callback_url = ?, dmt_callback_url = ?
       WHERE user_id = ?`,
      [
        nextApiKey,
        hKey,
        hPass,
        allowedIps,
        allowedIps,
        isApiEnabled,
        callbackUrl,
        complaintCallbackUrl,
        dmtCallbackUrl,
        targetUserId,
      ]
    );

    const [updatedRows] = await pool.execute(
      `${ADMIN_USER_SELECT_SQL}
       WHERE u.id = ?
       LIMIT 1`,
      [targetUserId]
    );

    return res.status(200).json({
      status: 'OK',
      message: `Updated user ${name} (#${targetUserId}).`,
      user: formatAdminUserRecord(updatedRows[0]),
    });
  } catch (err) {
    console.error('Admin update user error:', err);
    return res.status(500).json({ status: 'ERROR', message: err.message || 'Internal server error' });
  }
});

router.post('/users/:id/approve-kyc', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }

  try {
    await ensureUserConfigSchema();
    const outcome = await reviewKycRequest({
      targetId: targetUserId,
      adminUserId: req.user.id,
      status: 'APPROVED',
      rejectionReason: '',
    });

    if (!outcome.ok) {
      return res.status(outcome.statusCode || 400).json({
        status: 'ERROR',
        message: outcome.message,
      });
    }

    const [rows] = await pool.execute(
      `${ADMIN_USER_SELECT_SQL}
       WHERE u.id = ?
       LIMIT 1`,
      [targetUserId]
    );

    emitToRoom('admin', 'kyc:updated', {
      user_id: targetUserId,
      kyc_status: 'APPROVED',
    }).catch(() => {});
    emitToRoom(`retailer:${targetUserId}`, 'kyc:updated', {
      user_id: targetUserId,
      kyc_status: 'APPROVED',
    }).catch(() => {});
    emitAdminNavCounts().catch(() => {});

    return res.status(200).json({
      status: 'OK',
      message: 'User KYC approved, account activated, and API key generated.',
      user: rows.length > 0 ? formatAdminUserRecord(rows[0]) : null,
      ...outcome.data,
    });
  } catch (err) {
    console.error('Approve user KYC error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/users/:id/reject-kyc', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }

  const rejectionReason =
    typeof req.body?.rejection_reason === 'string' && req.body.rejection_reason.trim() !== ''
      ? req.body.rejection_reason.trim()
      : typeof req.body?.reason === 'string' && req.body.reason.trim() !== ''
      ? req.body.reason.trim()
      : '';

  if (!rejectionReason) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Rejection reason is required when rejecting KYC',
    });
  }

  try {
    await ensureUserConfigSchema();
    const outcome = await reviewKycRequest({
      targetId: targetUserId,
      adminUserId: req.user.id,
      status: 'REJECTED',
      rejectionReason,
    });

    if (!outcome.ok) {
      return res.status(outcome.statusCode || 400).json({
        status: 'ERROR',
        message: outcome.message,
      });
    }

    const [rows] = await pool.execute(
      `${ADMIN_USER_SELECT_SQL}
       WHERE u.id = ?
       LIMIT 1`,
      [targetUserId]
    );

    emitToRoom('admin', 'kyc:updated', {
      user_id: targetUserId,
      kyc_status: 'REJECTED',
    }).catch(() => {});
    emitToRoom(`retailer:${targetUserId}`, 'kyc:updated', {
      user_id: targetUserId,
      kyc_status: 'REJECTED',
    }).catch(() => {});
    emitAdminNavCounts().catch(() => {});

    return res.status(200).json({
      status: 'OK',
      message: 'User KYC rejected.',
      user: rows.length > 0 ? formatAdminUserRecord(rows[0]) : null,
      ...outcome.data,
    });
  } catch (err) {
    console.error('Reject user KYC error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.patch('/users/:id/gst-mode', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }
  const parsedMode = normalizeUserGstMode(req.body?.gst_mode, null);
  if (!parsedMode) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'gst_mode must be P2P, P2A, or WITHOUT_GST.',
    });
  }

  try {
    await ensureUserConfigSchema();
    const [result] = await pool.execute(
      'UPDATE users SET gst_mode = ? WHERE id = ? AND COALESCE(is_deleted, 0) = 0',
      [parsedMode, targetUserId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }
    const [rows] = await pool.execute(`${ADMIN_USER_SELECT_SQL} WHERE u.id = ? LIMIT 1`, [
      targetUserId,
    ]);
    return res.status(200).json({
      status: 'OK',
      gst_mode: parsedMode,
      user: rows.length > 0 ? formatAdminUserRecord(rows[0]) : null,
      message: `Updated GST Mode to ${parsedMode}.`,
    });
  } catch (err) {
    console.error('Update user GST mode error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.patch('/users/:id/toggle-new-recharge', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }

  try {
    await ensureUserConfigSchema();
    const [existing] = await pool.execute(
      'SELECT id, name, can_use_new_recharge FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1',
      [targetUserId]
    );
    if (existing.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const current = Number(existing[0].can_use_new_recharge ?? 1) === 1;
    let nextVal = !current;
    if (req.body?.can_use_new_recharge !== undefined) {
      nextVal =
        req.body.can_use_new_recharge === true ||
        req.body.can_use_new_recharge === 1 ||
        req.body.can_use_new_recharge === '1' ||
        req.body.can_use_new_recharge === 'true';
    } else if (req.body?.enabled !== undefined) {
      nextVal =
        req.body.enabled === true ||
        req.body.enabled === 1 ||
        req.body.enabled === '1' ||
        req.body.enabled === 'true';
    }

    await pool.execute('UPDATE users SET can_use_new_recharge = ? WHERE id = ?', [
      nextVal ? 1 : 0,
      targetUserId,
    ]);

    const [updatedRows] = await pool.execute(
      `${ADMIN_USER_SELECT_SQL}
       WHERE u.id = ?
       LIMIT 1`,
      [targetUserId]
    );

    return res.status(200).json({
      status: 'OK',
      can_use_new_recharge: nextVal,
      message: `New Recharge ${nextVal ? 'ENABLED' : 'DISABLED'} for ${existing[0].name}.`,
      user: formatAdminUserRecord(updatedRows[0]),
    });
  } catch (err) {
    console.error('Toggle new recharge error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/users/:id/regenerate-hkeys', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }
  const which = String(req.body?.which || 'both').toLowerCase();
  try {
    await ensureUserConfigSchema();
    const cred = await ensureUserApiCredential(targetUserId);
    if (!cred) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }
    const [uRows] = await pool.execute('SELECT h_key, h_pass FROM users WHERE id = ? LIMIT 1', [
      targetUserId,
    ]);
    const nextHKey =
      which === 'h_key' || which === 'both'
        ? crypto.randomUUID()
        : uRows[0]?.h_key || cred.h_key || crypto.randomUUID();
    const nextHPass =
      which === 'h_pass' || which === 'both'
        ? crypto.randomUUID()
        : uRows[0]?.h_pass || cred.h_pass || crypto.randomUUID();

    await Promise.all([
      pool.execute('UPDATE users SET h_key = ?, h_pass = ? WHERE id = ?', [
        nextHKey,
        nextHPass,
        targetUserId,
      ]),
      pool.execute('UPDATE api_credentials SET h_key = ?, h_pass = ? WHERE user_id = ?', [
        nextHKey,
        nextHPass,
        targetUserId,
      ]),
    ]);

    return res.status(200).json({
      status: 'OK',
      user_id: targetUserId,
      h_key: nextHKey,
      h_pass: nextHPass,
      message: 'Regenerated security UUID keys.',
    });
  } catch (err) {
    console.error('Regenerate HKey/HPass error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/users/:id/regenerate-api-key', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }

  try {
    await ensureUserConfigSchema();
    const cred = await ensureUserApiCredential(targetUserId);
    if (!cred) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const nextKey = `sk_live_${crypto.randomBytes(24).toString('hex')}`;
    await Promise.all([
      pool.execute('UPDATE api_credentials SET api_key = ? WHERE user_id = ?', [
        nextKey,
        targetUserId,
      ]),
      pool.execute('UPDATE users SET api_key = ? WHERE id = ?', [nextKey, targetUserId]),
    ]);

    return res.status(200).json({
      status: 'OK',
      user_id: targetUserId,
      api_key: nextKey,
      message: 'API Key regenerated successfully.',
    });
  } catch (err) {
    console.error('Regenerate user API key error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

/**
 * Safe Soft-Delete User endpoint (DELETE /api/v1/admin/users/:id):
 * - Blocks deleting ADMIN users
 * - Blocks deleting users with PROCESSING / PENDING / ACCEPTED / INITIATED recharges
 * - Blocks non-zero wallet balances unless confirm_non_zero is explicitly provided
 * - Sets is_deleted = 1, is_active = 0, is_locked = 1, disables API access cleanly
 */
router.delete('/users/:id', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }

  if (targetUserId === Number(req.user.id)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'You cannot delete your own currently logged-in Admin account.',
    });
  }

  const confirmNonZero =
    req.query.confirm_non_zero === '1' ||
    req.query.confirm_non_zero === 'true' ||
    req.body?.confirm_non_zero === true ||
    req.body?.force === true;

  try {
    await ensureUserConfigSchema();
    const [userRows] = await pool.execute(
      `SELECT u.id, u.name, u.email, u.role, u.role_id, r.name AS role_name,
              u.wallet_balance, u.is_active, u.is_deleted
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       LIMIT 1`,
      [targetUserId]
    );

    if (userRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const target = userRows[0];
    if (Number(target.is_deleted) === 1) {
      return res.status(200).json({
        status: 'OK',
        soft_deleted: true,
        already_deleted: true,
        user_id: targetUserId,
        message: `User ${target.name} (#${targetUserId}) is already deleted.`,
      });
    }

    const targetRoleLower = String(target.role_name || target.role || '').trim().toLowerCase();
    if (
      targetRoleLower === 'superadmin' ||
      (targetRoleLower === 'admin' && String(target.role || '').toUpperCase() === 'ADMIN')
    ) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'SuperAdmin / Admin accounts cannot be deleted.',
      });
    }

    const [[activeTxnRow]] = await pool.execute(
      `SELECT COUNT(*) AS cnt
       FROM transactions
       WHERE user_id = ?
         AND status IN ('INITIATED', 'ACCEPTED', 'PROCESSING', 'PENDING')`,
      [targetUserId]
    );
    const activeCount = Number(activeTxnRow?.cnt || 0);
    if (activeCount > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Cannot delete user "${target.name}" while ${activeCount} PROCESSING/PENDING recharge(s) exist. Resolve or refund them first.`,
      });
    }

    const walletBal = Math.round(Number(target.wallet_balance || 0) * 100) / 100;
    if (Math.abs(walletBal) >= 0.01 && !confirmNonZero) {
      return res.status(409).json({
        status: 'CONFLICT',
        require_confirm: true,
        wallet_balance: walletBal,
        message: `User "${target.name}" still has a wallet balance of ₹${walletBal.toFixed(
          2
        )}. Settle balance to ₹0.00 or confirm soft-delete anyway.`,
      });
    }

    await pool.execute(
      `UPDATE users
       SET is_deleted = 1,
           is_active = 0,
           is_locked = 1,
           deleted_at = NOW(),
           token_version = token_version + 1
       WHERE id = ?`,
      [targetUserId]
    );

    await pool.execute('UPDATE api_credentials SET is_api_enabled = 0 WHERE user_id = ?', [
      targetUserId,
    ]);

    return res.status(200).json({
      status: 'OK',
      soft_deleted: true,
      user_id: targetUserId,
      message: `User "${target.name}" (#${targetUserId}) deactivated and soft-deleted (history preserved).`,
    });
  } catch (err) {
    console.error('Admin soft-delete user error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/users/:id/wallet', async (req, res) => {
  const targetUserId = Number(req.params.id);
  const type = typeof req.body?.type === 'string' ? req.body.type.trim().toUpperCase() : '';
  const parsedAmount = Number(req.body?.amount);
  const amount = Math.round(parsedAmount * 100) / 100;

  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid user ID is required',
    });
  }

  if ((type !== 'CREDIT' && type !== 'DEBIT') || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid type (CREDIT or DEBIT) and positive amount are required',
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [userRows] = await conn.execute(
      'SELECT id, wallet_balance FROM users WHERE id = ? FOR UPDATE',
      [targetUserId]
    );
    if (userRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'User not found',
      });
    }

    const openingBalance = Number(userRows[0].wallet_balance);

    if (type === 'CREDIT') {
      await conn.execute(
        'UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?',
        [amount, targetUserId]
      );
    } else {
      const [deductResult] = await conn.execute(
        'UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ? AND wallet_balance >= ?',
        [amount, targetUserId, amount]
      );
      if (deductResult.affectedRows === 0) {
        await conn.rollback();
        return res.status(400).json({
          status: 'FAILED',
          message: 'Insufficient wallet balance for debit',
        });
      }
    }

    const [updatedRows] = await conn.execute(
      'SELECT wallet_balance FROM users WHERE id = ?',
      [targetUserId]
    );
    const closingBalance = Number(updatedRows[0].wallet_balance);

    const adminTxnType = type === 'CREDIT' ? 'CREDIT_GIVEN' : 'RECHARGE_DEBIT';
    await conn.execute(
      `INSERT INTO wallet_ledger (user_id, txn_id, type, txn_type, amount, opening_balance, closing_balance, remark)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`,
      [
        targetUserId,
        type,
        adminTxnType,
        amount,
        openingBalance,
        closingBalance,
        type === 'CREDIT' ? 'Admin Credit / Udhaar Given' : 'Admin Manual Wallet Debit',
      ]
    );

    await conn.commit();

    return res.status(200).json({
      status: 'OK',
      user_id: targetUserId,
      type,
      amount,
      opening_balance: openingBalance,
      closing_balance: closingBalance,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback errors
      }
    }
    console.error('Admin wallet update error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  } finally {
    if (conn) {
      conn.release();
    }
  }
});

router.post('/transactions/:id/manual-action', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  const action = typeof req.body?.action === 'string' ? req.body.action.trim().toUpperCase() : '';
  const opTxnId =
    typeof req.body?.op_txn_id === 'string' && req.body.op_txn_id.trim() !== ''
      ? req.body.op_txn_id.trim().slice(0, 64)
      : null;
  const adminRemark =
    typeof req.body?.admin_remark === 'string' && req.body.admin_remark.trim() !== ''
      ? req.body.admin_remark.trim().slice(0, 500)
      : null;

  const validActions = new Set(['FORCE_SUCCESS', 'FORCE_FAIL_REFUND', 'LATE_SUCCESS_REDEBIT']);
  if (!rawIdentifier || !validActions.has(action)) {
    return res.status(400).json({
      status: 'ERROR',
      message:
        'Valid transaction ID and action (FORCE_SUCCESS, FORCE_FAIL_REFUND, or LATE_SUCCESS_REDEBIT) are required',
    });
  }

  if (action === 'LATE_SUCCESS_REDEBIT' && !opTxnId) {
    return res.status(400).json({
      status: 'ERROR',
      message: `op_txn_id is required for ${action}`,
    });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;
  const updatedBy = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT * FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT * FROM transactions WHERE txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Transaction not found',
      });
    }

    const txn = txnRows[0];

    if (action === 'LATE_SUCCESS_REDEBIT') {
      const note = adminRemark
        ? `Manual Late Success Re-Debit by ${updatedBy}: ${adminRemark}`
        : `Manual Late Success Re-Debit confirmed by ${updatedBy}`;
      const reDebitResult = await processLateSuccessReDebit(txn.txn_id, opTxnId, note, {
        updatedBy,
      });

      if (!reDebitResult.re_debited) {
        const message =
          reDebitResult.reason === 'ALREADY_REDEBITED' ||
          reDebitResult.reason === 'ALREADY_REDEBITED_LEDGER'
            ? 'Transaction was already re-debited; prevented duplicate re-debit.'
            : `Cannot run LATE_SUCCESS_REDEBIT on a transaction in ${reDebitResult.current_status || txn.status} state (expected FAILED).`;
        return res.status(409).json({
          status: 'CONFLICT',
          message,
        });
      }

      const [updatedRows] = await pool.execute(
        `SELECT t.*, u.name AS user_name, v.name AS vendor_name,
                (SELECT COUNT(*) FROM transaction_attempts ta WHERE ta.transaction_id = t.id) AS attempts_count
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN vendors v ON v.id = t.vendor_id
         WHERE t.txn_id = ?`,
        [txn.txn_id]
      );

      return res.status(200).json({
        status: 'OK',
        re_debited: true,
        wallet_before: reDebitResult.wallet_before,
        wallet_after: reDebitResult.wallet_after,
        is_negative_balance: reDebitResult.is_negative_balance,
        resolved_complaints: reDebitResult.resolved_complaints || 0,
        transaction: {
          ...updatedRows[0],
          amount: Number(updatedRows[0].amount),
          resend_count: Number(updatedRows[0].resend_count || 0),
        },
      });
    }

    const targetStatus = action === 'FORCE_SUCCESS' ? 'SUCCESS' : 'FAILED';

    if (txn.status === 'FAILED' && action === 'FORCE_FAIL_REFUND') {
      const resolved = await autoResolvePendingComplaints(
        txn.txn_id,
        'FAILED',
        txn.op_txn_id || txn.op_ref_id,
        'manual',
        pool,
        adminRemark
      );
      return res.status(200).json({
        status: 'OK',
        already_finalized: true,
        refunded: false,
        resolved_complaints: resolved,
        message: 'Transaction was already FAILED; prevented duplicate refund.',
      });
    }

    if (txn.status === 'SUCCESS' && action === 'FORCE_SUCCESS') {
      await pool.execute(
        `UPDATE transactions
         SET op_txn_id = COALESCE(?, op_txn_id),
             op_ref_id = COALESCE(?, op_ref_id),
             updated_by = ?,
             status_msg = CONCAT(COALESCE(status_msg, ''), ?)
         WHERE txn_id = ?`,
        [opTxnId, opTxnId, updatedBy, `|manual-FORCE_SUCCESS-by=${updatedBy}`, txn.txn_id]
      );
      const resolved = await autoResolvePendingComplaints(
        txn.txn_id,
        'SUCCESS',
        opTxnId,
        'manual',
        pool,
        adminRemark
      );
      return res.status(200).json({
        status: 'OK',
        already_finalized: true,
        refunded: false,
        resolved_complaints: resolved,
      });
    }

    const allowedStatuses =
      action === 'FORCE_FAIL_REFUND'
        ? ['PROCESSING', 'PENDING', 'ACCEPTED', 'SUCCESS']
        : ['PROCESSING', 'PENDING', 'ACCEPTED'];

    if (!allowedStatuses.includes(txn.status)) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Cannot run ${action} on a transaction already in ${txn.status} state`,
      });
    }

    const result = await finalizeTransaction(
      txn.txn_id,
      targetStatus,
      opTxnId,
      allowedStatuses,
      null,
      {
        setResTime: true,
        updatedBy,
        opTxnId,
        statusMsg: `|manual-${action}-by=${updatedBy}${opTxnId ? ` ref=${opTxnId}` : ''}`,
        autoResolveComplaintsSource: 'manual',
        customComplaintRemark: adminRemark,
      }
    );

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      refunded: result.refunded,
      resolved_complaints: result.resolved_complaints || 0,
      transaction: {
        ...updatedRows[0],
        amount: Number(updatedRows[0].amount),
        resend_count: Number(updatedRows[0].resend_count || 0),
      },
    });
  } catch (err) {
    console.error('Manual transaction action error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

/**
 * Direct Quick Action: Mark PROCESSING/PENDING/ACCEPTED recharge as SUCCESS.
 * Protected against double-success via DB transaction + FOR UPDATE + WHERE status IN ('PROCESSING', 'PENDING', 'ACCEPTED').
 */
router.post('/transactions/:id/mark-success', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  const rawOpRef =
    typeof req.body?.op_ref_id === 'string' && req.body.op_ref_id.trim() !== ''
      ? req.body.op_ref_id.trim().slice(0, 64)
      : typeof req.body?.op_txn_id === 'string' && req.body.op_txn_id.trim() !== ''
      ? req.body.op_txn_id.trim().slice(0, 64)
      : null;
  const remark =
    typeof req.body?.remark === 'string' && req.body.remark.trim() !== ''
      ? req.body.remark.trim().slice(0, 255)
      : null;

  if (!rawIdentifier) {
    return res.status(400).json({ status: 'ERROR', message: 'Transaction ID is required' });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = /^\d+$/.test(rawIdentifier) && Number.isInteger(numericId) && numericId > 0;
  const adminName = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE txn_id = ? OR our_txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier, rawIdentifier]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Transaction not found' });
    }

    const txn = txnRows[0];
    const allowed = ['PROCESSING', 'PENDING', 'ACCEPTED'];
    if (!allowed.includes(txn.status)) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already ${txn.status}; cannot mark SUCCESS again.`,
      });
    }

    const result = await finalizeTransaction(
      txn.txn_id,
      'SUCCESS',
      rawOpRef,
      allowed,
      txn.vendor_id ?? null,
      {
        setResTime: true,
        updatedBy: adminName,
        opTxnId: rawOpRef,
        statusMsg: `|admin-mark-success-by=${adminName}${rawOpRef ? ` ref=${rawOpRef}` : ''}${
          remark ? ` (${remark})` : ''
        }`,
        autoResolveComplaintsSource: 'manual',
        customComplaintRemark: remark,
      }
    );

    if (!result.updated || result.skipped) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already finalized (${result.status}).`,
      });
    }

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      message: `Transaction ${txn.txn_id} marked SUCCESS`,
      commission_credited: result.commission_credited || 0,
      resolved_complaints: result.resolved_complaints || 0,
      transaction: updatedRows[0]
        ? {
            ...updatedRows[0],
            amount: Number(updatedRows[0].amount),
            resend_count: Number(updatedRows[0].resend_count || 0),
          }
        : null,
    });
  } catch (err) {
    console.error('Admin mark-success error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

/**
 * Direct Quick Action: Mark PROCESSING/PENDING/ACCEPTED recharge as FAILED & atomically refund user wallet.
 * Protected against double-refund via DB transaction + FOR UPDATE + WHERE status IN ('PROCESSING', 'PENDING', 'ACCEPTED').
 */
router.post('/transactions/:id/refund', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  const remark =
    typeof req.body?.remark === 'string' && req.body.remark.trim() !== ''
      ? req.body.remark.trim().slice(0, 255)
      : null;

  if (!rawIdentifier) {
    return res.status(400).json({ status: 'ERROR', message: 'Transaction ID is required' });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = /^\d+$/.test(rawIdentifier) && Number.isInteger(numericId) && numericId > 0;
  const adminName = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE txn_id = ? OR our_txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier, rawIdentifier]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Transaction not found' });
    }

    const txn = txnRows[0];
    const allowed = ['PROCESSING', 'PENDING', 'ACCEPTED'];
    if (!allowed.includes(txn.status)) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already ${txn.status}; duplicate refund blocked.`,
      });
    }

    const result = await finalizeTransaction(
      txn.txn_id,
      'FAILED',
      null,
      allowed,
      txn.vendor_id ?? null,
      {
        setResTime: true,
        updatedBy: adminName,
        statusMsg: `|admin-refund-by=${adminName}${remark ? ` (${remark})` : ''}`,
        autoResolveComplaintsSource: 'manual',
        customComplaintRemark: remark || `Refunded by ${adminName}`,
      }
    );

    if (!result.updated || result.skipped) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already ${result.status}; duplicate refund blocked.`,
      });
    }

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, u.wallet_balance AS user_wallet_balance, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      refunded: Boolean(result.refunded),
      message: `Transaction ${txn.txn_id} marked FAILED and refunded`,
      resolved_complaints: result.resolved_complaints || 0,
      user_wallet_balance: updatedRows[0] ? Number(updatedRows[0].user_wallet_balance) : null,
      transaction: updatedRows[0]
        ? {
            ...updatedRows[0],
            amount: Number(updatedRows[0].amount),
            resend_count: Number(updatedRows[0].resend_count || 0),
          }
        : null,
    });
  } catch (err) {
    console.error('Admin refund transaction error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function buildTransactionsFilter(query) {
  const conditions = [];
  const params = [];

  const statusFilter =
    typeof query.status === 'string' && query.status.trim() !== ''
      ? query.status.trim().toUpperCase()
      : null;
  if (statusFilter && statusFilter !== 'ALL') {
    if (!VALID_TXN_STATUSES.has(statusFilter)) {
      return { error: 'Invalid status filter; expected PROCESSING, ACCEPTED, PENDING, SUCCESS, or FAILED' };
    }
    if (statusFilter === 'PROCESSING') {
      conditions.push("t.status IN ('PROCESSING', 'ACCEPTED')");
    } else {
      conditions.push('t.status = ?');
      params.push(statusFilter);
    }
  }

  const mobile = typeof query.mobile === 'string' ? query.mobile.trim() : '';
  if (mobile) {
    conditions.push('t.mobile LIKE ?');
    params.push(`%${mobile}%`);
  }

  const operator =
    typeof query.operator === 'string' && query.operator.trim() !== ''
      ? query.operator.trim().toUpperCase()
      : '';
  if (operator && operator !== 'ALL') {
    conditions.push('t.operator = ?');
    params.push(operator);
  }

  const circle =
    typeof query.circle === 'string' && query.circle.trim() !== ''
      ? query.circle.trim()
      : '';
  if (circle && circle.toUpperCase() !== 'ALL') {
    conditions.push('t.circle = ?');
    params.push(circle);
  }

  const txnId = typeof query.txn_id === 'string' ? query.txn_id.trim() : '';
  if (txnId) {
    conditions.push('(t.txn_id LIKE ? OR t.our_txn_id LIKE ? OR t.client_txn_id LIKE ? OR t.user_req_id LIKE ?)');
    params.push(`%${txnId}%`, `%${txnId}%`, `%${txnId}%`, `%${txnId}%`);
  }

  const clientTxnId =
    typeof (query.client_txn_id ?? query.client_id ?? query.req_id ?? query.requester_txn_id) === 'string'
      ? String(query.client_txn_id ?? query.client_id ?? query.req_id ?? query.requester_txn_id).trim()
      : '';
  if (clientTxnId) {
    conditions.push('(t.client_txn_id LIKE ? OR t.user_req_id LIKE ?)');
    params.push(`%${clientTxnId}%`, `%${clientTxnId}%`);
  }

  const opRefId = typeof query.op_ref_id === 'string' ? query.op_ref_id.trim() : '';
  if (opRefId) {
    conditions.push('(t.op_ref_id LIKE ? OR t.op_txn_id LIKE ?)');
    params.push(`%${opRefId}%`, `%${opRefId}%`);
  }

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const searchBy =
    typeof query.search_by === 'string' && query.search_by.trim() !== ''
      ? query.search_by.trim().toUpperCase()
      : 'ALL';
  if (search) {
    if (searchBy === 'MOBILE') {
      conditions.push('t.mobile LIKE ?');
      params.push(`%${search}%`);
    } else if (searchBy === 'TXN_ID') {
      conditions.push('(t.txn_id LIKE ? OR t.our_txn_id LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    } else if (searchBy === 'VENDOR_TXN_ID') {
      conditions.push('t.vendor_txn_id LIKE ?');
      params.push(`%${search}%`);
    } else if (searchBy === 'OP_TXN_ID') {
      conditions.push('(t.op_txn_id LIKE ? OR t.op_ref_id LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    } else if (searchBy === 'USER_REQ_ID' || searchBy === 'CLIENT_TXN_ID') {
      conditions.push('(t.client_txn_id LIKE ? OR t.user_req_id LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    } else if (searchBy === 'REC_ID') {
      const recNum = Number(search);
      if (Number.isInteger(recNum) && recNum > 0) {
        conditions.push('t.id = ?');
        params.push(recNum);
      } else {
        conditions.push('1 = 0');
      }
    } else {
      conditions.push(
        '(t.mobile LIKE ? OR t.txn_id LIKE ? OR t.our_txn_id LIKE ? OR t.vendor_txn_id LIKE ? OR t.op_txn_id LIKE ? OR t.op_ref_id LIKE ? OR t.client_txn_id LIKE ? OR t.user_req_id LIKE ? OR CAST(t.id AS CHAR) = ?)'
      );
      params.push(
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        search
      );
    }
  }

  const refundFilter =
    typeof query.refund_filter === 'string' && query.refund_filter.trim() !== ''
      ? query.refund_filter.trim().toUpperCase()
      : '';
  if (refundFilter === 'REDEBITED') {
    conditions.push('EXISTS (SELECT 1 FROM redebit_logs r WHERE r.transaction_id = t.id)');
  } else if (refundFilter === 'REFUNDED') {
    conditions.push("t.status = 'FAILED'");
  }

  if (query.user_id !== undefined && String(query.user_id).trim() !== '') {
    const userId = Number(query.user_id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return { error: 'Invalid user_id filter' };
    }
    conditions.push('t.user_id = ?');
    params.push(userId);
  }

  if (query.vendor_id !== undefined && String(query.vendor_id).trim() !== '') {
    const vendorId = Number(query.vendor_id);
    if (!Number.isInteger(vendorId) || vendorId <= 0) {
      return { error: 'Invalid vendor_id filter' };
    }
    conditions.push('t.vendor_id = ?');
    params.push(vendorId);
  }

  const dateFrom = typeof query.date_from === 'string' ? query.date_from.trim() : '';
  const dateTo = typeof query.date_to === 'string' ? query.date_to.trim() : '';
  if ((dateFrom && !DATE_PATTERN.test(dateFrom)) || (dateTo && !DATE_PATTERN.test(dateTo))) {
    return { error: 'date_from and date_to must be in YYYY-MM-DD format' };
  }
  if (dateFrom) {
    conditions.push('t.created_at >= ?');
    params.push(`${dateFrom} 00:00:00`);
  }
  if (dateTo) {
    conditions.push('t.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${dateTo} 00:00:00`);
  }

  if (query.unhit_only === '1' || query.unhit_only === 'true') {
    conditions.push('t.api_sent_at IS NULL');
  }

  return {
    whereClause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
}

const istExportFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

function formatExportDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return istExportFormatter.format(d);
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function handleAdminListTransactions(req, res) {
  const filter = buildTransactionsFilter(req.query);
  if (filter.error) {
    return res.status(400).json({
      status: 'ERROR',
      message: filter.error,
    });
  }

  const rawPage = Number(req.query.page);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawLimit = Number(req.query.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 25;
  const offset = (page - 1) * limit;

  try {
    await ensureDispatchColumns();

    const [[countRows], [unhitRows]] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS total
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN vendors v ON v.id = t.vendor_id
         ${filter.whereClause}`,
        filter.params
      ),
      pool.query(
        `SELECT COUNT(*) AS cnt
         FROM transactions t
         WHERE t.status IN ('PROCESSING', 'PENDING', 'ACCEPTED')
           AND t.api_sent_at IS NULL`
      ),
    ]);
    const total = Number(countRows[0]?.total || 0);
    const unhitPendingCount = Number(unhitRows[0]?.cnt || 0);

    const [rows] = await pool.query(
      `SELECT t.id, t.txn_id, t.user_id, u.name AS user_name, u.email AS user_email,
              t.vendor_id, v.name AS vendor_name,
              t.mobile, t.operator, t.circle, t.amount, t.status, t.op_ref_id,
              t.req_time, t.res_time, t.api_sent_at, t.vendor_request_payload, t.last_error,
              t.status_msg, t.our_txn_id, t.vendor_txn_id,
              t.op_txn_id, t.user_req_id, t.client_txn_id, t.status_check_count, t.last_status_check_at, t.manual_review_required,
              t.resend_count, t.resend_time, t.resend_by,
              t.updated_by, t.created_at, t.updated_at,
              t.vendor_margin, t.user_margin, t.commission_amt, t.charged_amt, t.routing_decision,
              t.vendor_margin_percent, t.vendor_margin_amount,
              t.retailer_comm_percent, t.retailer_comm_amount, t.net_profit_amount,
              t.user_comm, t.vendor_comm, t.net_debit, t.admin_profit,
              r.id AS redebit_log_id, r.op_txn_id AS redebit_op_txn_id,
              r.wallet_before AS redebit_wallet_before, r.wallet_after AS redebit_wallet_after,
              r.note AS redebit_note, r.created_at AS redebit_at,
              (SELECT COUNT(*) FROM transaction_attempts ta WHERE ta.transaction_id = t.id) AS attempts_count
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       LEFT JOIN redebit_logs r ON r.transaction_id = t.id
       ${filter.whereClause}
       ORDER BY t.created_at DESC
       LIMIT ? OFFSET ?`,
      [...filter.params, limit, offset]
    );

    return res.status(200).json({
      status: 'OK',
      total,
      unhit_pending_count: unhitPendingCount,
      page,
      limit,
      transactions: rows.map((row) => {
        const amt = Number(row.amount);
        const userComm = Number(row.user_comm ?? row.retailer_comm_amount ?? 0);
        const vendorComm = Number(row.vendor_comm ?? row.vendor_margin_amount ?? 0);
        const profit = Number(row.admin_profit ?? row.net_profit_amount ?? 0);
        const netDebit = Number(
          row.net_debit ?? (row.status === 'FAILED' ? 0 : Math.max(0, amt - userComm))
        );
        const vendorMarginPct = Number(
          Number.parseFloat(row.vendor_margin ?? row.vendor_margin_percent ?? 0).toFixed(4)
        );
        const userMarginPct = Number(
          Number.parseFloat(row.user_margin ?? row.retailer_comm_percent ?? 0).toFixed(4)
        );
        return {
          ...row,
          client_txn_id: row.client_txn_id || row.user_req_id || null,
          amount: amt,
          user_comm: userComm,
          vendor_comm: vendorComm,
          net_debit: netDebit,
          admin_profit: profit,
          vendor_margin: vendorMarginPct,
          user_margin: userMarginPct,
          spread_percent: 1.0,
          routing_decision: row.routing_decision || null,
          vendor_margin_percent: vendorMarginPct,
          vendor_margin_amount: Number(row.vendor_margin_amount || vendorComm),
          retailer_comm_percent: userMarginPct,
          retailer_comm_amount: Number(row.retailer_comm_amount || userComm),
          net_profit_amount: Number(row.net_profit_amount || profit),
          resend_count: Number(row.resend_count || 0),
          attempts_count: Number(row.attempts_count || 0),
        };
      }),
    });
  } catch (err) {
    console.error('Admin list transactions error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
}

router.get('/transactions', handleAdminListTransactions);
router.get('/recharges', handleAdminListTransactions);

router.get('/transactions/:id/attempts', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  if (!rawIdentifier) {
    return res.status(400).json({ status: 'ERROR', message: 'Transaction ID is required' });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? `SELECT t.id, t.txn_id, t.our_txn_id, t.mobile, t.operator, t.circle, t.amount, t.status, t.status_msg
           FROM transactions t WHERE t.id = ? OR t.txn_id = ? LIMIT 1`
        : `SELECT t.id, t.txn_id, t.our_txn_id, t.mobile, t.operator, t.circle, t.amount, t.status, t.status_msg
           FROM transactions t WHERE t.txn_id = ? OR t.our_txn_id = ? LIMIT 1`,
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier, rawIdentifier]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Transaction not found' });
    }

    const txn = txnRows[0];
    const [attemptRows] = await pool.execute(
      `SELECT id, transaction_id, our_txn_id, priority_order, vendor_id, vendor_name,
              vendor_txn_id, op_txn_id, status, response_msg, req_time, res_time
       FROM transaction_attempts
       WHERE transaction_id = ?
       ORDER BY priority_order ASC, id ASC`,
      [txn.id]
    );

    const attempts = attemptRows.map((a) => ({
      ...a,
      priority_order: Number(a.priority_order),
      duration_ms:
        a.req_time && a.res_time
          ? Math.max(0, new Date(a.res_time).getTime() - new Date(a.req_time).getTime())
          : null,
    }));

    return res.status(200).json({
      status: 'OK',
      transaction: {
        ...txn,
        amount: Number(txn.amount),
      },
      attempts,
    });
  } catch (err) {
    console.error('Get transaction attempts error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

const MAX_BULK_TXN_IDS = 200;
const BULK_ELIGIBLE_STATUSES = ['PENDING', 'ACCEPTED', 'PROCESSING'];
const BULK_ELIGIBLE_SET = new Set(BULK_ELIGIBLE_STATUSES);

function parseBulkTxnIds(rawIds) {
  if (!Array.isArray(rawIds)) {
    return { error: 'txnIds must be a non-empty array' };
  }
  const seen = new Set();
  const uniqueIds = [];
  for (const item of rawIds) {
    if (item === null || item === undefined) continue;
    const str = String(item).trim();
    if (!str || seen.has(str)) continue;
    seen.add(str);
    uniqueIds.push(str);
  }
  if (uniqueIds.length === 0) {
    return { error: 'Select at least one transaction' };
  }
  if (uniqueIds.length > MAX_BULK_TXN_IDS) {
    return { error: `Maximum ${MAX_BULK_TXN_IDS} transactions allowed per batch` };
  }
  return { uniqueIds };
}

async function fetchTransactionsByIdentifiers(uniqueIds) {
  const numericIds = [];
  const stringIds = [];
  for (const val of uniqueIds) {
    if (/^\d+$/.test(val)) {
      numericIds.push(Number(val));
    }
    stringIds.push(val);
  }

  const conditions = [];
  const params = [];
  if (numericIds.length > 0) {
    conditions.push(`id IN (${numericIds.map(() => '?').join(', ')})`);
    params.push(...numericIds);
  }
  if (stringIds.length > 0) {
    conditions.push(`txn_id IN (${stringIds.map(() => '?').join(', ')})`);
    params.push(...stringIds);
  }

  if (conditions.length === 0) return [];

  const [rows] = await pool.execute(
    `SELECT * FROM transactions WHERE ${conditions.join(' OR ')} ORDER BY id DESC`,
    params
  );
  return rows;
}

async function runWithConcurrency(items, concurrencyLimit, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;

  async function workerLoop() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await workerFn(items[idx], idx);
    }
  }

  const workerCount = Math.min(concurrencyLimit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => workerLoop()));
  return results;
}

router.post('/transactions/bulk-auto-check', async (req, res) => {
  const { uniqueIds, error } = parseBulkTxnIds(req.body?.txnIds);
  if (error) {
    return res.status(400).json({ status: 'ERROR', message: error });
  }

  try {
    const matchedRows = await fetchTransactionsByIdentifiers(uniqueIds);
    const eligibleRows = matchedRows.filter((txn) => BULK_ELIGIBLE_SET.has(txn.status));
    const skippedCount = Math.max(0, uniqueIds.length - eligibleRows.length);

    let successCount = 0;
    let failedCount = 0;
    let stillPendingCount = 0;

    const results = await runWithConcurrency(eligibleRows, 5, async (txn) => {
      try {
        const outcome = await checkVendorTransactionStatus(txn, { source: 'bulk-auto-check' });
        if (outcome.status === 'SUCCESS') {
          successCount += 1;
        } else if (outcome.status === 'FAILED') {
          failedCount += 1;
        } else {
          stillPendingCount += 1;
        }
        return {
          id: txn.id,
          txn_id: txn.txn_id,
          previousStatus: txn.status,
          newStatus: outcome.status,
          op_txn_id: outcome.op_txn_id || null,
          message: outcome.raw_message || null,
        };
      } catch (err) {
        stillPendingCount += 1;
        return {
          id: txn.id,
          txn_id: txn.txn_id,
          previousStatus: txn.status,
          newStatus: txn.status,
          error: err.message || 'Status check failed',
        };
      }
    });

    return res.status(200).json({
      status: 'OK',
      total: uniqueIds.length,
      checkedCount: eligibleRows.length,
      skippedCount,
      successCount,
      failedCount,
      stillPendingCount,
      results,
    });
  } catch (err) {
    console.error('Bulk auto-check error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/transactions/bulk-resend', async (req, res) => {
  const { uniqueIds, error } = parseBulkTxnIds(req.body?.txnIds);
  if (error) {
    return res.status(400).json({ status: 'ERROR', message: error });
  }

  const rawTargetVendorId = req.body?.targetVendorId;
  const hasTargetVendor =
    rawTargetVendorId !== undefined && rawTargetVendorId !== null && String(rawTargetVendorId).trim() !== '';
  const targetVendorId = hasTargetVendor ? Number(rawTargetVendorId) : null;

  if (hasTargetVendor && (!Number.isInteger(targetVendorId) || targetVendorId <= 0)) {
    return res.status(400).json({ status: 'ERROR', message: 'Invalid targetVendorId' });
  }

  const resendBy = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    let explicitVendor = null;
    if (hasTargetVendor) {
      const [vRows] = await pool.execute(
        'SELECT id, name FROM vendors WHERE id = ? AND is_active = 1 LIMIT 1',
        [targetVendorId]
      );
      if (vRows.length === 0) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Selected target vendor not found or is inactive',
        });
      }
      explicitVendor = vRows[0];
    }

    const [activeVendors] = await pool.execute(
      'SELECT id, name, priority FROM vendors WHERE is_active = 1 ORDER BY priority ASC, id ASC'
    );

    await ensureDispatchColumns();
    const matchedRows = await fetchTransactionsByIdentifiers(uniqueIds);
    let queuedCount = 0;
    let skippedCount = Math.max(0, uniqueIds.length - matchedRows.length);

    await dispatchBatched(matchedRows, async (candidate) => {
      const conn = await pool.getConnection();
      let queuedJob = null;

      try {
        await conn.beginTransaction();

        const [lockedRows] = await conn.execute(
          'SELECT * FROM transactions WHERE id = ? LIMIT 1 FOR UPDATE',
          [candidate.id]
        );
        if (lockedRows.length === 0 || !BULK_ELIGIBLE_SET.has(lockedRows[0].status)) {
          await conn.rollback();
          skippedCount += 1;
          return;
        }

        const txn = lockedRows[0];
        const chosenVendor =
          explicitVendor ||
          activeVendors.find((v) => Number(v.id) !== Number(txn.vendor_id)) ||
          activeVendors[0] ||
          null;

        const nextResendCount = Number(txn.resend_count || 0) + 1;
        const traceMsg = `|bulk-resend#${nextResendCount}${
          chosenVendor ? `->${chosenVendor.name}` : ''
        }-by=${resendBy}`;

        await conn.execute(
          `UPDATE transactions
           SET status = 'PENDING',
               resend_count = ?,
               resend_time = NOW(),
               resend_by = ?,
               last_error = NULL,
               status_msg = CONCAT(COALESCE(status_msg, ''), ?)
           WHERE txn_id = ?`,
          [nextResendCount, resendBy, traceMsg, txn.txn_id]
        );

        const [maxOrderRows] = await conn.execute(
          'SELECT COALESCE(MAX(priority_order), 0) AS max_order FROM transaction_attempts WHERE transaction_id = ?',
          [txn.id]
        );
        const nextOrder = Number(maxOrderRows[0]?.max_order || 0) + 1;
        const attemptMsg = `Bulk resend #${nextResendCount} queued by ${resendBy}${
          chosenVendor ? ` -> ${chosenVendor.name}` : ''
        }`;

        await conn.execute(
          `INSERT INTO transaction_attempts
             (transaction_id, our_txn_id, priority_order, vendor_id, vendor_name, status, response_msg, req_time)
           VALUES (?, ?, ?, ?, ?, 'INITIATED', ?, NOW())`,
          [
            txn.id,
            txn.our_txn_id || null,
            nextOrder,
            chosenVendor ? chosenVendor.id : null,
            chosenVendor ? chosenVendor.name : 'Auto Routing',
            attemptMsg.slice(0, 1000),
          ]
        );

        await conn.commit();

        queuedJob = {
          txn_id: txn.txn_id,
          user_id: txn.user_id,
          mobile: txn.mobile,
          operator: txn.operator,
          circle: txn.circle,
          amount: Number(txn.amount),
          our_txn_id: txn.our_txn_id,
          ...(chosenVendor ? { target_vendor_id: chosenVendor.id } : {}),
          jobId: `${txn.txn_id}-bulk-resend-${nextResendCount}`,
        };
      } catch (innerErr) {
        try {
          await conn.rollback();
        } catch (_) {
          // Ignore rollback error
        }
        throw innerErr;
      } finally {
        conn.release();
      }

      if (queuedJob) {
        const { jobId, ...payload } = queuedJob;
        await rechargeQueue.add('process-recharge', payload, { jobId });
        queuedCount += 1;
      }
    });

    return res.status(200).json({
      status: 'OK',
      total: uniqueIds.length,
      queuedCount,
      skippedCount,
      targetVendorId: explicitVendor ? explicitVendor.id : null,
    });
  } catch (err) {
    console.error('Bulk resend error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/transactions/bulk-force-fail', async (req, res) => {
  const { uniqueIds, error } = parseBulkTxnIds(req.body?.txnIds);
  if (error) {
    return res.status(400).json({ status: 'ERROR', message: error });
  }

  const cleanRemark =
    typeof req.body?.remark === 'string' ? req.body.remark.trim().slice(0, 400) : '';
  if (!cleanRemark) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Remark is required for bulk force fail & refund',
    });
  }

  const adminLabel = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const matchedRows = await fetchTransactionsByIdentifiers(uniqueIds);
    let refundedCount = 0;
    let skippedCount = Math.max(0, uniqueIds.length - matchedRows.length);
    let totalRefundAmount = 0;

    await dispatchBatched(matchedRows, async (candidate) => {
      if (!BULK_ELIGIBLE_SET.has(candidate.status)) {
        skippedCount += 1;
        return;
      }

      const result = await finalizeTransaction(
        candidate.txn_id,
        'FAILED',
        candidate.op_ref_id || candidate.op_txn_id || null,
        BULK_ELIGIBLE_STATUSES,
        candidate.vendor_id ?? null,
        {
          setResTime: true,
          updatedBy: adminLabel,
          statusMsg: `|BULK_FORCE_FAIL by ${adminLabel}: ${cleanRemark}`,
          autoResolveComplaintsSource: 'manual',
          customComplaintRemark: `Force FAILED & Refunded by ${adminLabel}: ${cleanRemark}`,
        }
      );

      if (result?.updated) {
        refundedCount += 1;
        totalRefundAmount += Number(candidate.amount || 0);
      } else {
        skippedCount += 1;
      }
    });

    return res.status(200).json({
      status: 'OK',
      total: uniqueIds.length,
      refundedCount,
      skippedCount,
      totalRefundAmount: Math.round(totalRefundAmount * 100) / 100,
    });
  } catch (err) {
    console.error('Bulk force-fail error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/sandbox-config', (req, res) => {
  return res.status(200).json({
    status: 'OK',
    enableTestCallbacks: isTestCallbackAllowed(),
  });
});

router.post('/transactions/:txnId/simulate-callback', async (req, res) => {
  if (!isTestCallbackAllowed()) {
    return res.status(403).json({
      status: 'FORBIDDEN',
      message: 'Test callback simulator is disabled when not in sandbox/test mode',
    });
  }

  const rawTxnId = String(req.params.txnId || '').trim();
  const targetStatus = String(req.body?.status || '').trim().toUpperCase();
  const rawOpRefId =
    typeof req.body?.opRefId === 'string' && req.body.opRefId.trim() !== ''
      ? req.body.opRefId.trim()
      : null;

  if (!rawTxnId || (targetStatus !== 'SUCCESS' && targetStatus !== 'FAILED')) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid txnId and status (SUCCESS or FAILED) are required',
    });
  }

  const numericId = Number(rawTxnId);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;
  const adminLabel = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT id, txn_id, user_id, vendor_id, status FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT id, txn_id, user_id, vendor_id, status FROM transactions WHERE txn_id = ? OR our_txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawTxnId] : [rawTxnId, rawTxnId]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Transaction ${rawTxnId} not found`,
      });
    }

    const existing = txnRows[0];
    const resolvedOpRefId =
      rawOpRefId || (targetStatus === 'SUCCESS' ? `SIMOP${Date.now()}` : null);

    const result = await finalizeTransaction(
      existing.txn_id,
      targetStatus,
      resolvedOpRefId,
      ['PROCESSING', 'PENDING', 'ACCEPTED'],
      existing.vendor_id ?? null,
      {
        setResTime: true,
        updatedBy: adminLabel,
        statusMsg: `|sim-callback=${targetStatus}${resolvedOpRefId ? ` ref=${resolvedOpRefId}` : ''} by ${adminLabel}`,
        opTxnId: resolvedOpRefId,
        autoResolveComplaintsSource: 'manual',
      }
    );

    if (!result.found) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Transaction ${existing.txn_id} not found`,
      });
    }

    if (result.skipped) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${existing.txn_id} is ${result.status}; only PENDING transactions can be simulated`,
        txn_id: existing.txn_id,
        current_status: result.status,
      });
    }

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, u.wallet_balance AS user_wallet_balance, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?
       LIMIT 1`,
      [existing.txn_id]
    );
    const updatedTxn = updatedRows[0] || null;

    return res.status(200).json({
      status: 'OK',
      simulated: true,
      txn_id: result.txn_id,
      final_status: result.status,
      op_ref_id: result.op_ref_id,
      op_txn_id: result.op_txn_id,
      refunded: Boolean(result.refunded),
      commission_credited: Number(result.commission_credited || 0),
      user_wallet_balance: updatedTxn ? Number(updatedTxn.user_wallet_balance) : null,
      transaction: updatedTxn
        ? {
            ...updatedTxn,
            amount: Number(updatedTxn.amount),
            resend_count: Number(updatedTxn.resend_count || 0),
          }
        : null,
    });
  } catch (err) {
    console.error('Simulate callback error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/transactions/:id/auto-check', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  if (!rawIdentifier) {
    return res.status(400).json({ status: 'ERROR', message: 'Transaction ID is required' });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT * FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT * FROM transactions WHERE txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier]
    );
    if (txnRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Transaction not found' });
    }

    const txn = txnRows[0];
    const outcome = await checkVendorTransactionStatus(txn, { source: 'admin' });

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      outcome,
      transaction: {
        ...updatedRows[0],
        amount: Number(updatedRows[0].amount),
        resend_count: Number(updatedRows[0].resend_count || 0),
      },
    });
  } catch (err) {
    console.error('Admin transaction auto-check error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/transactions/:id/resend', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  if (!rawIdentifier) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Transaction ID is required',
    });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;
  const resendBy = req.user.name || req.user.email || `Admin #${req.user.id}`;

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [rows] = await conn.execute(
      isNumeric
        ? 'SELECT * FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1 FOR UPDATE'
        : 'SELECT * FROM transactions WHERE txn_id = ? LIMIT 1 FOR UPDATE',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Transaction not found',
      });
    }

    const txn = rows[0];
    if (!['PROCESSING', 'PENDING', 'ACCEPTED'].includes(txn.status)) {
      await conn.rollback();
      return res.status(400).json({
        status: 'ERROR',
        message: `Cannot resend transaction with status ${txn.status}; only PROCESSING, PENDING, or ACCEPTED transactions can be resent`,
      });
    }

    const nextResendCount = Number(txn.resend_count || 0) + 1;
    const traceMsg = `|resend#${nextResendCount}-by=${resendBy}`;

    await conn.execute(
      `UPDATE transactions
       SET status = 'PROCESSING',
           api_sent_at = NULL,
           resend_count = ?,
           resend_time = NOW(),
           resend_by = ?,
           status_msg = CONCAT(COALESCE(status_msg, ''), ?)
       WHERE txn_id = ?`,
      [nextResendCount, resendBy, traceMsg, txn.txn_id]
    );

    await conn.commit();

    await rechargeQueue.add(
      'process-recharge',
      {
        txn_id: txn.txn_id,
        user_id: txn.user_id,
        mobile: txn.mobile,
        operator: txn.operator,
        circle: txn.circle,
        amount: Number(txn.amount),
        our_txn_id: txn.our_txn_id,
      },
      { jobId: `${txn.txn_id}-resend-${nextResendCount}` }
    );

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      transaction: {
        ...updatedRows[0],
        amount: Number(updatedRows[0].amount),
        resend_count: Number(updatedRows[0].resend_count || 0),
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
    console.error('Resend transaction error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  } finally {
    if (conn) {
      conn.release();
    }
  }
});

router.post('/transactions/:id/manual-action', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  const action = typeof req.body?.action === 'string' ? req.body.action.trim().toUpperCase() : '';
  const opTxnId =
    typeof req.body?.op_txn_id === 'string' && req.body.op_txn_id.trim() !== ''
      ? req.body.op_txn_id.trim().slice(0, 64)
      : null;
  const adminRemark =
    typeof req.body?.admin_remark === 'string' && req.body.admin_remark.trim() !== ''
      ? req.body.admin_remark.trim().slice(0, 500)
      : null;

  const validActions = new Set(['FORCE_SUCCESS', 'FORCE_FAIL_REFUND', 'LATE_SUCCESS_REDEBIT']);
  if (!rawIdentifier || !validActions.has(action)) {
    return res.status(400).json({
      status: 'ERROR',
      message:
        'Valid transaction ID and action (FORCE_SUCCESS, FORCE_FAIL_REFUND, or LATE_SUCCESS_REDEBIT) are required',
    });
  }

  if (action === 'LATE_SUCCESS_REDEBIT' && !opTxnId) {
    return res.status(400).json({
      status: 'ERROR',
      message: `op_txn_id is required for ${action}`,
    });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;
  const updatedBy = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT * FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT * FROM transactions WHERE txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Transaction not found',
      });
    }

    const txn = txnRows[0];

    if (action === 'LATE_SUCCESS_REDEBIT') {
      const note = adminRemark
        ? `Manual Late Success Re-Debit by ${updatedBy}: ${adminRemark}`
        : `Manual Late Success Re-Debit confirmed by ${updatedBy}`;
      const reDebitResult = await processLateSuccessReDebit(txn.txn_id, opTxnId, note, {
        updatedBy,
      });

      if (!reDebitResult.re_debited) {
        const message =
          reDebitResult.reason === 'ALREADY_REDEBITED' ||
          reDebitResult.reason === 'ALREADY_REDEBITED_LEDGER'
            ? 'Transaction was already re-debited; prevented duplicate re-debit.'
            : `Cannot run LATE_SUCCESS_REDEBIT on a transaction in ${reDebitResult.current_status || txn.status} state (expected FAILED).`;
        return res.status(409).json({
          status: 'CONFLICT',
          message,
        });
      }

      const [updatedRows] = await pool.execute(
        `SELECT t.*, u.name AS user_name, v.name AS vendor_name,
                (SELECT COUNT(*) FROM transaction_attempts ta WHERE ta.transaction_id = t.id) AS attempts_count
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN vendors v ON v.id = t.vendor_id
         WHERE t.txn_id = ?`,
        [txn.txn_id]
      );

      return res.status(200).json({
        status: 'OK',
        re_debited: true,
        wallet_before: reDebitResult.wallet_before,
        wallet_after: reDebitResult.wallet_after,
        is_negative_balance: reDebitResult.is_negative_balance,
        resolved_complaints: reDebitResult.resolved_complaints || 0,
        transaction: {
          ...updatedRows[0],
          amount: Number(updatedRows[0].amount),
          resend_count: Number(updatedRows[0].resend_count || 0),
        },
      });
    }

    const targetStatus = action === 'FORCE_SUCCESS' ? 'SUCCESS' : 'FAILED';

    if (txn.status === 'FAILED' && action === 'FORCE_FAIL_REFUND') {
      const resolved = await autoResolvePendingComplaints(
        txn.txn_id,
        'FAILED',
        txn.op_txn_id || txn.op_ref_id,
        'manual',
        pool,
        adminRemark
      );
      return res.status(200).json({
        status: 'OK',
        already_finalized: true,
        refunded: false,
        resolved_complaints: resolved,
        message: 'Transaction was already FAILED; prevented duplicate refund.',
      });
    }

    if (txn.status === 'SUCCESS' && action === 'FORCE_SUCCESS') {
      await pool.execute(
        `UPDATE transactions
         SET op_txn_id = COALESCE(?, op_txn_id),
             op_ref_id = COALESCE(?, op_ref_id),
             updated_by = ?,
             status_msg = CONCAT(COALESCE(status_msg, ''), ?)
         WHERE txn_id = ?`,
        [opTxnId, opTxnId, updatedBy, `|manual-FORCE_SUCCESS-by=${updatedBy}`, txn.txn_id]
      );
      const resolved = await autoResolvePendingComplaints(
        txn.txn_id,
        'SUCCESS',
        opTxnId,
        'manual',
        pool,
        adminRemark
      );
      return res.status(200).json({
        status: 'OK',
        already_finalized: true,
        refunded: false,
        resolved_complaints: resolved,
      });
    }

    const allowedStatuses =
      action === 'FORCE_FAIL_REFUND'
        ? ['PROCESSING', 'PENDING', 'ACCEPTED', 'SUCCESS']
        : ['PROCESSING', 'PENDING', 'ACCEPTED'];

    if (!allowedStatuses.includes(txn.status)) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Cannot run ${action} on a transaction already in ${txn.status} state`,
      });
    }

    const result = await finalizeTransaction(
      txn.txn_id,
      targetStatus,
      opTxnId,
      allowedStatuses,
      null,
      {
        setResTime: true,
        updatedBy,
        opTxnId,
        statusMsg: `|manual-${action}-by=${updatedBy}${opTxnId ? ` ref=${opTxnId}` : ''}`,
        autoResolveComplaintsSource: 'manual',
        customComplaintRemark: adminRemark,
      }
    );

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      refunded: result.refunded,
      resolved_complaints: result.resolved_complaints || 0,
      transaction: {
        ...updatedRows[0],
        amount: Number(updatedRows[0].amount),
        resend_count: Number(updatedRows[0].resend_count || 0),
      },
    });
  } catch (err) {
    console.error('Manual transaction action error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

/**
 * Direct Quick Action: Mark PROCESSING/PENDING/ACCEPTED recharge as SUCCESS.
 * Protected against double-success via DB transaction + FOR UPDATE + WHERE status IN ('PROCESSING', 'PENDING', 'ACCEPTED').
 */
router.post('/transactions/:id/mark-success', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  const rawOpRef =
    typeof req.body?.op_ref_id === 'string' && req.body.op_ref_id.trim() !== ''
      ? req.body.op_ref_id.trim().slice(0, 64)
      : typeof req.body?.op_txn_id === 'string' && req.body.op_txn_id.trim() !== ''
      ? req.body.op_txn_id.trim().slice(0, 64)
      : null;
  const remark =
    typeof req.body?.remark === 'string' && req.body.remark.trim() !== ''
      ? req.body.remark.trim().slice(0, 255)
      : null;

  if (!rawIdentifier) {
    return res.status(400).json({ status: 'ERROR', message: 'Transaction ID is required' });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = /^\d+$/.test(rawIdentifier) && Number.isInteger(numericId) && numericId > 0;
  const adminName = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE txn_id = ? OR our_txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier, rawIdentifier]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Transaction not found' });
    }

    const txn = txnRows[0];
    const allowed = ['PROCESSING', 'PENDING', 'ACCEPTED'];
    if (!allowed.includes(txn.status)) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already ${txn.status}; cannot mark SUCCESS again.`,
      });
    }

    const result = await finalizeTransaction(
      txn.txn_id,
      'SUCCESS',
      rawOpRef,
      allowed,
      txn.vendor_id ?? null,
      {
        setResTime: true,
        updatedBy: adminName,
        opTxnId: rawOpRef,
        statusMsg: `|admin-mark-success-by=${adminName}${rawOpRef ? ` ref=${rawOpRef}` : ''}${
          remark ? ` (${remark})` : ''
        }`,
        autoResolveComplaintsSource: 'manual',
        customComplaintRemark: remark,
      }
    );

    if (!result.updated || result.skipped) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already finalized (${result.status}).`,
      });
    }

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      message: `Transaction ${txn.txn_id} marked SUCCESS`,
      commission_credited: result.commission_credited || 0,
      resolved_complaints: result.resolved_complaints || 0,
      transaction: updatedRows[0]
        ? {
            ...updatedRows[0],
            amount: Number(updatedRows[0].amount),
            resend_count: Number(updatedRows[0].resend_count || 0),
          }
        : null,
    });
  } catch (err) {
    console.error('Admin mark-success error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

/**
 * Direct Quick Action: Mark PROCESSING/PENDING/ACCEPTED recharge as FAILED & atomically refund user wallet.
 * Protected against double-refund via DB transaction + FOR UPDATE + WHERE status IN ('PROCESSING', 'PENDING', 'ACCEPTED').
 */
router.post('/transactions/:id/refund', async (req, res) => {
  const rawIdentifier = String(req.params.id || '').trim();
  const remark =
    typeof req.body?.remark === 'string' && req.body.remark.trim() !== ''
      ? req.body.remark.trim().slice(0, 255)
      : null;

  if (!rawIdentifier) {
    return res.status(400).json({ status: 'ERROR', message: 'Transaction ID is required' });
  }

  const numericId = Number(rawIdentifier);
  const isNumeric = /^\d+$/.test(rawIdentifier) && Number.isInteger(numericId) && numericId > 0;
  const adminName = req.user.name || req.user.email || `Admin #${req.user.id}`;

  try {
    const [txnRows] = await pool.execute(
      isNumeric
        ? 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1'
        : 'SELECT id, txn_id, vendor_id, status FROM transactions WHERE txn_id = ? OR our_txn_id = ? LIMIT 1',
      isNumeric ? [numericId, rawIdentifier] : [rawIdentifier, rawIdentifier]
    );

    if (txnRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Transaction not found' });
    }

    const txn = txnRows[0];
    const allowed = ['PROCESSING', 'PENDING', 'ACCEPTED'];
    if (!allowed.includes(txn.status)) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already ${txn.status}; duplicate refund blocked.`,
      });
    }

    const result = await finalizeTransaction(
      txn.txn_id,
      'FAILED',
      null,
      allowed,
      txn.vendor_id ?? null,
      {
        setResTime: true,
        updatedBy: adminName,
        statusMsg: `|admin-refund-by=${adminName}${remark ? ` (${remark})` : ''}`,
        autoResolveComplaintsSource: 'manual',
        customComplaintRemark: remark || `Refunded by ${adminName}`,
      }
    );

    if (!result.updated || result.skipped) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: `Transaction ${txn.txn_id} is already ${result.status}; duplicate refund blocked.`,
      });
    }

    const [updatedRows] = await pool.execute(
      `SELECT t.*, u.name AS user_name, u.wallet_balance AS user_wallet_balance, v.name AS vendor_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?`,
      [txn.txn_id]
    );

    return res.status(200).json({
      status: 'OK',
      refunded: Boolean(result.refunded),
      message: `Transaction ${txn.txn_id} marked FAILED and refunded`,
      resolved_complaints: result.resolved_complaints || 0,
      user_wallet_balance: updatedRows[0] ? Number(updatedRows[0].user_wallet_balance) : null,
      transaction: updatedRows[0]
        ? {
            ...updatedRows[0],
            amount: Number(updatedRows[0].amount),
            resend_count: Number(updatedRows[0].resend_count || 0),
          }
        : null,
    });
  } catch (err) {
    console.error('Admin refund transaction error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/transactions/export', async (req, res) => {
  const filter = buildTransactionsFilter(req.query);
  if (filter.error) {
    return res.status(400).json({
      status: 'ERROR',
      message: filter.error,
    });
  }

  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.txn_id, t.user_id, u.name AS user_name, t.mobile, t.operator, t.circle,
              v.name AS vendor_name, t.amount, t.status, t.op_ref_id,
              t.req_time, t.res_time, t.status_msg, t.our_txn_id, t.vendor_txn_id,
              t.op_txn_id, t.user_req_id, t.client_txn_id, t.status_check_count, t.last_status_check_at, t.manual_review_required,
              t.resend_count, t.resend_time, t.resend_by,
              t.user_comm, t.vendor_comm, t.net_debit, t.admin_profit,
              t.retailer_comm_amount, t.vendor_margin_amount, t.net_profit_amount
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       ${filter.whereClause}
       ORDER BY t.created_at DESC
       LIMIT 10000`,
      filter.params
    );

    const headers = [
      'RecId',
      'UserId',
      'Number',
      'Operator',
      'Vendor',
      'Amt',
      'User Comm',
      'Vendor Comm',
      'Net Debit',
      'Profit',
      'Status',
      'ReqTime',
      'ResTime',
      'StatusMsg',
      'Circle',
      'OurTxnId',
      'Client ID',
      'VendorTxnId',
      'OpTxnId',
      'UserReqId',
      'TxnId',
      'R-CNT',
      'RSND-Time',
      'RSND-By',
    ];
    const lines = [headers.join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.id,
          row.user_name,
          row.mobile,
          row.operator,
          row.vendor_name || '',
          Number(row.amount).toFixed(2),
          Number(row.user_comm ?? row.retailer_comm_amount ?? 0).toFixed(2),
          Number(row.vendor_comm ?? row.vendor_margin_amount ?? 0).toFixed(2),
          Number(row.net_debit ?? row.amount ?? 0).toFixed(2),
          Number(row.admin_profit ?? row.net_profit_amount ?? 0).toFixed(2),
          row.status,
          row.req_time ? formatExportDateTime(row.req_time) : '',
          row.res_time ? formatExportDateTime(row.res_time) : '',
          row.status_msg || '',
          row.circle || '',
          row.our_txn_id || '',
          row.client_txn_id || row.user_req_id || '',
          row.vendor_txn_id || '',
          row.op_txn_id || row.op_ref_id || '',
          row.user_req_id || '',
          row.txn_id,
          row.resend_count || 0,
          row.resend_time ? formatExportDateTime(row.resend_time) : '',
          row.resend_by || '',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="recharge-report.csv"');
    return res.status(200).send(lines.join('\r\n'));
  } catch (err) {
    console.error('Admin export transactions error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/reports/daybook', async (req, res) => {
  const now = new Date();
  const defaultDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const dateStr =
    typeof req.query.date === 'string' && req.query.date.trim() !== ''
      ? req.query.date.trim()
      : defaultDate;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'date must be in YYYY-MM-DD format',
    });
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const nextDayStr = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  const start = `${dateStr} 00:00:00`;
  const end = `${nextDayStr} 00:00:00`;

  try {
    const [txnRows] = await pool.execute(
      `SELECT status, COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS total_amount
       FROM transactions
       WHERE created_at >= ? AND created_at < ?
       GROUP BY status`,
      [start, end]
    );

    const [ledgerRows] = await pool.execute(
      `SELECT type, COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS total_amount
       FROM wallet_ledger
       WHERE created_at >= ? AND created_at < ?
       GROUP BY type`,
      [start, end]
    );

    const transactionsSummary = {
      SUCCESS: { count: 0, amount: 0 },
      PENDING: { count: 0, amount: 0 },
      FAILED: { count: 0, amount: 0 },
      ACCEPTED: { count: 0, amount: 0 },
      total_count: 0,
      total_amount: 0,
    };

    for (const row of txnRows) {
      const count = Number(row.cnt || 0);
      const amount = Number(row.total_amount || 0);
      if (transactionsSummary[row.status]) {
        transactionsSummary[row.status] = { count, amount };
      }
      transactionsSummary.total_count += count;
      transactionsSummary.total_amount =
        Math.round((transactionsSummary.total_amount + amount) * 100) / 100;
    }

    const walletSummary = {
      CREDIT: { count: 0, amount: 0 },
      DEBIT: { count: 0, amount: 0 },
      REFUND: { count: 0, amount: 0 },
      COMMISSION: { count: 0, amount: 0 },
      RE_DEBIT: { count: 0, amount: 0 },
    };

    for (const row of ledgerRows) {
      if (walletSummary[row.type]) {
        walletSummary[row.type] = {
          count: Number(row.cnt || 0),
          amount: Number(row.total_amount || 0),
        };
      }
    }

    return res.status(200).json({
      status: 'OK',
      date: dateStr,
      transactions_summary: transactionsSummary,
      wallet_summary: walletSummary,
    });
  } catch (err) {
    console.error('Daybook report error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/redebit-logs', async (req, res) => {
  try {
    const [logs] = await pool.execute(
      `SELECT r.*, u.name AS user_name, u.email AS user_email, u.wallet_balance AS current_wallet_balance
       FROM redebit_logs r
       JOIN users u ON u.id = r.user_id
       ORDER BY r.created_at DESC, r.id DESC`
    );

    const [negativeUsers] = await pool.execute(
      `SELECT id, name, email, wallet_balance
       FROM users
       WHERE wallet_balance < 0
       ORDER BY wallet_balance ASC`
    );

    return res.status(200).json({
      status: 'OK',
      negative_balance_users_count: negativeUsers.length,
      negative_users: negativeUsers.map((u) => ({
        ...u,
        wallet_balance: Number(u.wallet_balance),
      })),
      logs: logs.map((row) => ({
        ...row,
        amount: Number(row.amount),
        wallet_before: Number(row.wallet_before),
        wallet_after: Number(row.wallet_after),
        current_wallet_balance: Number(row.current_wallet_balance),
        is_negative_balance: Boolean(row.is_negative_balance),
      })),
    });
  } catch (err) {
    console.error('Fetch redebit logs error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/nav-counts', async (req, res) => {
  try {
    const [
      [pendingTxnRows],
      [procRows],
      [compRows],
      [fundRows],
      [marginDropCount],
      queueCounts,
      highRiskAuditCount,
      pendingKycCount,
    ] = await Promise.all([
      pool.execute("SELECT COUNT(*) AS cnt FROM transactions WHERE UPPER(status) = 'PENDING'"),
      pool.execute("SELECT COUNT(*) AS cnt FROM transactions WHERE UPPER(status) = 'ACCEPTED'"),
      pool.execute(
        "SELECT COUNT(*) AS cnt FROM complaints WHERE UPPER(status) IN ('PENDING', 'OPEN', 'IN_PROGRESS')"
      ),
      pool
        .execute("SELECT COUNT(*) AS cnt FROM fund_requests WHERE UPPER(status) = 'PENDING'")
        .catch(() => [[{ cnt: 0 }]]),
      getUnacknowledgedMarginDropCount()
        .then((c) => [c])
        .catch(() => [0]),
      rechargeQueue.getJobCounts('wait', 'active', 'delayed').catch(() => ({
        wait: 0,
        active: 0,
        delayed: 0,
      })),
      getOpenHighRiskCount(),
      getPendingKycCount().catch(() => 0),
    ]);

    const pendingRecharges = Number(pendingTxnRows[0]?.cnt || 0);
    const processingCount = Number(procRows[0]?.cnt || 0);
    const openComplaints = Number(compRows[0]?.cnt || 0);
    const pendingFundRequests = Number(fundRows[0]?.cnt || 0);
    const queueProcessingCount =
      Number(queueCounts.wait || 0) +
      Number(queueCounts.active || 0) +
      Number(queueCounts.delayed || 0);

    return res.status(200).json({
      status: 'OK',
      pendingRecharges,
      pendingRechargeCount: pendingRecharges,
      openComplaints,
      pendingComplaintsCount: openComplaints,
      pendingFundRequests,
      pendingFundRequestsCount: pendingFundRequests,
      processingCount,
      queueProcessingCount,
      pendingWalletRequests: pendingFundRequests,
      daybookPendingCount: pendingFundRequests,
      marginDropCount: Number(marginDropCount || 0),
      highRiskAuditCount: Number(highRiskAuditCount || 0),
      pendingKycCount: Number(pendingKycCount || 0),
      enableTestCallbacks: isTestCallbackAllowed(),
    });
  } catch (err) {
    console.error('Nav counts error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/wallet-ledger', async (req, res) => {
  const userId = req.query.user_id ? Number(req.query.user_id) : null;
  const type =
    typeof req.query.type === 'string' && req.query.type.trim() !== ''
      ? req.query.type.trim().toUpperCase()
      : 'ALL';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const dateFrom = typeof req.query.date_from === 'string' ? req.query.date_from.trim() : '';
  const dateTo = typeof req.query.date_to === 'string' ? req.query.date_to.trim() : '';

  const validTypes = new Set([
    'ALL',
    'CREDIT',
    'DEBIT',
    'REFUND',
    'COMMISSION',
    'RE_DEBIT',
    'FUND_LOAD',
    'CREDIT_GIVEN',
    'RECHARGE_DEBIT',
    'RECHARGE_REFUND',
  ]);
  if (!validTypes.has(type)) {
    return res.status(400).json({ status: 'ERROR', message: 'Invalid ledger type filter' });
  }
  if ((dateFrom && !DATE_PATTERN.test(dateFrom)) || (dateTo && !DATE_PATTERN.test(dateTo))) {
    return res
      .status(400)
      .json({ status: 'ERROR', message: 'date_from and date_to must use YYYY-MM-DD format' });
  }

  const conditions = [];
  const params = [];
  if (Number.isInteger(userId) && userId > 0) {
    conditions.push('wl.user_id = ?');
    params.push(userId);
  }
  if (type !== 'ALL') {
    conditions.push('(wl.txn_type = ? OR wl.type = ?)');
    params.push(type, type);
  }
  if (search) {
    conditions.push('(wl.txn_id LIKE ? OR wl.remark LIKE ? OR u.name LIKE ? OR u.email LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (dateFrom) {
    conditions.push('wl.created_at >= ?');
    params.push(`${dateFrom} 00:00:00`);
  }
  if (dateTo) {
    conditions.push('wl.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${dateTo} 00:00:00`);
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [rows] = await pool.execute(
      `SELECT wl.*, u.name AS user_name, u.email AS user_email
       FROM wallet_ledger wl
       JOIN users u ON u.id = wl.user_id
       ${whereClause}
       ORDER BY wl.created_at DESC, wl.id DESC
       LIMIT 200`,
      params
    );

    return res.status(200).json({
      status: 'OK',
      entries: rows.map((r) => ({
        ...r,
        txn_type:
          r.txn_type ||
          (r.type === 'COMMISSION'
            ? 'COMMISSION'
            : r.type === 'REFUND'
            ? 'RECHARGE_REFUND'
            : r.type === 'DEBIT'
            ? 'RECHARGE_DEBIT'
            : r.type === 'RE_DEBIT'
            ? 'RE_DEBIT'
            : 'FUND_LOAD'),
        amount: Number(r.amount),
        opening_balance: Number(r.opening_balance),
        closing_balance: Number(r.closing_balance),
      })),
    });
  } catch (err) {
    console.error('Admin wallet ledger error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/activity-logs', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `(
         SELECT CONCAT('TXN-', t.id) AS event_id,
                'MANUAL_OR_RESEND' AS category,
                COALESCE(t.updated_by, t.resend_by, 'System') AS actor,
                CONCAT(t.txn_id, ' (', t.operator, ' ', t.mobile, ') -> ', t.status, COALESCE(CONCAT(' | ', t.status_msg), '')) AS description,
                NULL AS ip_address,
                NULL AS city,
                NULL AS region,
                NULL AS country,
                NULL AS latitude,
                NULL AS longitude,
                NULL AS location_source,
                NULL AS user_agent,
                COALESCE(t.res_time, t.resend_time, t.updated_at) AS event_time
         FROM transactions t
         WHERE t.updated_by IS NOT NULL OR t.resend_by IS NOT NULL
         ORDER BY event_time DESC
         LIMIT 50
       )
       UNION ALL
       (
         SELECT CONCAT('FUND-', fr.id) AS event_id,
                'FUND_DECISION' AS category,
                COALESCE(fr.approved_by, 'Admin') AS actor,
                CONCAT('Fund Request #', fr.id, ' (Rs.', fr.amount, ', UTR: ', fr.utr_number, ') -> ', fr.status) AS description,
                NULL AS ip_address,
                NULL AS city,
                NULL AS region,
                NULL AS country,
                NULL AS latitude,
                NULL AS longitude,
                NULL AS location_source,
                NULL AS user_agent,
                COALESCE(fr.approved_at, fr.updated_at) AS event_time
         FROM fund_requests fr
         WHERE fr.status <> 'PENDING'
         ORDER BY event_time DESC
         LIMIT 50
       )
       UNION ALL
       (
         SELECT CONCAT('REDEBIT-', r.id) AS event_id,
                'LATE_REDEBIT' AS category,
                'ReDebitEngine' AS actor,
                CONCAT(r.txn_id, ' Rs.', r.amount, ' re-debited (', COALESCE(r.note, ''), ')') AS description,
                NULL AS ip_address,
                NULL AS city,
                NULL AS region,
                NULL AS country,
                NULL AS latitude,
                NULL AS longitude,
                NULL AS location_source,
                NULL AS user_agent,
                r.created_at AS event_time
         FROM redebit_logs r
         ORDER BY r.created_at DESC
         LIMIT 50
       )
       UNION ALL
       (
         SELECT CONCAT('FAILOVER-', ra.id) AS event_id,
                'AUTO_FAILOVER' AS category,
                'RoutingEngine' AS actor,
                CONCAT(ra.operator_code, ': ', ra.reason) AS description,
                NULL AS ip_address,
                NULL AS city,
                NULL AS region,
                NULL AS country,
                NULL AS latitude,
                NULL AS longitude,
                NULL AS location_source,
                NULL AS user_agent,
                ra.created_at AS event_time
         FROM routing_alerts ra
         ORDER BY ra.created_at DESC
         LIMIT 50
       )
       UNION ALL
       (
         SELECT CONCAT('DISPUTE-', c.id) AS event_id,
                'DISPUTE_ACTION' AS category,
                CASE WHEN c.raised_by = 'ADMIN' THEN 'Admin' ELSE 'Auto/Admin' END AS actor,
                CONCAT('Complaint #', c.id, ' (', c.txn_id, ') -> ', c.status, COALESCE(CONCAT(' | ', c.admin_remark), '')) AS description,
                NULL AS ip_address,
                NULL AS city,
                NULL AS region,
                NULL AS country,
                NULL AS latitude,
                NULL AS longitude,
                NULL AS location_source,
                NULL AS user_agent,
                c.updated_at AS event_time
         FROM complaints c
         WHERE c.status <> 'PENDING' OR c.raised_by = 'ADMIN'
         ORDER BY c.updated_at DESC
         LIMIT 50
       )
       UNION ALL
       (
         SELECT CONCAT('AUTH-', al.id) AS event_id,
                al.category AS category,
                al.actor AS actor,
                al.description AS description,
                al.ip_address AS ip_address,
                al.city AS city,
                al.region AS region,
                al.country AS country,
                al.latitude AS latitude,
                al.longitude AS longitude,
                al.location_source AS location_source,
                al.user_agent AS user_agent,
                al.created_at AS event_time
         FROM activity_logs al
         ORDER BY al.created_at DESC
         LIMIT 50
       )
       ORDER BY event_time DESC
       LIMIT 100`
    );

    return res.status(200).json({
      status: 'OK',
      logs: rows.map((r) => ({
        ...r,
        latitude: r.latitude !== null ? Number(r.latitude) : null,
        longitude: r.longitude !== null ? Number(r.longitude) : null,
      })),
    });
  } catch (err) {
    console.error('Admin activity logs error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/queue-status', async (req, res) => {
  try {
    const [counts, inFlightRows] = await Promise.all([
      rechargeQueue.getJobCounts('wait', 'active', 'delayed', 'completed', 'failed'),
      pool.execute(
        `SELECT t.*, u.name AS user_name, v.name AS vendor_name,
                (SELECT COUNT(*) FROM transaction_attempts ta WHERE ta.transaction_id = t.id) AS attempts_count
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN vendors v ON v.id = t.vendor_id
         WHERE t.status IN ('ACCEPTED', 'PENDING')
         ORDER BY t.created_at DESC
         LIMIT 100`
      ),
    ]);

    return res.status(200).json({
      status: 'OK',
      queue_counts: {
        wait: Number(counts.wait || 0),
        active: Number(counts.active || 0),
        delayed: Number(counts.delayed || 0),
        completed: Number(counts.completed || 0),
        failed: Number(counts.failed || 0),
        total_active:
          Number(counts.wait || 0) + Number(counts.active || 0) + Number(counts.delayed || 0),
      },
      transactions: inFlightRows[0].map((row) => ({
        ...row,
        amount: Number(row.amount),
        resend_count: Number(row.resend_count || 0),
        attempts_count: Number(row.attempts_count || 0),
      })),
    });
  } catch (err) {
    console.error('Queue status error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/dashboard-summary', async (req, res) => {
  const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const todayStart = `${todayIst} 00:00:00`;
  const todayEnd = `${todayIst} 23:59:59`;
  const round2 = (v) => Math.round(Number(v || 0) * 100) / 100;

  try {
    await ensureOperatorStocksSetup().catch(() => {});
    const [
      [pendingPurRows],
      [pendingSalesRows],
      [pendingPurCompRows],
      [pendingSalesCompRows],
      [todayPurRows],
      [todaySalesRows],
      [todayTopupRows],
      [todayBankSettleRows],
      [lockAmtRows],
      [pendingPurW2rRows],
      [pendingSalesW2rRows],
      [fakeCompRows],
      [purByOpRows],
      [salesByOpRows],
      [vendorStockByOpRows],
      [liveStockByOpRows],
    ] = await Promise.all([
      pool.execute("SELECT COUNT(*) AS cnt FROM transactions WHERE status IN ('PENDING', 'ACCEPTED')"),
      pool
        .execute(
          `SELECT COUNT(*) AS cnt
           FROM transactions t
           JOIN api_credentials ac ON ac.user_id = t.user_id AND ac.is_api_enabled = 1
           WHERE t.status IN ('PENDING', 'ACCEPTED')`
        )
        .catch(() => [[{ cnt: 0 }]]),
      pool.execute("SELECT COUNT(*) AS cnt FROM complaints WHERE status IN ('PENDING', 'OPEN', 'IN_PROGRESS')"),
      pool
        .execute(
          `SELECT COUNT(*) AS cnt
           FROM complaints c
           JOIN api_credentials ac ON ac.user_id = c.user_id AND ac.is_api_enabled = 1
           WHERE c.status IN ('PENDING', 'OPEN', 'IN_PROGRESS')`
        )
        .catch(() => [[{ cnt: 0 }]]),
      pool.execute(
        `SELECT COALESCE(SUM(amount), 0) AS amt
         FROM transactions
         WHERE status = 'SUCCESS' AND created_at >= ? AND created_at <= ?`,
        [todayStart, todayEnd]
      ),
      pool
        .execute(
          `SELECT COALESCE(SUM(t.amount), 0) AS amt
           FROM transactions t
           JOIN api_credentials ac ON ac.user_id = t.user_id AND ac.is_api_enabled = 1
           WHERE t.status = 'SUCCESS' AND t.created_at >= ? AND t.created_at <= ?`,
          [todayStart, todayEnd]
        )
        .catch(() => [[{ amt: 0 }]]),
      pool
        .execute(
          `SELECT COALESCE(SUM(amount), 0) AS amt
           FROM fund_requests
           WHERE status IN ('PENDING', 'APPROVED') AND created_at >= ? AND created_at <= ?`,
          [todayStart, todayEnd]
        )
        .catch(() => [[{ amt: 0 }]]),
      pool
        .execute(
          `SELECT COALESCE(SUM(amount), 0) AS amt
           FROM vendor_transactions
           WHERE txn_type IN ('ADD_PAYMENT', 'SETTLE_CREDIT') AND created_at >= ? AND created_at <= ?`,
          [todayStart, todayEnd]
        )
        .catch(() => [[{ amt: 0 }]]),
      pool.execute(
        "SELECT COALESCE(SUM(amount), 0) AS amt FROM transactions WHERE status IN ('PENDING', 'ACCEPTED')"
      ),
      pool.execute(
        "SELECT COUNT(*) AS cnt FROM complaints WHERE status = 'PENDING' AND COALESCE(reason, '') LIKE '%Wrong-to-Right%'"
      ),
      pool.execute(
        "SELECT COUNT(*) AS cnt FROM complaints WHERE status = 'PENDING' AND COALESCE(raised_by, 'USER') <> 'ADMIN' AND COALESCE(reason, '') LIKE '%Wrong-to-Right%'"
      ),
      pool.execute(
        "SELECT COUNT(*) AS cnt FROM complaints WHERE status = 'REJECTED' AND updated_at >= ? AND updated_at <= ?",
        [todayStart, todayEnd]
      ),
      pool.execute(
        `SELECT UPPER(COALESCE(NULLIF(TRIM(operator), ''), 'UNKNOWN')) AS operator,
                COALESCE(SUM(amount), 0) AS amount,
                COUNT(*) AS cnt,
                COALESCE(SUM(vendor_margin_amount), 0) AS commission
         FROM transactions
         WHERE status = 'SUCCESS' AND created_at >= ? AND created_at <= ?
         GROUP BY UPPER(COALESCE(NULLIF(TRIM(operator), ''), 'UNKNOWN'))
         ORDER BY amount DESC`,
        [todayStart, todayEnd]
      ),
      pool
        .execute(
          `SELECT UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN')) AS operator,
                  COALESCE(SUM(t.amount), 0) AS amount,
                  COUNT(*) AS cnt,
                  COALESCE(SUM(t.retailer_comm_amount), 0) AS commission
           FROM transactions t
           JOIN api_credentials ac ON ac.user_id = t.user_id AND ac.is_api_enabled = 1
           WHERE t.status = 'SUCCESS' AND t.created_at >= ? AND t.created_at <= ?
           GROUP BY UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN'))
           ORDER BY amount DESC`,
          [todayStart, todayEnd]
        )
        .catch(() => [[]]),
      pool
        .execute(
          `SELECT UPPER(TRIM(t.operator_id)) AS operator,
                  COALESCE(MAX(t.max_vendor_margin), 0) AS avg_margin_percent,
                  COALESCE(SUM(t.vendor_bal), 0) AS available_amount
           FROM (
             SELECT UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) AS operator_id,
                    vom.vendor_id,
                    MAX(COALESCE(vom.vendor_margin, vom.vendor_margin_percent, 0)) AS max_vendor_margin,
                    GREATEST(COALESCE(NULLIF(v.balance_inr, 0), v.v_bal_inr, 0), 0) AS vendor_bal
             FROM vendor_operator_margins vom
             JOIN vendors v ON v.id = vom.vendor_id
             WHERE v.is_active = 1
               AND COALESCE(v.is_deleted, 0) = 0
               AND COALESCE(vom.is_active, vom.is_enabled, 1) = 1
             GROUP BY UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))), vom.vendor_id, v.balance_inr, v.v_bal_inr
           ) t
           GROUP BY UPPER(TRIM(t.operator_id))`
        )
        .catch(() => [[]]),
      pool
        .execute(
          `SELECT UPPER(TRIM(operator)) AS operator,
                  COUNT(*) AS row_count,
                  COALESCE(AVG(margin_percent), 0) AS avg_margin_percent,
                  COALESCE(SUM(GREATEST(available_stock, 0)), 0) AS available_amount
           FROM operator_stocks
           WHERE status = 'ACTIVE'
           GROUP BY UPPER(TRIM(operator))`
        )
        .catch(() => [[]]),
    ]);

    const todayPurchaseByOp = purByOpRows.map((r) => {
      const amount = round2(r.amount);
      const commission = round2(r.commission);
      return {
        operator: r.operator,
        amount,
        count: Number(r.cnt || 0),
        commission,
        avgPercent: amount > 0 ? round2((commission / amount) * 100) : 0,
      };
    });
    const purTotAmt = round2(todayPurchaseByOp.reduce((s, r) => s + r.amount, 0));
    const purTotCnt = todayPurchaseByOp.reduce((s, r) => s + r.count, 0);
    const purTotComm = round2(todayPurchaseByOp.reduce((s, r) => s + r.commission, 0));

    const todaySalesByOp = salesByOpRows.map((r) => {
      const amount = round2(r.amount);
      const commission = round2(r.commission);
      return {
        operator: r.operator,
        amount,
        count: Number(r.cnt || 0),
        avgPercent: amount > 0 ? round2((commission / amount) * 100) : 0,
      };
    });
    const salesTotAmt = round2(todaySalesByOp.reduce((s, r) => s + r.amount, 0));
    const salesTotCnt = todaySalesByOp.reduce((s, r) => s + r.count, 0);
    const salesTotComm = round2(salesByOpRows.reduce((s, r) => s + round2(r.commission), 0));

    const STOCK_OPERATORS = [
      { key: 'D2H', name: 'Videocon d2h', aliases: ['D2H', 'VIDEOCON_D2H', 'VIDEOCON'] },
      { key: 'VI', name: 'Vi', aliases: ['VI', 'VODAFONE', 'IDEA'] },
      { key: 'DISHTV', name: 'DishTV', aliases: ['DISHTV', 'DISH_TV'] },
      { key: 'BSNL_TT', name: 'BSNL Talktime', aliases: ['BSNL_TT', 'BSNL'] },
      { key: 'AIRTEL', name: 'Airtel', aliases: ['AIRTEL'] },
      { key: 'JIO', name: 'Jio', aliases: ['JIO', 'RELIANCE_JIO'] },
      { key: 'TATASKY', name: 'Tata Sky', aliases: ['TATASKY', 'TATA_PLAY', 'TATA_SKY'] },
      { key: 'BSNL_STV', name: 'BSNL Special', aliases: ['BSNL_STV', 'BSNL_SPECIAL'] },
      { key: 'SUN_DIRECT', name: 'Sun Direct', aliases: ['SUN_DIRECT', 'SUNDIRECT'] },
      { key: 'AIRTEL_DTH', name: 'Airtel Digital TV', aliases: ['AIRTEL_DTH', 'AIRTEL_DIGITAL_TV'] },
    ];

    const liveStockByCode = new Map();
    for (const row of liveStockByOpRows) {
      const code = String(row.operator || '').trim().toUpperCase();
      if (code) liveStockByCode.set(code, row);
    }

    const vendorStockByCode = new Map();
    for (const row of vendorStockByOpRows) {
      const code = String(row.operator || '').trim().toUpperCase();
      if (code) vendorStockByCode.set(code, row);
    }

    const availableStockByOp = STOCK_OPERATORS.map((op) => {
      const matchedLive = op.aliases.map((alias) => liveStockByCode.get(alias)).find(Boolean) || null;
      const matchedVendor = op.aliases.map((alias) => vendorStockByCode.get(alias)).find(Boolean) || null;
      const matchedCode = matchedLive?.operator || matchedVendor?.operator || op.key;

      const liveAmount = matchedLive ? round2(matchedLive.available_amount) : 0;
      const vendorAmount = matchedVendor ? round2(matchedVendor.available_amount) : 0;
      const availableAmount = matchedLive ? liveAmount : vendorAmount;

      const liveMargin = matchedLive ? round2(matchedLive.avg_margin_percent) : 0;
      const vendorMargin = matchedVendor ? round2(matchedVendor.avg_margin_percent) : 0;
      const avgMarginPercent =
        matchedVendor && vendorMargin > 0 && (!matchedLive || liveMargin === 0)
          ? vendorMargin
          : matchedLive
            ? liveMargin
            : vendorMargin;

      return {
        key: op.key,
        operator: op.name,
        code: matchedCode,
        avgMarginPercent,
        availableAmount,
      };
    });
    const availableStockTotal = round2(
      availableStockByOp.reduce((sum, item) => sum + Number(item.availableAmount || 0), 0)
    );

    return res.status(200).json({
      status: 'OK',
      date: todayIst,
      pendingPurchaseTxns: Number(pendingPurRows[0]?.cnt || 0),
      pendingSalesTxns: Number(pendingSalesRows[0]?.cnt || 0),
      pendingPurchaseComplaints: Number(pendingPurCompRows[0]?.cnt || 0),
      pendingSalesComplaints: Number(pendingSalesCompRows[0]?.cnt || 0),
      todayPurchaseTotal: round2(todayPurRows[0]?.amt),
      todaySalesTotal: round2(todaySalesRows[0]?.amt),
      todayTopupRequest: round2(todayTopupRows[0]?.amt),
      todayBankSettlement: round2(todayBankSettleRows[0]?.amt),
      lockAmount: round2(lockAmtRows[0]?.amt),
      pendingPurchaseW2R: Number(pendingPurW2rRows[0]?.cnt || 0),
      pendingSalesW2R: Number(pendingSalesW2rRows[0]?.cnt || 0),
      fakeComplainResolve: Number(fakeCompRows[0]?.cnt || 0),
      todayPurchaseByOp,
      todayPurchaseTotals: {
        amount: purTotAmt,
        count: purTotCnt,
        commission: purTotComm,
        avgPercent: purTotAmt > 0 ? round2((purTotComm / purTotAmt) * 100) : 0,
      },
      todaySalesByOp,
      todaySalesTotals: {
        amount: salesTotAmt,
        count: salesTotCnt,
        avgPercent: salesTotAmt > 0 ? round2((salesTotComm / salesTotAmt) * 100) : 0,
      },
      availableStockByOp,
      availableStockTotal,
    });
  } catch (err) {
    console.error('Admin dashboard summary error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/wallet-summary', async (req, res) => {
  try {
    const [[aggRows], [adminRows]] = await Promise.all([
      pool.execute(
        `SELECT
           COALESCE(SUM(CASE WHEN role = 'RETAILER' THEN wallet_balance ELSE 0 END), 0) AS total_retailer_wallet,
           COALESCE(SUM(CASE WHEN role = 'RETAILER' AND wallet_balance < 0 THEN ABS(wallet_balance) ELSE 0 END), 0) AS total_credit_dues
         FROM users`
      ),
      pool.execute('SELECT wallet_balance FROM users WHERE id = ? LIMIT 1', [req.user.id]),
    ]);

    return res.status(200).json({
      status: 'OK',
      total_retailer_wallet: Math.round(Number(aggRows[0]?.total_retailer_wallet || 0) * 100) / 100,
      total_credit_dues: Math.round(Number(aggRows[0]?.total_credit_dues || 0) * 100) / 100,
      admin_wallet_balance: Math.round(Number(adminRows[0]?.wallet_balance || 0) * 100) / 100,
    });
  } catch (err) {
    console.error('Admin wallet summary error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/ai-chat', async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Please enter a message for the AI Assistant.',
    });
  }

  try {
    const result = await answerAdminChatQuestion(message, history);
    return res.status(200).json({
      status: 'OK',
      read_only: true,
      reply: result.reply,
      ai_mode: result.ai_mode,
      snapshot: result.snapshot,
    });
  } catch (err) {
    console.error('Admin AI Chat error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
