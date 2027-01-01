/**
 * Cloudflare Workers backend for oilrec
 * - Serves static assets via env.ASSETS
 * - Stores JSON backup in Workers KV via env.OILREC_KV
 * - Optional Bearer auth via env.API_TOKEN secret
 */

const DB_KEY = 'oilrec.v1';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
    "script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; " +
    "base-uri 'self'; frame-ancestors 'self'"
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  const max = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < max; i++) {
    diff |= (ab[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

function checkAuth(request, env) {
  const expected = env && env.API_TOKEN ? String(env.API_TOKEN).trim() : '';
  if (!expected) return true;
  const authHeader = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) return false;
  return timingSafeEqual(match[1].trim(), expected);
}

function isValidDateStr(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d;
}

function isSafeImageDataUrl(s) {
  return typeof s === 'string' && /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s);
}

function num(v) {
  if (v === null || v === undefined) return 0;
  const n = parseFloat(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function pickPayAmount(r) {
  if (r && r.payAmount !== null && r.payAmount !== undefined && String(r.payAmount).trim() !== '') {
    const v = num(r.payAmount);
    if (Number.isFinite(v) && v >= 0) return v;
  }
  return num(r && r.amount);
}

function clampOffset(v) {
  let n = num(v) || 0;
  n = Math.round(n * 2) / 2;
  if (n > 2) n = 2;
  if (n < -2) n = -2;
  return n;
}

function sanitizePayload(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { error: '数据格式必须为 JSON 对象' };
  }
  if (!Array.isArray(obj.vehicles) || !obj.vehicles.length) {
    return { error: '缺少有效的 vehicles 数组' };
  }
  if (!Array.isArray(obj.records)) {
    return { error: '缺少有效的 records 数组' };
  }

  const validVids = new Set();
  const vehicles = obj.vehicles
    .filter(v => v && typeof v === 'object' && v.id)
    .map(v => {
      const id = String(v.id);
      validVids.add(id);
      const e = v.engine && typeof v.engine === 'object' ? v.engine : {};
      return {
        id,
        name: String(v.name || '默认车辆').slice(0, 64),
        plate: String(v.plate || '').slice(0, 32),
        model: String(v.model || '').slice(0, 64),
        engine: {
          disp: num(e.disp) || 2.0,
          turbo: !!e.turbo,
          offset: clampOffset(e.offset)
        }
      };
    });

  if (!vehicles.length) {
    return { error: '至少需要一台有效车辆' };
  }

  const currentVehicleId = validVids.has(String(obj.currentVehicleId || ''))
    ? String(obj.currentVehicleId)
    : vehicles[0].id;

  const settings = obj.settings && typeof obj.settings === 'object' ? obj.settings : {};
  const cleanSettings = {
    theme: settings.theme === 'dark' ? 'dark' : 'light',
    accent: ['blue', 'green', 'orange'].includes(settings.accent) ? settings.accent : 'green'
  };

  const records = obj.records
    .filter(r => r && typeof r === 'object' && isValidDateStr(r.date))
    .map(r => ({
      id: String(r.id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`),
      vehicleId: validVids.has(String(r.vehicleId || '')) ? String(r.vehicleId) : currentVehicleId,
      date: String(r.date),
      time: /^\d{2}:\d{2}$/.test(String(r.time || '')) ? String(r.time) : '08:00',
      odometer: num(r.odometer),
      unitPrice: num(r.unitPrice),
      volume: num(r.volume),
      amount: num(r.amount),
      discount: num(r.discount),
      payPrice: num(r.payPrice),
      payAmount: pickPayAmount(r),
      fullTank: r.fullTank !== false,
      warnLight: !!r.warnLight,
      lastRecorded: r.lastRecorded !== false,
      station: String(r.station || '').slice(0, 128),
      fuelType: String(r.fuelType || '95#汽油').slice(0, 32),
      note: String(r.note || '').slice(0, 1000),
      photo: isSafeImageDataUrl(r.photo) ? r.photo : '',
      createdAt: Number.isFinite(Number(r.createdAt)) ? Number(r.createdAt) : Date.now()
    }));

  const updatedAt = new Date().toISOString();
  return {
    data: {
      app: 'oilrec',
      version: 1,
      updatedAt,
      settings: cleanSettings,
      vehicles,
      currentVehicleId,
      records
    }
  };
}

function addSecurityHeaders(res) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers
  });
}

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/api/health') {
    if (method !== 'GET') {
      return jsonResponse({ error: 'Method Not Allowed' }, 405, { Allow: 'GET' });
    }
    return jsonResponse({
      ok: true,
      kv: !!(env && env.OILREC_KV),
      authRequired: !!(env && env.API_TOKEN && String(env.API_TOKEN).trim())
    });
  }

  if (path === '/api/data') {
    if (method !== 'GET' && method !== 'PUT') {
      return jsonResponse({ error: 'Method Not Allowed' }, 405, { Allow: 'GET, PUT' });
    }
    if (!env || !env.OILREC_KV) {
      return jsonResponse({ error: 'Workers KV (OILREC_KV) 未绑定' }, 500);
    }
    if (!checkAuth(request, env)) {
      return jsonResponse({ error: '未授权：请提供正确的访问口令' }, 401, {
        'WWW-Authenticate': 'Bearer realm="oilrec"'
      });
    }

    if (method === 'GET') {
      try {
        const raw = await env.OILREC_KV.get(DB_KEY);
        if (!raw) {
          return jsonResponse({ ok: true, exists: false, data: null });
        }
        const parsed = JSON.parse(raw);
        return jsonResponse({ ok: true, exists: true, data: parsed });
      } catch (err) {
        return jsonResponse({ error: '读取云端数据失败' }, 500);
      }
    }

    // PUT /api/data
    const contentLen = Number(request.headers.get('Content-Length') || 0);
    if (contentLen > MAX_BODY_BYTES) {
      return jsonResponse({ error: '数据体积超过上限 (2 MB)' }, 413);
    }

    let rawText;
    try {
      rawText = await request.text();
    } catch (err) {
      return jsonResponse({ error: '无法读取请求体' }, 400);
    }
    const byteLen = new TextEncoder().encode(rawText).byteLength;
    if (byteLen > MAX_BODY_BYTES) {
      return jsonResponse({ error: '数据体积超过上限 (2 MB)' }, 413);
    }

    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch (err) {
      return jsonResponse({ error: '无效的 JSON 格式' }, 400);
    }

    const sanitized = sanitizePayload(payload);
    if (sanitized.error) {
      return jsonResponse({ error: sanitized.error }, 400);
    }

    try {
      await env.OILREC_KV.put(DB_KEY, JSON.stringify(sanitized.data));
      return jsonResponse({
        ok: true,
        updatedAt: sanitized.data.updatedAt,
        count: sanitized.data.records.length,
        vehicles: sanitized.data.vehicles.length
      });
    } catch (err) {
      return jsonResponse({ error: '写入云端数据失败' }, 500);
    }
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url);
    }
    if (!env || !env.ASSETS) {
      return jsonResponse({ error: 'Static assets binding missing' }, 500);
    }
    const res = await env.ASSETS.fetch(request);
    return addSecurityHeaders(res);
  }
};
