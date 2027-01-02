CREATE DATABASE IF NOT EXISTS recharge_exchange;
USE recharge_exchange;

CREATE TABLE IF NOT EXISTS roles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(64) NOT NULL UNIQUE,
  description VARCHAR(255) NULL,
  is_system TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS packages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(255) NULL UNIQUE,
  username VARCHAR(100) NULL,
  phone VARCHAR(20) NULL,
  company_id INT UNSIGNED NOT NULL DEFAULT 1,
  company_name VARCHAR(150) NULL,
  firm_name VARCHAR(150) NULL,
  gst_number VARCHAR(32) NULL,
  gst_type_id VARCHAR(32) NULL DEFAULT 'ALL',
  gst_mode ENUM('P2P', 'P2A', 'WITHOUT_GST') NOT NULL DEFAULT 'P2P',
  state_id VARCHAR(64) NULL,
  address VARCHAR(500) NULL,
  pincode VARCHAR(16) NULL,
  password_hash VARCHAR(255) NULL,
  role VARCHAR(64) NOT NULL DEFAULT 'RETAILER',
  role_id BIGINT UNSIGNED NULL,
  INDEX idx_users_role_id (role_id),
  package_id BIGINT UNSIGNED NULL,
  package_plan VARCHAR(100) NULL DEFAULT 'Standard',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  is_deleted TINYINT(1) NOT NULL DEFAULT 0,
  deleted_at DATETIME NULL,
  is_locked TINYINT(1) NOT NULL DEFAULT 0,
  is_status_check TINYINT(1) NOT NULL DEFAULT 0,
  is_logout TINYINT(1) NOT NULL DEFAULT 0,
  can_use_new_recharge TINYINT(1) NOT NULL DEFAULT 0,
  assigned_vendor_id BIGINT UNSIGNED NULL,
  vendor_id BIGINT UNSIGNED NULL,
  h_key VARCHAR(128) NULL,
  h_pass VARCHAR(128) NULL,
  recharge_callback_url VARCHAR(512) NULL,
  complaint_callback_url VARCHAR(512) NULL,
  kyc_status ENUM('PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  kyc_rejection_reason VARCHAR(500) NULL,
  token_version INT UNSIGNED NOT NULL DEFAULT 1,
  two_factor_enabled TINYINT(1) NOT NULL DEFAULT 0,
  two_factor_secret VARCHAR(255) NULL,
  two_factor_backup_codes TEXT NULL,
  email_otp_enabled TINYINT(1) NOT NULL DEFAULT 0,
  whatsapp_number VARCHAR(20) NULL,
  whatsapp_alerts_enabled TINYINT(1) NOT NULL DEFAULT 1,
  low_balance_threshold DECIMAL(12, 2) NOT NULL DEFAULT 2000.00,
  last_low_balance_alert_at DATETIME NULL,
  wallet_balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  block_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  block_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  credit_limit DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  api_key VARCHAR(128) NULL UNIQUE DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendors (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_code VARCHAR(64) NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  vendor_type VARCHAR(32) NOT NULL DEFAULT 'WebApi',
  login_id VARCHAR(150) NULL,
  api_password VARCHAR(255) NULL,
  api_token VARCHAR(255) NULL,
  min_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  check_count INT NOT NULL DEFAULT 0,
  callback_delay INT NOT NULL DEFAULT 0,
  resend_count INT NOT NULL DEFAULT 0,
  req_gap INT NOT NULL DEFAULT 0,
  contact_person VARCHAR(150) NULL,
  contact_no VARCHAR(32) NULL,
  email_id VARCHAR(255) NULL,
  full_address TEXT NULL,
  request_date VARCHAR(64) NULL,
  api_url VARCHAR(512) NOT NULL,
  recharge_method VARCHAR(10) NOT NULL DEFAULT 'POST',
  recharge_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON',
  recharge_post_params TEXT NULL,
  status_check_url VARCHAR(512) NULL,
  status_method VARCHAR(10) NOT NULL DEFAULT 'GET',
  status_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON',
  status_post_params TEXT NULL,
  balance_check_url VARCHAR(512) NULL,
  balance_method VARCHAR(10) NOT NULL DEFAULT 'GET',
  balance_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON',
  balance_post_params TEXT NULL,
  complaint_api_url VARCHAR(512) NULL,
  api_key VARCHAR(255) NULL,
  webhook_secret VARCHAR(255) NULL,
  priority INT NOT NULL DEFAULT 1,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_deleted TINYINT(1) NOT NULL DEFAULT 0,
  deleted_at DATETIME NULL,
  remark VARCHAR(255) NULL,
  vendor_balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  balance_inr DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  v_bal_inr DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  credit_bal DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  low_bal_alert DECIMAL(15, 2) NOT NULL DEFAULT 1000.00,
  whatsapp_number VARCHAR(32) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_vendor_active_priority (is_active, priority)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_urls (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_id BIGINT UNSIGNED NOT NULL,
  url_type VARCHAR(64) NOT NULL,
  url TEXT NULL,
  method VARCHAR(10) NOT NULL DEFAULT 'GET',
  response_type VARCHAR(64) NOT NULL DEFAULT 'JSON (application/json)',
  post_parameter TEXT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_vendor_url_type (vendor_id, url_type),
  CONSTRAINT fk_vendor_urls_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS transactions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
  txn_id VARCHAR(64) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  vendor_id BIGINT UNSIGNED NULL,
  mobile VARCHAR(20) NOT NULL,
  operator VARCHAR(32) NOT NULL,
  circle VARCHAR(50) NULL,
  gst_mode VARCHAR(32) NULL,
  amount DECIMAL(15, 2) NOT NULL,
  status ENUM('INITIATED', 'ACCEPTED', 'PROCESSING', 'PENDING', 'SUCCESS', 'FAILED') NOT NULL DEFAULT 'PROCESSING',
  op_ref_id VARCHAR(128) NULL,
  req_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  res_time DATETIME NULL,
  status_msg TEXT NULL,
  our_txn_id VARCHAR(64) NULL,
  vendor_txn_id VARCHAR(64) NULL,
  op_txn_id VARCHAR(64) NULL,
  user_req_id VARCHAR(64) NULL,
  client_txn_id VARCHAR(100) NULL,
  status_check_count INT NOT NULL DEFAULT 0,
  last_status_check_at DATETIME NULL,
  manual_review_required TINYINT(1) NOT NULL DEFAULT 0,
  resend_count INT NOT NULL DEFAULT 0,
  resend_time DATETIME NULL,
  resend_by VARCHAR(100) NULL,
  updated_by VARCHAR(100) NULL,
  vendor_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  user_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  commission_amt DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  charged_amt DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  vendor_margin_percent DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  vendor_margin_amount DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  retailer_comm_percent DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  retailer_comm_amount DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  net_profit_amount DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  user_comm DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  vendor_comm DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  net_debit DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  admin_profit DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
  stock_id BIGINT UNSIGNED NULL,
  api_sent_at DATETIME NULL,
  vendor_request_payload TEXT NULL,
  last_error TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_dup_mobile_amount (mobile, amount, created_at),
  INDEX idx_txn_created_at (created_at),
  INDEX idx_txn_status_created (status, created_at),
  INDEX idx_txn_operator_created (operator, created_at),
  INDEX idx_user_created (user_id, created_at),
  INDEX idx_txn_vendor (vendor_id),
  INDEX idx_txn_circle (circle),
  UNIQUE KEY uq_txn_user_client_id (user_id, client_txn_id),
  CONSTRAINT fk_transactions_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_transactions_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  txn_id VARCHAR(64) NULL,
  type ENUM('DEBIT', 'CREDIT', 'REFUND', 'COMMISSION', 'RE_DEBIT') NOT NULL,
  txn_type VARCHAR(32) NULL,
  amount DECIMAL(15, 2) NOT NULL,
  opening_balance DECIMAL(15, 2) NOT NULL,
  closing_balance DECIMAL(15, 2) NOT NULL,
  remark VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ledger_user (user_id, created_at),
  INDEX idx_ledger_txn (txn_id),
  INDEX idx_ledger_txn_type (txn_type),
  CONSTRAINT fk_ledger_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_ledger_txn FOREIGN KEY (txn_id) REFERENCES transactions(txn_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gst_invoices (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  invoice_number VARCHAR(64) NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  month VARCHAR(7) NOT NULL,
  subtotal DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  gst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_invoice_user_month (user_id, month),
  CONSTRAINT fk_gst_invoices_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  invoice_no VARCHAR(64) NOT NULL UNIQUE,
  user_id BIGINT UNSIGNED NOT NULL,
  month VARCHAR(7) NOT NULL,
  gst_mode VARCHAR(32) NOT NULL DEFAULT 'P2P',
  invoice_type VARCHAR(32) NOT NULL DEFAULT 'WITH_GST',
  tax_type VARCHAR(32) NOT NULL DEFAULT 'INTRA_STATE',
  buyer_state VARCHAR(64) NULL,
  seller_state VARCHAR(64) NULL,
  taxable_value DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  cgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  sgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  igst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  gst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  round_off DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  wallet_credit_total DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  fund_load_count INT NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'ISSUED',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_invoices_user_month (user_id, month),
  INDEX idx_invoices_user_month (user_id, month),
  CONSTRAINT fk_invoices_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_settings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  setting_key VARCHAR(100) NOT NULL UNIQUE,
  setting_value VARCHAR(255) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS operator_switches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator_code VARCHAR(32) NOT NULL UNIQUE,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  primary_vendor_id BIGINT UNSIGNED NULL,
  backup_vendor_id BIGINT UNSIGNED NULL,
  routing_mode ENUM('MANUAL', 'AUTO_FAILOVER', 'BEST_MARGIN') NOT NULL DEFAULT 'AUTO_FAILOVER',
  failover_threshold INT NOT NULL DEFAULT 3,
  cooldown_minutes INT NOT NULL DEFAULT 10,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_operator_primary_vendor FOREIGN KEY (primary_vendor_id) REFERENCES vendors(id) ON DELETE SET NULL,
  CONSTRAINT fk_operator_backup_vendor FOREIGN KEY (backup_vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO system_settings (setting_key, setting_value)
VALUES
  ('global_recharge_enabled', '1'),
  ('auto_wallet_load_enabled', '0');

INSERT IGNORE INTO operator_switches (operator_code, is_enabled, primary_vendor_id, backup_vendor_id)
VALUES
  ('JIO', 1, NULL, NULL),
  ('AIRTEL', 1, NULL, NULL),
  ('VI', 1, NULL, NULL),
  ('BSNL', 1, NULL, NULL);

CREATE TABLE IF NOT EXISTS complaints (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id BIGINT UNSIGNED NULL,
  txn_id VARCHAR(64) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  customer_no VARCHAR(20) NOT NULL,
  reason VARCHAR(500) NULL,
  raised_by VARCHAR(32) NOT NULL DEFAULT 'RETAILER',
  source VARCHAR(16) NOT NULL DEFAULT 'AUTO',
  vendor_id BIGINT UNSIGNED NULL,
  vendor_complaint_status ENUM('SENT', 'FAILED', 'MANUAL_PENDING') NOT NULL DEFAULT 'MANUAL_PENDING',
  vendor_complaint_ref VARCHAR(150) NULL,
  vendor_complaint_response TEXT NULL,
  status ENUM('PENDING', 'RESOLVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  admin_remark VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_complaints_status_created (status, created_at),
  INDEX idx_complaints_user_created (user_id, created_at),
  INDEX idx_complaints_txn (txn_id),
  INDEX idx_complaints_txn_id (transaction_id),
  INDEX idx_complaints_source (source),
  CONSTRAINT fk_complaints_txn FOREIGN KEY (txn_id) REFERENCES transactions(txn_id),
  CONSTRAINT fk_complaints_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS operator_margins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator_code VARCHAR(32) NOT NULL UNIQUE,
  commission_percent DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO operator_margins (operator_code, commission_percent)
VALUES
  ('JIO', 2.50),
  ('AIRTEL', 2.20),
  ('VI', 3.00),
  ('BSNL', 3.50);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bank_name VARCHAR(120) NOT NULL,
  account_name VARCHAR(120) NOT NULL,
  account_number VARCHAR(64) NOT NULL,
  ifsc_code VARCHAR(32) NOT NULL,
  upi_id VARCHAR(120) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO bank_accounts (bank_name, account_name, account_number, ifsc_code, upi_id, is_active)
SELECT 'HDFC Bank', 'Recharge Exchange Pvt Ltd', '50200012345678', 'HDFC0001234', 'rechargeexchange@hdfcbank', 1
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM bank_accounts WHERE account_number = '50200012345678');

CREATE TABLE IF NOT EXISTS company_banks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  bank_name VARCHAR(100) NOT NULL,
  account_holder_name VARCHAR(150) NOT NULL,
  account_number VARCHAR(50) NOT NULL,
  ifsc_code VARCHAR(20) NOT NULL,
  branch_name VARCHAR(100) NULL,
  account_type ENUM('CURRENT', 'SAVINGS') NOT NULL DEFAULT 'CURRENT',
  upi_id VARCHAR(100) NULL,
  qr_code_url VARCHAR(255) NULL,
  qr_image_url VARCHAR(255) NULL,
  min_deposit DECIMAL(12, 2) NOT NULL DEFAULT 100.00,
  max_deposit DECIMAL(12, 2) NOT NULL DEFAULT 200000.00,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO company_banks (bank_name, account_holder_name, account_number, ifsc_code, branch_name, account_type, upi_id, is_active)
SELECT 'HDFC Bank', 'Recharge Exchange Pvt Ltd', '50200012345678', 'HDFC0001234', 'Main Branch', 'CURRENT', 'rechargeexchange@hdfcbank', 1
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM company_banks WHERE account_number = '50200012345678');

CREATE TABLE IF NOT EXISTS fund_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  bank_account_id BIGINT UNSIGNED NULL,
  company_bank_id INT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  utr_number VARCHAR(100) NOT NULL UNIQUE,
  payment_mode ENUM('IMPS', 'NEFT', 'RTGS', 'UPI', 'CASH', 'OTHER') NOT NULL DEFAULT 'IMPS',
  user_remark VARCHAR(255) NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  admin_remark VARCHAR(500) NULL,
  approved_by VARCHAR(100) NULL,
  approved_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_fund_user_created (user_id, created_at),
  INDEX idx_fund_status_created (status, created_at),
  CONSTRAINT fk_fund_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_fund_bank FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id) ON DELETE SET NULL,
  CONSTRAINT fk_fund_company_bank FOREIGN KEY (company_bank_id) REFERENCES company_banks(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_operator_margins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_id BIGINT UNSIGNED NOT NULL,
  operator_id VARCHAR(32) NOT NULL,
  operator_code VARCHAR(32) NOT NULL,
  circle_id VARCHAR(80) NULL DEFAULT NULL,
  min_amount DECIMAL(12, 2) NOT NULL DEFAULT 1.00,
  max_amount DECIMAL(12, 2) NOT NULL DEFAULT 100000.00,
  vendor_margin DECIMAL(6, 4) NOT NULL DEFAULT 0.0000,
  vendor_margin_percent DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  stock_limit DECIMAL(15, 2) NULL DEFAULT NULL,
  consecutive_failures INT NOT NULL DEFAULT 0,
  cooldown_until DATETIME NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_vom_vendor (vendor_id),
  INDEX idx_vom_slab_lookup (vendor_id, operator_id, circle_id, min_amount, max_amount, is_active),
  INDEX idx_vom_operator_margin (operator_code, is_enabled, vendor_margin_percent),
  CONSTRAINT fk_vom_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_live_margins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_id BIGINT UNSIGNED NOT NULL,
  operator_code VARCHAR(32) NOT NULL,
  circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
  vendor_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  user_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  source VARCHAR(50) NOT NULL DEFAULT 'ADMIN_MANUAL',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_vlm_vendor_op_circle (vendor_id, operator_code, circle),
  INDEX idx_vlm_op_circle_margin (operator_code, circle, is_enabled, vendor_margin),
  CONSTRAINT fk_vlm_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_margin_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_id BIGINT UNSIGNED NOT NULL,
  vendor_name VARCHAR(120) NULL,
  operator_code VARCHAR(32) NOT NULL,
  circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
  old_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  new_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  user_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  margin_diff DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  is_drop TINYINT(1) NOT NULL DEFAULT 0,
  is_acknowledged TINYINT(1) NOT NULL DEFAULT 0,
  source VARCHAR(50) NOT NULL DEFAULT 'ADMIN_MANUAL',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_vml_drop_ack (is_drop, is_acknowledged, created_at),
  INDEX idx_vml_vendor_op (vendor_id, operator_code, created_at),
  CONSTRAINT fk_vml_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_operator_required_margins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  operator_code VARCHAR(50) NOT NULL,
  required_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_uorm_user_op (user_id, operator_code),
  CONSTRAINT fk_uorm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_required_margins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  operator_id VARCHAR(50) NOT NULL,
  margin_percent DECIMAL(6, 4) NOT NULL DEFAULT 0.0000,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  fix_margin TINYINT(1) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_urm_user_op (user_id, operator_id),
  CONSTRAINT fk_user_req_margin_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES
('admin_block_below_spread', '0'),
('auto_switch_highest_margin', '1');

CREATE TABLE IF NOT EXISTS routing_alerts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator_code VARCHAR(32) NOT NULL,
  from_vendor_id BIGINT UNSIGNED NULL,
  to_vendor_id BIGINT UNSIGNED NULL,
  reason VARCHAR(500) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_routing_alerts_created (created_at),
  CONSTRAINT fk_ra_from_vendor FOREIGN KEY (from_vendor_id) REFERENCES vendors(id) ON DELETE SET NULL,
  CONSTRAINT fk_ra_to_vendor FOREIGN KEY (to_vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_otps (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  otp_code VARCHAR(10) NOT NULL,
  purpose VARCHAR(50) NOT NULL DEFAULT 'LOGIN_2FA',
  target_email VARCHAR(255) NULL,
  expires_at DATETIME NOT NULL,
  is_used TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_email_otps_lookup (user_id, purpose, is_used, expires_at),
  CONSTRAINT fk_email_otps_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS redebit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id BIGINT UNSIGNED NOT NULL,
  txn_id VARCHAR(64) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  previous_status VARCHAR(32) NOT NULL DEFAULT 'FAILED',
  new_status VARCHAR(32) NOT NULL DEFAULT 'SUCCESS',
  op_txn_id VARCHAR(64) NULL,
  wallet_before DECIMAL(12, 2) NOT NULL,
  wallet_after DECIMAL(12, 2) NOT NULL,
  is_negative_balance TINYINT(1) NOT NULL DEFAULT 0,
  note VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_redebit_txn (transaction_id),
  UNIQUE KEY uniq_redebit_txn_id (txn_id),
  INDEX idx_redebit_user_created (user_id, created_at),
  CONSTRAINT fk_redebit_transaction FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
  CONSTRAINT fk_redebit_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS whatsapp_settings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bot_enabled TINYINT(1) NOT NULL DEFAULT 0,
  low_balance_alerts_enabled TINYINT(1) NOT NULL DEFAULT 0,
  alert_cooldown_hours INT NOT NULL DEFAULT 6,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO whatsapp_settings (id, bot_enabled, low_balance_alerts_enabled, alert_cooldown_hours)
VALUES (1, 0, 0, 6);

CREATE TABLE IF NOT EXISTS virtual_accounts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  van_number VARCHAR(40) NOT NULL UNIQUE,
  ifsc_code VARCHAR(20) NOT NULL,
  bank_name VARCHAR(100) NOT NULL,
  account_holder_name VARCHAR(150) NOT NULL,
  allowed_modes VARCHAR(50) NOT NULL DEFAULT 'IMPS,NEFT,RTGS',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_va_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS van_transactions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  van_number VARCHAR(40) NOT NULL,
  utr VARCHAR(100) NOT NULL UNIQUE,
  mode ENUM('IMPS', 'NEFT', 'RTGS') NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  sender_name VARCHAR(150) NULL,
  sender_account VARCHAR(50) NULL,
  sender_ifsc VARCHAR(20) NULL,
  status ENUM('CREDITED', 'IGNORED', 'FAILED') NOT NULL DEFAULT 'CREDITED',
  raw_payload JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_vantxn_user_created (user_id, created_at),
  INDEX idx_vantxn_van (van_number),
  CONSTRAINT fk_vantxn_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sms_api_settings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_name VARCHAR(100) NOT NULL DEFAULT 'MSG91 / Local Mock',
  api_url VARCHAR(512) NULL,
  sender_id VARCHAR(32) NULL DEFAULT 'RECHEX',
  api_key VARCHAR(255) NULL,
  template_id VARCHAR(100) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO sms_api_settings (id, provider_name, sender_id, is_active)
VALUES (1, 'MSG91 / Local Mock', 'RECHEX', 0);

CREATE TABLE IF NOT EXISTS sms_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  mobile VARCHAR(20) NOT NULL,
  message TEXT NOT NULL,
  template_id VARCHAR(100) NULL,
  provider VARCHAR(100) NOT NULL DEFAULT 'MOCK',
  status VARCHAR(32) NOT NULL DEFAULT 'MOCK_SENT',
  response_text TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sms_logs_mobile_created (mobile, created_at),
  INDEX idx_sms_logs_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_api_settings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  smtp_host VARCHAR(255) NULL,
  smtp_port INT NOT NULL DEFAULT 587,
  smtp_user VARCHAR(255) NULL,
  smtp_pass VARCHAR(255) NULL,
  smtp_from VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO email_api_settings (id, smtp_port, is_active)
VALUES (1, 587, 0);

CREATE TABLE IF NOT EXISTS operator_circle_switches (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(32) NOT NULL,
  circle VARCHAR(50) NOT NULL DEFAULT 'ALL',
  primary_vendor_id BIGINT UNSIGNED NULL,
  backup_vendor_id BIGINT UNSIGNED NULL,
  routing_mode ENUM('AUTO', 'MANUAL') NOT NULL DEFAULT 'AUTO',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_op_circle_switch (operator, circle),
  CONSTRAINT fk_ocs_primary_vendor FOREIGN KEY (primary_vendor_id) REFERENCES vendors(id) ON DELETE SET NULL,
  CONSTRAINT fk_ocs_backup_vendor FOREIGN KEY (backup_vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_backup_routes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(32) NOT NULL,
  circle VARCHAR(50) NOT NULL DEFAULT 'ALL',
  vendor_id BIGINT UNSIGNED NOT NULL,
  priority INT NOT NULL DEFAULT 1,
  routing_mode ENUM('AUTO', 'MANUAL') NOT NULL DEFAULT 'AUTO',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_vbr_op_circle_vendor (operator, circle, vendor_id),
  INDEX idx_vbr_lookup (operator, circle, is_active, priority),
  CONSTRAINT fk_vbr_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS route_blocks (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  block_type ENUM('USER', 'OPERATOR', 'AMOUNT', 'CALLBACK') NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  operator VARCHAR(32) NULL,
  min_amount DECIMAL(12, 2) NULL,
  max_amount DECIMAL(12, 2) NULL,
  vendor_id BIGINT UNSIGNED NULL,
  action ENUM('BLOCK', 'FORCE_CALLBACK', 'ROUTE_TO_BACKUP') NOT NULL DEFAULT 'BLOCK',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  remark VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_rb_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_rb_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stop_route_messages (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_id BIGINT UNSIGNED NULL,
  match_keyword VARCHAR(150) NOT NULL,
  action ENUM('AUTO_FAILOVER', 'STOP_ROUTE', 'DISABLE_VENDOR') NOT NULL DEFAULT 'AUTO_FAILOVER',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_srm_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS api_credentials (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  api_key VARCHAR(128) NOT NULL UNIQUE,
  h_key VARCHAR(128) NULL,
  h_pass VARCHAR(128) NULL,
  whitelisted_ips TEXT NULL,
  allowed_ips TEXT NULL,
  callback_url VARCHAR(512) NULL,
  complaint_callback_url VARCHAR(512) NULL,
  dmt_callback_url VARCHAR(512) NULL,
  is_api_enabled TINYINT(1) NOT NULL DEFAULT 0,
  last_used_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_apicred_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  actor VARCHAR(150) NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'AUTH_SESSION',
  description VARCHAR(500) NOT NULL,
  ip_address VARCHAR(64) NULL,
  city VARCHAR(100) NULL,
  region VARCHAR(100) NULL,
  country VARCHAR(100) NULL,
  latitude DECIMAL(10, 7) NULL,
  longitude DECIMAL(10, 7) NULL,
  location_source ENUM('GPS', 'IP', 'LOCAL', 'UNKNOWN') NOT NULL DEFAULT 'IP',
  user_agent VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_activity_logs_created (created_at),
  CONSTRAINT fk_actlog_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS transaction_attempts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id BIGINT UNSIGNED NOT NULL,
  our_txn_id VARCHAR(100) NULL,
  priority_order INT NOT NULL DEFAULT 1,
  vendor_id BIGINT UNSIGNED NULL,
  vendor_name VARCHAR(100) NULL,
  vendor_txn_id VARCHAR(100) NULL,
  op_txn_id VARCHAR(100) NULL,
  status ENUM('INITIATED', 'PENDING', 'SUCCESS', 'FAILED') NOT NULL DEFAULT 'INITIATED',
  response_msg TEXT NULL,
  req_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  res_time DATETIME NULL,
  INDEX idx_ta_txn_id (transaction_id, priority_order),
  INDEX idx_ta_our_txn_id (our_txn_id),
  CONSTRAINT fk_ta_transaction FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_transactions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_id BIGINT UNSIGNED NOT NULL,
  txn_type ENUM('ADD_PAYMENT', 'PULL_PAYMENT', 'ADD_CREDIT', 'SETTLE_CREDIT', 'RECHARGE_DEBIT', 'RECHARGE_REFUND') NOT NULL,
  amount DECIMAL(15, 2) NOT NULL,
  opening_bal DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  closing_bal DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  utr_ref VARCHAR(100) NULL,
  remark VARCHAR(255) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_vt_vendor_created (vendor_id, created_at),
  INDEX idx_vt_type_created (txn_type, created_at),
  CONSTRAINT fk_vt_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE,
  CONSTRAINT fk_vt_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_audit_reviews (
  alert_key VARCHAR(160) NOT NULL PRIMARY KEY,
  alert_type VARCHAR(64) NOT NULL,
  severity ENUM('HIGH', 'MEDIUM', 'LOW') NOT NULL DEFAULT 'MEDIUM',
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_note VARCHAR(255) NULL,
  reviewed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_audit_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS operator_stocks (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(50) NOT NULL,
  circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
  gst_mode ENUM('P2P', 'P2A') NOT NULL DEFAULT 'P2P',
  type VARCHAR(80) NOT NULL DEFAULT 'Normal',
  margin_percent DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
  available_stock DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  min_amount INT NOT NULL DEFAULT 10,
  max_amount INT NOT NULL DEFAULT 5000,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_os_op_circle_status (operator, circle, status),
  INDEX idx_os_gst_type (gst_mode, type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS partner_kyc (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  business_name VARCHAR(200) NOT NULL,
  entity_type ENUM('Proprietorship', 'Partnership', 'Pvt Ltd', 'Individual') NOT NULL DEFAULT 'Proprietorship',
  aadhaar_number VARCHAR(20) NOT NULL,
  aadhaar_front_path VARCHAR(255) NOT NULL,
  aadhaar_back_path VARCHAR(255) NOT NULL,
  pan_number VARCHAR(20) NOT NULL,
  pan_card_path VARCHAR(255) NOT NULL,
  gst_number VARCHAR(30) NULL,
  gst_certificate_path VARCHAR(255) NULL,
  cancelled_cheque_path VARCHAR(255) NULL,
  status ENUM('PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'SUBMITTED',
  rejection_reason VARCHAR(500) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_partner_kyc_status (status),
  CONSTRAINT fk_partner_kyc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_partner_kyc_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS routing_rules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
  operator_id VARCHAR(64) NOT NULL,
  circle VARCHAR(64) NOT NULL DEFAULT 'All',
  vendor_id BIGINT UNSIGNED NOT NULL,
  min_amount DECIMAL(12, 2) NOT NULL DEFAULT 1.00,
  max_amount DECIMAL(12, 2) NOT NULL DEFAULT 100000.00,
  priority INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_routing_lookup (status, operator_id, circle, priority),
  INDEX idx_routing_vendor (vendor_id),
  CONSTRAINT fk_routing_rules_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS operator_plan_denominations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(50) NOT NULL,
  circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
  amount DECIMAL(10, 2) NOT NULL,
  category VARCHAR(50) NOT NULL DEFAULT 'UNLIMITED',
  validity VARCHAR(60) NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_op_circle_amount (operator, circle, amount)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_operator_codes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vendor_id BIGINT UNSIGNED NOT NULL,
  operator_code VARCHAR(50) NOT NULL,
  vendor_opcode VARCHAR(64) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_voc_vendor_op (vendor_id, operator_code),
  CONSTRAINT fk_voc_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS operator_plans (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(32) NOT NULL,
  circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
  category VARCHAR(32) NOT NULL DEFAULT 'Unlimited',
  amount DECIMAL(10, 2) NOT NULL,
  validity VARCHAR(64) NOT NULL DEFAULT '-',
  data_benefit VARCHAR(120) NOT NULL DEFAULT '-',
  description TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_operator_circle_cat_amt (operator, circle, category, amount),
  INDEX idx_op_plans_lookup (operator, circle, is_active, amount)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
