import axios from 'axios';

const rawApiOrigin = String(import.meta.env.VITE_API_URL || 'http://35.154.65.132:5000')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api(\/v1)?$/i, '');

export const API_ORIGIN = rawApiOrigin || 'http://35.154.65.132:5000';
export const API_BASE_URL = `${API_ORIGIN}/api/v1`;

const client = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

client.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
    if (typeof config.headers.delete === 'function') {
      config.headers.delete('Content-Type');
    } else {
      delete config.headers['Content-Type'];
    }
  }
  return config;
});

export function triggerAdminNavCountsRefresh() {
  window.dispatchEvent(new CustomEvent('admin:refresh-nav-counts'));
}

const ADMIN_NAV_MUTATION_PATHS = [
  '/admin/',
  '/fund-requests',
  '/complaints',
  '/invoices',
  '/margins',
  '/vendor-margins',
  '/banks',
];

client.interceptors.response.use(
  (response) => {
    const method = String(response?.config?.method || '').toLowerCase();
    const reqUrl = String(response?.config?.url || '');
    const isMutation = ['post', 'put', 'patch', 'delete'].includes(method);
    const touchesAdminData = ADMIN_NAV_MUTATION_PATHS.some((prefix) => reqUrl.includes(prefix));
    if (isMutation && touchesAdminData && localStorage.getItem('token')) {
      triggerAdminNavCountsRefresh();
    }
    return response;
  },
  (error) => {
    const reqUrl = String(error?.config?.url || '');
    const hasToken = Boolean(localStorage.getItem('token'));
    if (
      error?.response?.status === 401 &&
      hasToken &&
      !reqUrl.includes('/auth/login') &&
      !reqUrl.includes('/auth/register')
    ) {
      window.dispatchEvent(new Event('auth:unauthorized'));
    }
    return Promise.reject(error);
  }
);

function triggerBlobDownload(blobData, mimeType, fallbackFilename, contentDisposition = '') {
  const match = String(contentDisposition || '').match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : fallbackFilename;

  const blob = new Blob([blobData], { type: mimeType });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

/**
 * Download an invoice PDF using the authenticated Axios client and trigger a browser save.
 */
export async function downloadInvoicePdf(
  invoiceId,
  fallbackFilename = `invoice-${invoiceId}.pdf`,
  routePrefix = '/invoices'
) {
  const safePrefix = String(routePrefix || '/invoices').replace(/\/+$/, '');
  const response = await client.get(`${safePrefix}/${encodeURIComponent(invoiceId)}/download`, {
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    'application/pdf',
    fallbackFilename,
    response.headers['content-disposition']
  );
}

/**
 * Export filtered admin transactions as CSV using the authenticated Axios client.
 */
export async function downloadTransactionsCsv(params = {}) {
  const response = await client.get('/admin/transactions/export', {
    params,
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    'text/csv;charset=utf-8;',
    'recharge-report.csv',
    response.headers['content-disposition']
  );
}

/**
 * Export Profit & ROI analytics report as CSV.
 */
export async function downloadProfitRoiCsv(params = {}) {
  const response = await client.get('/admin/analytics/profit-roi', {
    params: { ...params, export: 'csv' },
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    'text/csv;charset=utf-8;',
    'profit-roi-report.csv',
    response.headers['content-disposition']
  );
}

export async function downloadRetailerRechargesCsv(params = {}) {
  const response = await client.get('/retailer/reports/recharges/export', {
    params,
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    'text/csv;charset=utf-8;',
    'retailer-recharge-report.csv',
    response.headers['content-disposition']
  );
}

export async function downloadRetailerLedgerCsv(params = {}) {
  const response = await client.get('/retailer/reports/ledger/export', {
    params,
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    'text/csv;charset=utf-8;',
    'retailer-wallet-ledger.csv',
    response.headers['content-disposition']
  );
}

export async function downloadAdminReportCsv(
  reportSlug,
  params = {},
  fallbackFilename = 'admin-report.csv'
) {
  const response = await client.get(`/admin/reports/${reportSlug}`, {
    params: { ...params, format: 'csv' },
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    'text/csv;charset=utf-8;',
    fallbackFilename,
    response.headers['content-disposition']
  );
}

export default client;
