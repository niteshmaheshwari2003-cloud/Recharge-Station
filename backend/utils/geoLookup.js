const axios = require('axios');
const pool = require('../config/db');

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.includes(',')) {
    ip = ip.split(',')[0].trim();
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip.slice(0, 64);
}

function extractClientIp(req) {
  const cfIp = req.headers?.['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim() !== '') {
    return normalizeIp(cfIp);
  }
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    return normalizeIp(forwarded);
  }
  const realIp = req.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim() !== '') {
    return normalizeIp(realIp);
  }
  return normalizeIp(req.ip || req.socket?.remoteAddress || '');
}

function isLocalIp(ip) {
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
    return true;
  }
  return false;
}

function parseOptionalCoord(value, min, max) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return Math.round(num * 10000000) / 10000000;
}

async function lookupIpGeo(ip) {
  if (!ip || isLocalIp(ip)) {
    return {
      city: 'Localhost',
      region: 'Dev',
      country: 'IN',
      latitude: null,
      longitude: null,
      location_source: 'LOCAL',
    };
  }

  try {
    const { data } = await axios.get(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
      timeout: 2000,
    });
    if (data && !data.error) {
      return {
        city: data.city ? String(data.city).slice(0, 100) : null,
        region: data.region ? String(data.region).slice(0, 100) : null,
        country: data.country_name || data.country ? String(data.country_name || data.country).slice(0, 100) : null,
        latitude: parseOptionalCoord(data.latitude, -90, 90),
        longitude: parseOptionalCoord(data.longitude, -180, 180),
        location_source: 'IP',
      };
    }
  } catch {
    // Never slow down or fail login when external IP geo lookup fails or times out
  }

  return {
    city: null,
    region: null,
    country: null,
    latitude: null,
    longitude: null,
    location_source: 'UNKNOWN',
  };
}

async function resolveRequestGeo(req, bodyCoords = null) {
  const ipAddress = extractClientIp(req) || null;
  const ipGeo = await lookupIpGeo(ipAddress);

  const gpsLat = parseOptionalCoord(bodyCoords?.latitude ?? req.body?.latitude, -90, 90);
  const gpsLng = parseOptionalCoord(bodyCoords?.longitude ?? req.body?.longitude, -180, 180);
  const hasGps = gpsLat !== null && gpsLng !== null;

  const userAgent =
    typeof req.headers?.['user-agent'] === 'string' && req.headers['user-agent'].trim() !== ''
      ? req.headers['user-agent'].trim().slice(0, 255)
      : null;

  return {
    ip_address: ipAddress,
    city: ipGeo.city,
    region: ipGeo.region,
    country: ipGeo.country,
    latitude: hasGps ? gpsLat : ipGeo.latitude,
    longitude: hasGps ? gpsLng : ipGeo.longitude,
    location_source: hasGps ? 'GPS' : ipGeo.location_source,
    user_agent: userAgent,
  };
}

async function recordAuthActivity(
  req,
  { userId = null, actor, category = 'AUTH_SESSION', description, latitude = null, longitude = null }
) {
  try {
    const geo = await resolveRequestGeo(req, { latitude, longitude });
    await pool.execute(
      `INSERT INTO activity_logs
       (user_id, actor, category, description, ip_address, city, region, country, latitude, longitude, location_source, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        String(actor || 'System').slice(0, 150),
        String(category || 'AUTH_SESSION').slice(0, 64),
        String(description || '').slice(0, 500),
        geo.ip_address,
        geo.city,
        geo.region,
        geo.country,
        geo.latitude,
        geo.longitude,
        geo.location_source,
        geo.user_agent,
      ]
    );
    return geo;
  } catch (err) {
    console.error('Record auth activity error:', err.message);
    return null;
  }
}

module.exports = {
  extractClientIp,
  isLocalIp,
  lookupIpGeo,
  resolveRequestGeo,
  recordAuthActivity,
};
