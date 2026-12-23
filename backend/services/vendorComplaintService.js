const axios = require('axios');
const pool = require('../config/db');

/**
 * Forward a newly created complaint to the transaction's vendor Complaint API
 * (or log [VENDOR-COMPLAINT-MOCK] when no complaint_api_url is configured),
 * then persist vendor_complaint_status & vendor_complaint_ref on the complaint row.
 */
async function forwardComplaintToVendor(complaintId, txn, reason = null) {
  if (!complaintId || !txn) return;

  try {
    const [cRows] = await pool.execute(
      `SELECT id, transaction_id, txn_id, status, vendor_complaint_status
       FROM complaints
       WHERE id = ?
       LIMIT 1`,
      [complaintId]
    );
    if (cRows.length === 0) return;

    const currentComplaint = cRows[0];
    if (
      currentComplaint.vendor_complaint_status === 'SENT' ||
      !['OPEN', 'PENDING', 'IN_PROGRESS'].includes(String(currentComplaint.status || '').toUpperCase())
    ) {
      return;
    }

    const [alreadySentOther] = await pool.execute(
      `SELECT id
       FROM complaints
       WHERE id <> ?
         AND (transaction_id = ? OR txn_id = ?)
         AND status IN ('OPEN', 'PENDING', 'IN_PROGRESS')
         AND vendor_complaint_status = 'SENT'
       LIMIT 1`,
      [complaintId, currentComplaint.transaction_id || txn.id || 0, currentComplaint.txn_id || txn.txn_id]
    );
    if (alreadySentOther.length > 0) {
      return;
    }

    let vendor = null;
    if (txn.vendor_id) {
      const [vRows] = await pool.execute(
        'SELECT id, name, complaint_api_url, api_key FROM vendors WHERE id = ? LIMIT 1',
        [txn.vendor_id]
      );
      vendor = vRows[0] || null;
    }

    const complaintUrl = vendor?.complaint_api_url ? String(vendor.complaint_api_url).trim() : '';
    const refIdFallback = `VCOMP-${complaintId}`;

    if (!complaintUrl) {
      console.log(
        `[VENDOR-COMPLAINT-MOCK] Complaint #${complaintId} | Vendor: ${
          vendor ? `${vendor.name} (#${vendor.id})` : 'Unassigned'
        } | our_txn_id=${txn.our_txn_id || txn.txn_id} | vendor_txn_id=${
          txn.vendor_txn_id || '-'
        } | op_txn_id=${txn.op_txn_id || txn.op_ref_id || '-'} | reason=${reason || '-'}`
      );
      await pool.execute(
        `UPDATE complaints
         SET vendor_id = COALESCE(vendor_id, ?),
             vendor_complaint_status = 'MANUAL_PENDING',
             vendor_complaint_ref = COALESCE(vendor_complaint_ref, ?),
             vendor_complaint_response = 'No vendor complaint_api_url configured; logged [VENDOR-COMPLAINT-MOCK]'
         WHERE id = ?`,
        [vendor?.id || txn.vendor_id || null, refIdFallback, complaintId]
      );
      return;
    }

    const payload = {
      complaint_id: complaintId,
      our_txn_id: txn.our_txn_id || txn.txn_id,
      vendor_txn_id: txn.vendor_txn_id || null,
      op_txn_id: txn.op_txn_id || txn.op_ref_id || null,
      txn_id: txn.txn_id,
      mobile: txn.mobile,
      operator: txn.operator,
      amount: Number(txn.amount),
      reason: reason || 'Customer dispute / recharge not received',
    };

    const headers = vendor.api_key ? { 'x-api-key': vendor.api_key } : undefined;
    const response = await axios.post(complaintUrl, payload, { timeout: 6000, headers });

    const remoteRef =
      response.data?.complaint_ref ||
      response.data?.ref_id ||
      response.data?.ticket_id ||
      refIdFallback;
    const respText =
      typeof response.data === 'string'
        ? response.data.slice(0, 500)
        : JSON.stringify(response.data).slice(0, 500);

    await pool.execute(
      `UPDATE complaints
       SET vendor_id = COALESCE(vendor_id, ?),
           vendor_complaint_status = 'SENT',
           vendor_complaint_ref = ?,
           vendor_complaint_response = ?
       WHERE id = ?`,
      [vendor.id, String(remoteRef).slice(0, 150), respText, complaintId]
    );
  } catch (err) {
    console.warn(`[VendorComplaintForward] Failed for complaint #${complaintId}: ${err.message}`);
    await pool
      .execute(
        `UPDATE complaints
         SET vendor_id = COALESCE(vendor_id, ?),
             vendor_complaint_status = 'FAILED',
             vendor_complaint_response = ?
         WHERE id = ?`,
        [txn.vendor_id || null, String(err.message || 'Forwarding error').slice(0, 500), complaintId]
      )
      .catch(() => {});
  }
}

function scheduleVendorComplaintForward(complaintId, txn, reason = null) {
  setImmediate(() => {
    forwardComplaintToVendor(complaintId, txn, reason).catch(() => {});
  });
}

module.exports = {
  forwardComplaintToVendor,
  scheduleVendorComplaintForward,
};
